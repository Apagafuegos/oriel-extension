import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import { REPO_ROOT } from "../../corpus/load.ts";

const MANIFEST = {
  manifest_version: 3,
  name: "pk end-to-end tests",
  version: "1",
  background: { service_worker: "background.js" },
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

/** Builds the test extension into a new directory and returns its path. */
export async function buildExtension(): Promise<string> {
  const outDir = await mkdtemp(join(tmpdir(), "pk-e2e-extension-"));
  await Promise.all(
    ["background", "content"].map((name) =>
      build({
        configFile: false,
        logLevel: "warn",
        root: REPO_ROOT,
        publicDir: false,
        resolve: { alias: { "@": REPO_ROOT } },
        build: {
          ...{ outDir, emptyOutDir: false, target: "chrome120", minify: false },
          lib: {
            entry: join(REPO_ROOT, `test/e2e/extension/${name}.ts`),
            ...{ formats: ["iife"], name: "pk", fileName: () => `${name}.js` },
          },
        },
      }),
    ),
  );
  await writeFile(join(outDir, "manifest.json"), JSON.stringify(MANIFEST));
  return outDir;
}
