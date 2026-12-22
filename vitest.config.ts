import { playwright } from "@vitest/browser-playwright";
import solid from "vite-plugin-solid";
import { defineConfig } from "vitest/config";
import type { BrowserCommand } from "vitest/node";
import { coreFactory } from "./build/core-module.ts";

const root = import.meta.dirname;

/** Real mouse input in the coordinates of the test's own document. */
const mouse: BrowserCommand<["move" | "down" | "up", number?, number?]> = async (
  { page, iframe },
  action,
  x = 0,
  y = 0,
) => {
  const box = await iframe.owner().boundingBox();
  if (action === "move") await page.mouse.move((box?.x ?? 0) + x, (box?.y ?? 0) + y);
  else await page.mouse[action]();
};

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias: { "@": root } },
        test: { name: "unit", include: ["test/vitest/**/*.test.ts"] },
      },
      {
        // Real layout, focus and events. Everything that touches the DOM is tested here.
        plugins: [coreFactory(), solid({ include: ["**/{entrypoints,src,test/vitest}/**/*.tsx"] })],
        resolve: { alias: { "@": root } },
        test: {
          name: "browser",
          include: ["test/browser/**/*.test.ts", "test/vitest/**/*.test.tsx"],
          testTimeout: 10_000,
          browser: {
            enabled: true,
            headless: true,
            screenshotFailures: false,
            commands: { mouse },
            provider: playwright(),
            viewport: { width: 1000, height: 700 },
            instances: [{ browser: "chromium" }, { browser: "firefox" }],
          },
        },
      },
    ],
  },
});
