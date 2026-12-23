import type { Core } from "../../../src/vault/core.ts";
import { sessionBlob } from "./session-blob.ts";

const text = (bytes: Uint8Array | number[]) => new TextDecoder().decode(new Uint8Array(bytes));
const bytes = (value: string) => new TextEncoder().encode(value);

/**
 * The real module with a sign-in that fits `test/mock-server`, because the module only has the
 * half of the client. `open` counts the handles that were neither used nor dropped.
 */
export function withFakeSignIn(core: Core, key: Uint8Array) {
  const handles = new Map<number, string>();
  let last = 1000;
  const keep = (value: string) => {
    handles.set(++last, value);
    return last;
  };
  const take = (handle: number) => {
    const value = handles.get(handle);
    if (value === undefined) throw new Error("unknown handle");
    handles.delete(handle);
    return value;
  };
  const step = (handle: number, message: string) =>
    ({ handle, message: bytes(message), free: () => {} }) as Awaited<
      ReturnType<Core["opaque_login_start"]>
    >;
  const fake: Core = {
    ...core,
    opaque_login_start: async (email, password) => step(keep(password), email),
    opaque_login_finish: async (state, nonce) => {
      const password = take(state);
      return step(keep(password), `${text(nonce)}:${password}`);
    },
    async opaque_login_confirm(state, confirmation) {
      take(state);
      if (text(confirmation) !== "confirmed") throw new Error("authentication failed");
      return keep("login");
    },
    opaque_register_start: async (email, password) => step(keep(password), email),
    async opaque_password_change_finish(state) {
      const change = { message: bytes(take(state)), account_wrap: bytes("wrap"), free: () => {} };
      return change as Awaited<ReturnType<Core["opaque_password_change_finish"]>>;
    },
    opaque_cancel: (handle) => handles.delete(handle),
    async unlock_with_account_wrap(login, wrap) {
      take(login);
      if (text(wrap) !== "wrap") throw new Error("authentication failed");
      return core.unlock_with_session_blob("jane", sessionBlob("jane", key), 1n);
    },
  };
  return { core: fake, open: () => handles.size };
}
