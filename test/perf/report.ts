import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

// The samples of one latency measurement, and the budget they have to stay under.

export interface Measurement {
  readonly name: string;
  readonly unit: "ms" | "%" | "MB" | "KB";
  readonly limit: number;
  readonly minSamples: number;
  readonly samples: readonly number[];
  readonly stages?: Readonly<Record<string, readonly number[]>>;
}

const ROOT = join(import.meta.dirname, "..", "..");
const OUTPUT = join(ROOT, ".output", "perf");
/** One file per measurement, so a second spec can record into the same report. */
const fileOf = (name: string) => join(OUTPUT, `${name.replaceAll(" ", "-")}.json`);

/** Nearest rank: the value at position ceil(p * n), so p95 of 60 samples is the 57th. */
export function percentile(samples: readonly number[], p: number): number {
  if (samples.length === 0) return Number.NaN;
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.ceil(p * samples.length) - 1] ?? Number.NaN;
}

/** Writes one measurement so that the report can judge it after the run. */
export function record(measurement: Measurement): void {
  mkdirSync(OUTPUT, { recursive: true });
  writeFileSync(fileOf(measurement.name), JSON.stringify(measurement));
}

const fmt = (it: number) => (Number.isFinite(it) ? it.toFixed(2) : String(it));

/** Everything that makes a measurement unusable: too few samples, a broken one, or a blown budget. */
export function failuresOf(all: readonly Measurement[]): string[] {
  const failures: string[] = [];
  for (const { name, unit, limit, minSamples, samples } of all) {
    const reasons: string[] = [];
    if (samples.length < minSamples) reasons.push(`${samples.length} of ${minSamples} samples`);
    const broken = samples.findIndex((it) => !Number.isFinite(it));
    if (broken >= 0) reasons.push(`sample ${broken} is ${fmt(samples[broken] ?? Number.NaN)}`);
    const p95 = percentile(samples, 0.95);
    if (p95 >= limit) reasons.push(`p95 ${fmt(p95)} ${unit} >= ${limit} ${unit}`);
    if (reasons.length > 0) failures.push(`${name}: ${reasons.join("; ")}`);
  }
  return failures;
}

const readAll = (): Measurement[] =>
  readdirSync(OUTPUT)
    .filter((it) => it.endsWith(".json"))
    .map((it) => JSON.parse(readFileSync(join(OUTPUT, it), "utf8")) as Measurement)
    .sort((a, b) => a.name.localeCompare(b.name));

function printOne({ name, unit, limit, samples, stages }: Measurement): void {
  const n = samples.length;
  const max = n === 0 ? Number.NaN : Math.max(...samples);
  const verdict = failuresOf([{ name, unit, limit, minSamples: 0, samples }]).length > 0;
  console.log(
    `${name.padEnd(34)} n=${String(n).padStart(3)}` +
      `  median ${fmt(percentile(samples, 0.5))}${unit}` +
      `  p95 ${fmt(percentile(samples, 0.95))}${unit}` +
      `  max ${fmt(max)}${unit}` +
      `  limit ${limit}${unit}  ${verdict ? "OVER" : "ok"}`,
  );
  for (const [stage, values] of Object.entries(stages ?? {})) {
    console.log(
      `  ${stage.padEnd(32)} median ${fmt(percentile(values, 0.5))}${unit}` +
        `  p95 ${fmt(percentile(values, 0.95))}${unit}`,
    );
  }
}

// Running this file itself drives the perf tests and then judges what they recorded.

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      /** Fails when a measurement has too few samples, a broken one, or blows its budget. */
      gate: { type: "boolean", default: false },
    },
  });
  rmSync(OUTPUT, { recursive: true, force: true });
  mkdirSync(OUTPUT, { recursive: true });
  const run = spawnSync(
    "pnpm",
    ["exec", "playwright", "test", "-c", "test/perf/playwright.config.ts"],
    { cwd: ROOT, stdio: "inherit" },
  );
  const all = readAll();
  for (const measurement of all) printOne(measurement);
  const failures = failuresOf(all);
  if (failures.length > 0) {
    console.log("\nfailures:");
    for (const it of failures) console.log(`  ${it}`);
  }
  if (run.status !== 0) console.log(`playwright exited with ${run.status}`);
  if (all.length === 0) console.log("no measurements were recorded");
  const over = values.gate && failures.length > 0;
  if (over) console.log(`${failures.length} measurements are over budget`);
  process.exitCode = run.status !== 0 || all.length === 0 || over ? 1 : 0;
}
