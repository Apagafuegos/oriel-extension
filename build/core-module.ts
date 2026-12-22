import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const FILE = "pk_core.wasm";
const IMPORT = "@pk/core-wasm/pk_wasm_bg.wasm?url";
const RESOLVED = "\0pk:core-module";
/** Where the package looks for the file by itself. */
const DEFAULT = "new URL('pk_wasm_bg.wasm', import.meta.url)";

/**
 * Ships the cryptographic module as a file. The background is one classic script, and Vite would
 * put the module into it as base64, once for each reference.
 */
export function coreModule(): Plugin {
  return {
    name: "pk:core-module",
    enforce: "pre",
    resolveId: (id) => (id === IMPORT ? RESOLVED : null),
    load: (id) => (id === RESOLVED ? `export default "/${FILE}";` : null),
    transform(code, id) {
      if (!id.endsWith("/pk_wasm.js")) return null;
      if (!code.includes(DEFAULT)) this.error(`${id} does not contain ${DEFAULT} any more`);
      return { code: code.replace(DEFAULT, `"/${FILE}"`), map: null };
    },
    async generateBundle(_, bundle) {
      const isUsed = Object.values(bundle).some(
        (chunk) => chunk.type === "chunk" && RESOLVED in chunk.modules,
      );
      if (!isUsed) return;
      const path = fileURLToPath(import.meta.resolve("@pk/core-wasm/pk_wasm_bg.wasm"));
      this.emitFile({ type: "asset", fileName: FILE, source: await readFile(path) });
    },
  };
}
