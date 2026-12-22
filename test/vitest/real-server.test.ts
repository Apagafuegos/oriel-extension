import { randomUUID } from "node:crypto";
import * as v from "valibot";
import { expect, it } from "vitest";
import { createAccount } from "../../src/vault/account.ts";
import type { Core } from "../../src/vault/core.ts";
import { createNet } from "../../src/vault/net.ts";
import { createSession } from "../../src/vault/session.ts";
import { memoryArea } from "./support/background.ts";
import { loadCore } from "./support/core.ts";

// Checks the interface that `test/mock-server` imitates. CI has no server, so this runs only with
// PK_SERVER_URL=http://127.0.0.1:8080, which may be any server that accepts registrations.

const url = process.env["PK_SERVER_URL"];
const PASSWORD = "correct horse battery staple";
const toBase64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const message = v.object({ message: v.string() });

async function register(core: Core, email: string): Promise<void> {
  const net = createNet(url as string);
  const post = <S extends v.GenericSchema>(step: string, body: object, reply: S) =>
    net.request({ method: "POST", path: `/api/v1/auth/register/${step}`, body, reply });
  const start = await core.opaque_register_start(email, PASSWORD, core.default_kdf_params());
  const answer = await post("start", { email, message: toBase64(start.message) }, message);
  const done = await core.opaque_register_finish(
    start.handle,
    new Uint8Array(Buffer.from(answer.message, "base64")),
  );
  const { account_wrap, public_xwing, public_ed25519, public_mldsa65 } = done;
  const keys = { account_wrap, public_xwing, public_ed25519, public_mldsa65 };
  const encoded = Object.entries(keys).map(([name, bytes]) => [name, toBase64(bytes)]);
  const body = { email, message: toBase64(done.message), ...Object.fromEntries(encoded) };
  await post("finish", body, v.object({ user_id: v.string() }));
  core.lock(done.session);
}

it.skipIf(url === undefined)(
  "signs in, renews its tokens and unlocks",
  async () => {
    const core = await loadCore();
    const email = `${randomUUID()}@pk.test`;
    await register(core, email);
    let shift = 0;
    const now = () => Date.now() + shift;
    const session = createSession<Core>({
      ...{ area: memoryArea(), now, idleMs: async () => 3_600_000 },
      ...{ loadCore: async () => core, wakeAt: () => {} },
      ...{ onLocked: async () => {}, onUnlocked: async () => {} },
      keys: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    });
    const account = createAccount({
      ...{ loadCore: async () => core, session, area: memoryArea(), now },
      ...{ canReach: async () => true, onReplaced: async () => {} },
      ...{ device: { name: "Test", platform: "chrome" } },
    });
    const signIn = (password: string) =>
      account.signIn({ serverUrl: url as string, email, password });
    const sync = () => account.request({ method: "GET", path: "/api/v1/sync", reply: v.unknown() });

    await expect(signIn("wrong")).rejects.toMatchObject({ code: "AuthenticationFailed" });
    expect(await signIn(PASSWORD)).toBe("done");
    expect(await sync()).toMatchObject({ items: [], has_more: false });
    shift = 20 * 60_000;
    await sync();
    await session.lock();
    await account.unlock(PASSWORD);
    await sync();
  },
  60_000,
);
