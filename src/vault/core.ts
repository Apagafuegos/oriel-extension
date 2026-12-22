import init, * as core from "@pk/core-wasm";
import url from "@pk/core-wasm/pk_wasm_bg.wasm?url";

// The only file that loads the cryptographic module. Lint forbids the import elsewhere.

export type Core = Omit<typeof core, "default" | "initSync">;

/** Loads the module once. A failure is not kept, so the next call tries again. */
export async function loadCore(): Promise<Core> {
  await init({ module_or_path: url });
  return core;
}
