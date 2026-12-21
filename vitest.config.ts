import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

const root = import.meta.dirname;

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias: { "@": root } },
        test: { name: "unit", include: ["test/vitest/**/*.test.{ts,tsx}"] },
      },
      {
        // Real layout, focus and events. Everything that touches the DOM is tested here.
        resolve: { alias: { "@": root } },
        test: {
          name: "browser",
          include: ["test/browser/**/*.test.ts"],
          testTimeout: 10_000,
          browser: {
            enabled: true,
            headless: true,
            screenshotFailures: false,
            provider: playwright(),
            viewport: { width: 1000, height: 700 },
            instances: [{ browser: "chromium" }, { browser: "firefox" }],
          },
        },
      },
    ],
  },
});
