import { defineConfig } from "@playwright/test";

// Latency budgets are measured one sample at a time, so nothing else may run beside them.
export default defineConfig({
  testMatch: "*.spec.ts",
  outputDir: "../../.output/perf-tests",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 180_000,
  reporter: "list",
});
