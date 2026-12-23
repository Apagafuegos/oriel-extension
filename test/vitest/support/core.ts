import { readFileSync } from "node:fs";
import * as core from "@oriel/core-wasm";
import type { Core } from "../../../src/vault/core.ts";

/** The real module, loaded from the disk instead of the extension. */
export async function loadCore(): Promise<Core> {
  const file = new URL(import.meta.resolve("@oriel/core-wasm/oriel_wasm_bg.wasm"));
  core.initSync({ module: readFileSync(file) });
  return core;
}

let copies = 0;
/** A copy with a memory of its own. Its handles differ from those of the usual one. */
export async function loadPasswordCore(): Promise<Core> {
  const script = `${import.meta.resolve("@oriel/core-wasm")}?copy=${++copies}`;
  const { initSync, ...copy }: typeof core = await import(/* @vite-ignore */ script);
  const file = new URL(import.meta.resolve("@oriel/core-wasm/oriel_wasm_bg.wasm"));
  initSync({ module: readFileSync(file) });
  // Both would count from 1, and a handle in the wrong copy would seem to work.
  for (let count = 0; count < 1_000; count++) copy.bridge_close(copy.bridge_unlock_start().handle);
  return copy;
}
