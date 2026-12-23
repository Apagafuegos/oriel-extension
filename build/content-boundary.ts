import type { Plugin } from "vite";

/** Scripts that run inside web pages. */
const PAGE_SCRIPTS: ReadonlySet<string> = new Set([
  ...["content.js", "webauthn-bridge.js", "webauthn-main.js"],
]);

const ALLOWED_PACKAGES =
  /\/node_modules\/(?:wxt|@wxt-dev\/browser|@floating-ui\/[^/]+|@oriel\/autofill-lexicon)\//;
const FORBIDDEN_SOURCES = /\/src\/(?:vault|ui|bridge|agent)\/|\.wasm(?:\?|$)/;

/** Bundled modules that must not reach a page: UI frameworks, Valibot, WASM and vault code. */
export function forbiddenModules(ids: readonly string[]): string[] {
  return ids.filter((id) => {
    const path = id.replaceAll("\\", "/");
    if (FORBIDDEN_SOURCES.test(path)) return true;
    return path.includes("/node_modules/") && !ALLOWED_PACKAGES.test(path);
  });
}

/** Lint checks direct imports. This checks everything that ends up in the bundle. */
export function contentBoundary(): Plugin {
  return {
    name: "oriel:content-boundary",
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk" || !PAGE_SCRIPTS.has(chunk.fileName)) continue;
        const forbidden = forbiddenModules(Object.keys(chunk.modules));
        if (forbidden.length > 0) {
          this.error(`${chunk.fileName} must not contain:\n${forbidden.join("\n")}`);
        }
      }
    },
  };
}
