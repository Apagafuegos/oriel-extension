import { readFileSync } from "node:fs";
import * as core from "@pk/core-wasm";
import type { Core } from "../../../src/vault/core.ts";

/** The real module, loaded from the disk instead of the extension. */
export async function loadCore(): Promise<Core> {
  const file = new URL(import.meta.resolve("@pk/core-wasm/pk_wasm_bg.wasm"));
  core.initSync({ module: readFileSync(file) });
  return core;
}
