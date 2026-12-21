import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import solid from "vite-plugin-solid";
import { manifest } from "../../../build/manifest.ts";
import { REPO_ROOT } from "../../corpus/load.ts";

const MANIFEST = {
  manifest_version: 3,
  name: "pk end-to-end tests",
  version: "1",
  background: { service_worker: "background.js" },
  web_accessible_resources: manifest("chrome").web_accessible_resources,
  // The same options as the registration in the product.
  content_scripts: [
    {
      matches: ["https://*.pk.test/*"],
      js: ["content.js"],
      all_frames: true,
      run_at: "document_start",
    },
  ],
};

const MENU_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Menu</title>
<link rel="stylesheet" href="menu.css"></head>
<body><div id="app"></div><script type="module" src="menu.js"></script></body></html>`;

/** The product's code around a fake vault, or a menu without any protection, to test the tests. */
export type Variant = "protected" | "unprotected";
const ENTRIES: Readonly<Record<Variant, Readonly<Record<string, string>>>> = {
  protected: {
    background: "test/e2e/extension/background.ts",
    content: "test/e2e/extension/content.ts",
    menu: "entrypoints/menu/main.tsx",
  },
  unprotected: {
    background: "test/e2e/extension/unprotected/background.ts",
    content: "test/e2e/extension/unprotected/content.ts",
    menu: "test/e2e/extension/unprotected/menu.ts",
  },
};

/** Builds the test extension into a new directory and returns its path. */
export async function buildExtension(variant: Variant = "protected"): Promise<string> {
  const outDir = await mkdtemp(join(tmpdir(), "pk-e2e-extension-"));
  await writeFile(join(outDir, "menu.css"), "");
  await Promise.all(
    Object.entries(ENTRIES[variant]).map(([name, entry]) =>
      build({
        configFile: false,
        logLevel: "warn",
        root: REPO_ROOT,
        publicDir: false,
        plugins: [solid()],
        resolve: { alias: { "@": REPO_ROOT } },
        build: {
          ...{ outDir, emptyOutDir: false, target: "chrome120", minify: false },
          lib: {
            entry: join(REPO_ROOT, entry),
            ...{ formats: ["iife"], name: "pk", fileName: () => `${name}.js`, cssFileName: name },
          },
        },
      }),
    ),
  );
  await writeFile(join(outDir, "menu.html"), MENU_PAGE);
  await writeFile(join(outDir, "manifest.json"), JSON.stringify(MANIFEST));
  return outDir;
}
