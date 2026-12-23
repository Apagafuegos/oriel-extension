import { join, sep } from "node:path";
import { transpile } from "@stencil/core/compiler";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import vue from "@vitejs/plugin-vue";
import { build, type Plugin, type UserConfig } from "vite";
import { REPO_ROOT } from "../../corpus/load.ts";
import type { Framework } from "../../fixtures/framework/contract.ts";

const DIRECTORY = join(REPO_ROOT, "test/fixtures/framework");

/** Compiles components to plain custom elements that register themselves when imported. */
const stencil = (): Plugin => ({
  name: "oriel:stencil",
  enforce: "pre",
  async transform(code, id) {
    if (!id.includes(`${sep}stencil${sep}`) || !id.endsWith(".tsx")) return null;
    const result = await transpile(code, {
      ...{ file: id, componentExport: "customelement" },
      ...{ coreImportPath: "@stencil/core/internal/client", proxy: "defineproperty" },
      ...{ target: "es2022", sourceMap: false, style: "static", module: "esm" },
    });
    const errors = result.diagnostics.filter(({ level }) => level === "error");
    if (errors.length > 0) this.error(errors.map((it) => it.messageText).join("\n"));
    return { code: result.code, map: null };
  },
});

const CONFIG: Readonly<Record<Framework, UserConfig>> = {
  react: { oxc: { jsx: { runtime: "automatic", importSource: "react" } } },
  vue: { plugins: [vue()] },
  // Compiled in the browser, so that no Angular build tools are needed.
  angular: { oxc: { decorator: { legacy: true, emitDecoratorMetadata: false } } },
  svelte: { plugins: [svelte({ configFile: false })] },
  lit: {},
  stencil: { plugins: [stencil()] },
};
const ENTRY: Partial<Record<Framework, string>> = { react: "routes.tsx" };

/** Builds the application of one framework, as it would run in production. Returns its script. */
async function bundle(framework: Framework): Promise<string> {
  const result = await build({
    ...CONFIG[framework],
    ...{ configFile: false, logLevel: "warn", root: REPO_ROOT, publicDir: false },
    define: {
      "process.env.NODE_ENV": '"production"',
      __VUE_OPTIONS_API__: "true",
      __VUE_PROD_DEVTOOLS__: "false",
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false",
    },
    build: {
      ...{ write: false, target: "chrome120" },
      lib: {
        entry: join(DIRECTORY, framework, ENTRY[framework] ?? "routes.ts"),
        ...{ formats: ["iife"], name: "pkApp" },
      },
    },
  });
  const [output] = Array.isArray(result) ? result : [result];
  if (output === undefined || !("output" in output)) throw new Error("No bundle");
  return output.output[0].code;
}

/** The document that loads the application of a framework. It reads the route from its address. */
export async function frameworkPage(framework: Framework): Promise<(lang: string) => string> {
  const code = (await bundle(framework)).replaceAll("</script", "<\\/script");
  return (lang) => `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><title>${framework}</title></head>
<body><div id="app"></div><script>${code}</script></body></html>`;
}
