import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";

// Repeats the tests in which one failure is enough to stop a release: a choice that the user did
// not make, or a value for the wrong page. 20 repetitions take about an hour and a half, so the
// release spreads them over several machines with `--shard 1/6` and so on.

const { values } = parseArgs({
  options: { repeat: { type: "string", default: "1" }, shard: { type: "string", default: "1/1" } },
});
const repeat = Number(values.repeat);
if (!Number.isInteger(repeat) || repeat < 1) throw new Error("--repeat needs a number from 1");

const TESTS = ["clickjacking.spec", "navigation-race", "cross-site-confirm", "target.spec"];
const { status } = spawnSync(
  "playwright",
  [
    ...["test", "-c", "test/e2e/playwright.config.ts", "--project", "all", "--retries", "0"],
    ...["--repeat-each", String(repeat), "--shard", values.shard, ...TESTS, "reprompt"],
  ],
  { stdio: "inherit" },
);
process.exitCode = status ?? 1;
