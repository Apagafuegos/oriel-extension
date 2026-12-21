import { defineConfig } from "wxt";
import { contentBoundary } from "./build/content-boundary.ts";

export default defineConfig({
  modules: ["@wxt-dev/module-solid"],
  imports: false,
  manifestVersion: 3,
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
    plugins: [contentBoundary()],
    build: {
      target: ["chrome120", "firefox140", "safari17"],
      modulePreload: { polyfill: false },
    },
  }),
});
