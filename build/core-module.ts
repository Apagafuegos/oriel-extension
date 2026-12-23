import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const FILE = "oriel_core.wasm";
const IMPORT = "@oriel/core-wasm/oriel_wasm_bg.wasm?url";
const RESOLVED = "\0oriel:core-module";
const FACTORY = "@oriel/core-wasm/factory";
const RESOLVED_FACTORY = "\0oriel:core-factory.js";

/**
 * Ships the cryptographic module as a file. The background is one classic script, and Vite would
 * put the module into it as base64, once for each reference.
 */
export function coreModule(): Plugin {
  return {
    name: "oriel:core-module",
    enforce: "pre",
    resolveId: (id) => (id === IMPORT ? RESOLVED : null),
    load: (id) => (id === RESOLVED ? `export default "/${FILE}";` : null),
    async generateBundle(_, bundle) {
      const isUsed = Object.values(bundle).some(
        (chunk) => chunk.type === "chunk" && RESOLVED in chunk.modules,
      );
      if (!isUsed) return;
      const path = fileURLToPath(import.meta.resolve("@oriel/core-wasm/oriel_wasm_bg.wasm"));
      this.emitFile({ type: "asset", fileName: FILE, source: await readFile(path) });
    },
  };
}

/** Turns the script of the package, which keeps its module in variables, into a function. */
export function toFactory(code: string): string {
  const names: string[] = [];
  const body = code
    .replace(/^export (function|class) (\w+)/gm, (_, kind: string, name: string) => {
      names.push(name);
      return `${kind} ${name}`;
    })
    .replace(/^export \{ initSync, __wbg_init as default \};$/m, () => {
      names.push("initSync", "default: __wbg_init");
      return "";
    })
    // Only the default for a caller that names no file, which ours always does.
    .replace("new URL('oriel_wasm_bg.wasm', import.meta.url)", "undefined");
  if (!names.includes("initSync") || /^(?:import|export)\b|import\.meta/m.test(body)) {
    throw new Error("The script of @oriel/core-wasm looks different than expected");
  }
  return `export function createCore() {\n${body}\nreturn { ${names.join(", ")} };\n}`;
}

/** `@oriel/core-wasm/factory`: `createCore` returns a new, empty copy of the package at every call. */
export function coreFactory(): Plugin {
  return {
    name: "oriel:core-factory",
    enforce: "pre",
    resolveId: (id) => (id === FACTORY ? RESOLVED_FACTORY : null),
    async load(id) {
      if (id !== RESOLVED_FACTORY) return null;
      return toFactory(
        await readFile(fileURLToPath(import.meta.resolve("@oriel/core-wasm")), "utf8"),
      );
    },
  };
}
