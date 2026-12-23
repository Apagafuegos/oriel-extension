import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import solid from "vite-plugin-solid";
import { coreFactory, coreModule } from "../../../build/core-module.ts";
import { manifest } from "../../../build/manifest.ts";
import { REPO_ROOT } from "../../corpus/load.ts";

const PRODUCT = manifest("chrome");
const MANIFEST = {
  manifest_version: 3,
  name: "pk end-to-end tests",
  version: "1",
  background: { service_worker: "background.js" },
  permissions: ["storage", "alarms", "contextMenus", "idle", "scripting"],
  commands: PRODUCT.commands,
  web_accessible_resources: PRODUCT.web_accessible_resources,
  content_security_policy: PRODUCT.content_security_policy,
};
/** The same options as the registration in the product. */
const contentScript = (name: string, more = {}) => ({
  ...{ matches: ["https://*.pk.test/*"], js: [`${name}.js`], all_frames: true },
  ...{ run_at: "document_start", ...more },
});

const page = (name: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${name}</title>
<link rel="stylesheet" href="${name}.css"></head>
<body><div id="app"></div><script type="module" src="${name}.js"></script></body></html>`;
const PAGES = ["menu", "notice", "confirm"];

/**
 * The product's code around a fake vault, a menu without any protection, to test the tests, or
 * only the session with the real cryptographic module. `permissions` starts without access to any
 * site, and has a page that asks for it.
 */
export type Variant = "protected" | "unprotected" | "session" | "permissions";
const PASSKEYS = {
  "webauthn-bridge": "test/e2e/extension/webauthn-bridge.ts",
  "webauthn-main": "test/e2e/extension/webauthn-main.ts",
};
const ENTRIES: Readonly<Record<Variant, Readonly<Record<string, string>>>> = {
  protected: {
    background: "test/e2e/extension/background.ts",
    content: "test/e2e/extension/content.ts",
    menu: "entrypoints/menu/main.tsx",
    notice: "entrypoints/notice/main.tsx",
    ...PASSKEYS,
    confirm: "entrypoints/confirm/main.tsx",
  },
  unprotected: {
    background: "test/e2e/extension/unprotected/background.ts",
    content: "test/e2e/extension/unprotected/content.ts",
    menu: "test/e2e/extension/unprotected/menu.ts",
  },
  permissions: {
    background: "test/e2e/extension/background.ts",
    content: "test/e2e/extension/content.ts",
    ...PASSKEYS,
    menu: "entrypoints/menu/main.tsx",
    notice: "entrypoints/notice/main.tsx",
    controls: "test/e2e/extension/permissions/controls.ts",
  },
  session: {
    background: "test/e2e/extension/session/background.ts",
    content: "test/e2e/extension/unprotected/content.ts",
    offscreen: "entrypoints/offscreen/main.ts",
  },
};

function manifestOf(variant: Variant, target: "chrome" | "firefox"): object {
  const content_scripts = [contentScript("content")];
  if (variant === "protected") {
    content_scripts.push(contentScript("webauthn-bridge"));
    content_scripts.push(contentScript("webauthn-main", { world: "MAIN" }));
  }
  if (variant === "session") {
    // Reading is optional in the product.
    const clipboard = ["offscreen", "clipboardWrite", "clipboardRead"];
    return {
      ...{ ...MANIFEST, content_scripts },
      permissions: [...MANIFEST.permissions, ...clipboard],
    };
  }
  if (variant !== "permissions") return { ...MANIFEST, content_scripts };
  const { permissions, optional_host_permissions, browser_specific_settings } = manifest(target);
  return {
    ...{ ...MANIFEST, permissions, optional_host_permissions, browser_specific_settings },
    background: target === "chrome" ? MANIFEST.background : { scripts: ["background.js"] },
    web_accessible_resources: manifest(target).web_accessible_resources,
    action: { default_popup: "controls.html" },
  };
}

/** Builds the test extension into a new directory and returns its path. */
export async function buildExtension(
  variant: Variant = "protected",
  target: "chrome" | "firefox" = "chrome",
): Promise<string> {
  const outDir = await mkdtemp(join(tmpdir(), "oriel-e2e-extension-"));
  await Promise.all(PAGES.map((name) => writeFile(join(outDir, `${name}.css`), "")));
  await Promise.all(
    Object.entries(ENTRIES[variant]).map(([name, entry]) =>
      build({
        configFile: false,
        logLevel: "warn",
        root: REPO_ROOT,
        publicDir: false,
        plugins: [coreModule(), coreFactory(), solid()],
        resolve: { alias: { "@": REPO_ROOT } },
        build: {
          ...{ outDir, emptyOutDir: false, target: "chrome120", minify: false },
          lib: {
            entry: join(REPO_ROOT, entry),
            // `confirm` waits for its question before it shows anything, which only modules can.
            formats: [name === "confirm" ? "es" : "iife"],
            ...{ name: "pk", fileName: () => `${name}.js`, cssFileName: name },
          },
        },
      }),
    ),
  );
  await Promise.all(PAGES.map((name) => writeFile(join(outDir, `${name}.html`), page(name))));
  if (variant === "session") {
    const html = await readFile(join(REPO_ROOT, "entrypoints/offscreen/index.html"), "utf8");
    await writeFile(join(outDir, "offscreen.html"), html.replace("./main.ts", "offscreen.js"));
  }
  if (variant === "permissions") {
    await writeFile(join(outDir, "controls.css"), "");
    await writeFile(join(outDir, "controls.html"), page("controls"));
  }
  await writeFile(join(outDir, "manifest.json"), JSON.stringify(manifestOf(variant, target)));
  return outDir;
}
