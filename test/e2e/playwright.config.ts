import { defineConfig } from "@playwright/test";

export default defineConfig({
  testMatch: "*.spec.ts",
  outputDir: "../../.output/e2e",
  fullyParallel: true,
  // Leaves room for the browsers' own processes.
  workers: 3,
  timeout: 30_000,
  forbidOnly: process.env["CI"] !== undefined,
  reporter: "list",
  projects: [
    { name: "all", grepInvert: /@alone/ },
    // Tests that measure time, after the others. Next to them, they would measure those as well.
    { name: "alone", grep: /@alone/, dependencies: ["all"], workers: 1 },
  ],
});
