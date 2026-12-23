import { connect } from "node:net";
import type { Readable, Writable } from "node:stream";

// The mock native messaging host. The browser starts this process and talks to it over stdio; it
// is a blind relay to the desktop app over a unix socket, exactly like the real host. It never
// reads `data`, it only moves frames across, so a test can watch the wire between the two.

/** Browsers refuse more than this from a host. */
export const MAX_MESSAGE_BYTES = 1024 * 1024;

/** 4 bytes of length (unsigned, little endian) + the UTF-8 JSON. */
export function encodeMessage(message: unknown): Buffer {
  const json = Buffer.from(JSON.stringify(message), "utf8");
  if (json.length > MAX_MESSAGE_BYTES) throw new RangeError("Message is too long");
  const head = Buffer.alloc(4);
  head.writeUInt32LE(json.length, 0);
  return Buffer.concat([head, json]);
}

/** Collects chunks, calls `onMessage` for every complete message. */
export function createReader(onMessage: (message: unknown) => void): (chunk: Buffer) => void {
  let buffered = Buffer.alloc(0);
  return (chunk) => {
    buffered = Buffer.concat([buffered, chunk]);
    for (;;) {
      if (buffered.length < 4) return;
      const length = buffered.readUInt32LE(0);
      if (length > MAX_MESSAGE_BYTES) throw new RangeError("Message is too long");
      if (buffered.length < 4 + length) return;
      const json = buffered.subarray(4, 4 + length).toString("utf8");
      buffered = buffered.subarray(4 + length);
      onMessage(JSON.parse(json));
    }
  };
}

/** Pipes both ways until either side ends. Writes one error frame when the socket is not there. */
export function relay(input: Readable, output: Writable, socketPath: string): Promise<void> {
  return new Promise((resolve) => {
    const socket = connect(socketPath);
    let isDone = false;
    let hasConnected = false;
    const finish = () => {
      if (isDone) return;
      isDone = true;
      socket.destroy();
      resolve();
    };
    socket.on("error", () => {
      // A later error means the desktop left, not that it was never there.
      if (!hasConnected) output.write(encodeMessage({ v: 1, error: "desktop-not-running" }));
      finish();
    });
    socket.on("close", finish);
    socket.on("connect", () => {
      hasConnected = true;
      const toSocket = createReader((message) => socket.write(encodeMessage(message)));
      const toOutput = createReader((message) => output.write(encodeMessage(message)));
      input.on("data", (chunk: Buffer) => {
        try {
          toSocket(chunk);
        } catch {
          finish();
        }
      });
      socket.on("data", (chunk: Buffer) => {
        try {
          toOutput(chunk);
        } catch {
          finish();
        }
      });
    });
    input.on("end", finish);
    output.on("close", finish);
  });
}

if (import.meta.main) {
  const socketPath = process.env["ORIEL_MOCK_SOCKET"] ?? process.argv[2] ?? "";
  await relay(process.stdin, process.stdout, socketPath);
  process.exit(0);
}
