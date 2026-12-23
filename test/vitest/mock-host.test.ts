import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";
import { readFrame } from "../../src/bridge/frame.ts";
import type { Core } from "../../src/vault/core.ts";
import { installHost } from "../mock-host/install.ts";
import { createReader, encodeMessage, MAX_MESSAGE_BYTES } from "../mock-host/main.ts";
import { type Desktop, startDesktop } from "../mock-host/scenarios.ts";
import { loadCore } from "./support/core.ts";

// The mock host and the mock desktop, exercised together: the relay runs as a real child process,
// the desktop lives here in the test process, and the extension's own module does the handshake.

const MAIN = fileURLToPath(new URL("../mock-host/main.ts", import.meta.url));
const children: ChildProcess[] = [];
const desktops: Desktop[] = [];

afterEach(async () => {
  for (const child of children) child.kill();
  for (const desktop of desktops) await desktop.stop();
  children.length = 0;
  desktops.length = 0;
});

/** Runs `main.ts` as the browser would, with pipes instead of a browser. */
function startHost(socketPath: string) {
  const child = spawn(process.execPath, [MAIN, socketPath], {
    stdio: ["pipe", "pipe", "ignore"],
  });
  children.push(child);
  const input = child.stdin;
  const output = child.stdout;
  if (!input || !output) throw new Error("The host needs pipes");
  return {
    child,
    output,
    send: (content: Uint8Array) =>
      input.write(encodeMessage({ v: 1, data: Buffer.from(content).toString("base64") })),
  };
}

/** Hands out the sealed content of each frame that the host writes. */
function collect(output: Readable) {
  const queue: Uint8Array[] = [];
  const waiters: ((content: Uint8Array) => void)[] = [];
  output.on(
    "data",
    createReader((message) => {
      const content = readFrame(message);
      if (content === null) throw new Error("The host sent an error frame");
      const waiter = waiters.shift();
      if (waiter) waiter(content);
      else queue.push(content);
    }),
  );
  return () =>
    new Promise<Uint8Array>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("No frame from the host")), 5_000);
      const give = (content: Uint8Array) => {
        clearTimeout(timer);
        resolve(content);
      };
      const queued = queue.shift();
      if (queued) give(queued);
      else waiters.push(give);
    });
}

/** The names of every frame that a host writes, without decoding `data`. */
function collectRaw(output: Readable) {
  const seen: unknown[] = [];
  output.on(
    "data",
    createReader((message) => seen.push(message)),
  );
  return seen;
}

/** The extension's half of the handshake, driven by the real module. */
async function connect(desktop: Desktop, core: Core, identity: number) {
  const host = startHost(desktop.socketPath);
  const nextFrame = collect(host.output);
  const first = core.bridge_handshake_start(identity);
  host.send(first.message);
  const second = await nextFrame();
  const third = core.bridge_handshake_finish(first.handle, identity, second, null);
  host.send(third.message);
  return { ...host, nextFrame, transport: third, connection: await desktop.connection() };
}

it("mock-host writes the length before the JSON", () => {
  const bytes = encodeMessage({ v: 1, data: "AA==" });
  expect(bytes.readUInt32LE(0)).toBe(bytes.length - 4);
  expect(JSON.parse(bytes.subarray(4).toString("utf8"))).toEqual({ v: 1, data: "AA==" });
});

it("mock-host reads a message split at every byte", () => {
  const bytes = encodeMessage({ v: 1, data: "AA==" });
  const seen: unknown[] = [];
  const read = createReader((message) => seen.push(message));
  for (const byte of bytes) read(Buffer.from([byte]));
  expect(seen).toEqual([{ v: 1, data: "AA==" }]);
});

it("mock-host reads two messages in one chunk", () => {
  const seen: unknown[] = [];
  const read = createReader((message) => seen.push(message));
  read(Buffer.concat([encodeMessage({ a: 1 }), encodeMessage({ b: 2 })]));
  expect(seen).toEqual([{ a: 1 }, { b: 2 }]);
});

it("mock-host refuses a message that is too long", () => {
  expect(() => encodeMessage({ data: "x".repeat(MAX_MESSAGE_BYTES) })).toThrow(RangeError);
  const head = Buffer.alloc(4);
  head.writeUInt32LE(MAX_MESSAGE_BYTES + 1, 0);
  expect(() => createReader(() => {})(head)).toThrow(RangeError);
});

it("mock-host refuses invalid JSON", () => {
  const bytes = Buffer.concat([Buffer.from([1, 0, 0, 0]), Buffer.from("{")]);
  expect(() => createReader(() => {})(bytes)).toThrow();
});

it("mock-host relays a handshake and a message each way", async () => {
  const desktop = await startDesktop();
  desktops.push(desktop);
  const core = await loadCore();
  const identity = core.bridge_identity_create();
  const { child, connection, transport, send, nextFrame } = await connect(desktop, core, identity);

  // Two implementations, the same bytes for the keys of either side.
  expect(connection.peer).toEqual(core.bridge_identity_public(identity));
  expect(core.bridge_peer_identity(transport.handle)).toEqual(desktop.identity.publicKeys);
  // Both sides must read the same words off the same channel.
  expect(connection.fingerprint).toBe(core.bridge_fingerprint(transport.handle));
  expect(connection.fingerprint.split("-")).toHaveLength(5);

  connection.hello();
  const hello = JSON.parse(
    core.bridge_decode(core.bridge_open(transport.handle, await nextFrame())),
  );
  expect(hello).toEqual({
    "bridge/hello": { client_name: "oriel-mock-desktop", client_version: "0.0.0" },
  });

  const sealed = core.bridge_seal(
    transport.handle,
    core.bridge_encode(JSON.stringify({ "lock/broadcast": { reason: "idle" } })),
  );
  send(sealed);
  expect(await connection.next("lock/broadcast")).toEqual({ reason: "idle" });
  expect(connection.received).toEqual([{ "lock/broadcast": { reason: "idle" } }]);
  child.kill();
});

it("mock-host accepts the extension that it paired with", async () => {
  const desktop = await startDesktop();
  desktops.push(desktop);
  const core = await loadCore();
  const identity = core.bridge_identity_create();
  const first = await connect(desktop, core, identity);

  // The keys of this extension are what the next connection is checked against.
  desktop.paired = first.connection.peer;
  const again = await connect(desktop, core, identity);
  expect(again.connection.fingerprint).toBe(core.bridge_fingerprint(again.transport.handle));
  first.child.kill();
  again.child.kill();
});

it("mock-host reports that no desktop is running", async () => {
  const dir = await mkdtemp(join(tmpdir(), "oriel-mock-absent-"));
  const child = spawn(process.execPath, [MAIN, join(dir, "absent.sock")], {
    stdio: ["pipe", "pipe", "ignore"],
  });
  children.push(child);
  if (!child.stdout) throw new Error("The host needs pipes");
  const seen = collectRaw(child.stdout);
  const [code] = await once(child, "close");
  expect(seen).toEqual([{ v: 1, error: "desktop-not-running" }]);
  expect(code).toBe(0);
  await rm(dir, { recursive: true, force: true });
});

it("mock-host disconnects an extension that is not paired", async () => {
  const desktop = await startDesktop();
  desktops.push(desktop);
  // A key that no extension in this test owns.
  desktop.paired = Uint8Array.of(1, 2, 3);
  const core = await loadCore();
  const { child, output, send } = startHost(desktop.socketPath);
  const nextFrame = collect(output);

  const identity = core.bridge_identity_create();
  const first = core.bridge_handshake_start(identity);
  send(first.message);
  const second = await nextFrame();
  const third = core.bridge_handshake_finish(first.handle, identity, second, null);
  send(third.message);

  // The desktop drops the socket, so the relay sees it end and exits on its own.
  const [code] = await once(child, "close");
  expect(code).toBe(0);
});

it("mock-host installs a manifest and a script that runs", async () => {
  const profile = await mkdtemp(join(tmpdir(), "oriel-mock-profile-"));
  const socketPath = join(profile, "desktop.sock");
  const dir = join(profile, "NativeMessagingHosts");
  await installHost({
    profile,
    extensionOrigin: "chrome-extension://abcdefghijklmnop/",
    socketPath,
  });

  const manifest = JSON.parse(await readFile(join(dir, "com.oriel.bridge.json"), "utf8"));
  expect(manifest).toEqual({
    name: "com.oriel.bridge",
    description: "Oriel native messaging host (test mock)",
    path: join(dir, "com.oriel.bridge.sh"),
    type: "stdio",
    allowed_origins: ["chrome-extension://abcdefghijklmnop/"],
  });
  const script = join(dir, "com.oriel.bridge.sh");
  expect((await stat(script)).mode & 0o777).toBe(0o755);

  // Running the script is the real proof: it starts the relay with the socket path.
  const child = spawn(script, [], { stdio: ["pipe", "pipe", "ignore"] });
  children.push(child);
  if (!child.stdout) throw new Error("The host needs pipes");
  const seen = collectRaw(child.stdout);
  const [code] = await once(child, "close");
  expect(seen).toEqual([{ v: 1, error: "desktop-not-running" }]);
  expect(code).toBe(0);
  await rm(profile, { recursive: true, force: true });
});
