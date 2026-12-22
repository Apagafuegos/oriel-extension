import { createCore } from "@pk/core-wasm/factory";
import url from "@pk/core-wasm/pk_wasm_bg.wasm?url";

// The only file that loads the cryptographic module. Lint forbids the import elsewhere.

export type Core = Omit<typeof import("@pk/core-wasm"), "default" | "initSync">;

/**
 * Loads a copy with a memory of its own, for work with the master password. That takes 64 MB, and a
 * module never gives memory back. So whoever asks for a copy locks what it has opened and forgets
 * the copy. Handles of one copy mean nothing, or something else, in another one.
 */
export async function loadPasswordCore(): Promise<Core> {
  const { default: init, initSync: _, ...core } = createCore();
  await init({ module_or_path: url });
  return core;
}

let main: Promise<Core> | null = null;
/** Loads the module once. A failure is not kept, so the next call tries again. */
export function loadCore(): Promise<Core> {
  main ??= loadPasswordCore().catch((error) => {
    main = null;
    throw error;
  });
  return main;
}
