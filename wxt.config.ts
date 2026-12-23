import { defineConfig } from "wxt";
import { contentBoundary } from "./build/content-boundary.ts";
import { coreFactory, coreModule } from "./build/core-module.ts";
import { icons } from "./build/icons.ts";
import { manifest } from "./build/manifest.ts";
import { plainEntry } from "./build/plain-entry.ts";

export default defineConfig({
  modules: ["@wxt-dev/module-solid"],
  imports: false,
  manifestVersion: 3,
  manifest: ({ browser }) => manifest(browser),
  hooks: {
    // WXT wraps content scripts in a context that announces itself to the page, can be stopped by a
    // forged page event, and watches the location. The background registers our script by itself,
    // so it is built as a plain script.
    "entrypoints:found": (_, entrypoints) => {
      for (const entrypoint of entrypoints) {
        if (entrypoint.name === "content") entrypoint.type = "unlisted-script";
      }
    },
  },
  vite: () => ({
    plugins: [coreModule(), coreFactory(), contentBoundary(), icons(), plainEntry()],
    build: {
      target: ["chrome120", "firefox140", "safari17"],
      modulePreload: { polyfill: false },
      // About 300 bytes smaller than the default for the content script, which is close to its limit.
      minify: "terser",
      terserOptions: { ecma: 2020, compress: { passes: 3, inline: 1 } },
    },
  }),
});
