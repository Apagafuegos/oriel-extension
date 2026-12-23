import { defineConfig } from "@playwright/test";

/** Makes the pictures for the stores: `pnpm store:screenshots`. */
export default defineConfig({
  testMatch: "*.spec.ts",
  outputDir: "../../.output/store",
  workers: 1,
  timeout: 60_000,
  reporter: "list",
});
