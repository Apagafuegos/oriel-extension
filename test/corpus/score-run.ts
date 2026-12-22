import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium, firefox } from "playwright";
import { build } from "vite";
import { loadCorpus, REPO_ROOT } from "./load.ts";
import { renderPage } from "./page.ts";
import { gateFailures, type PageResult, type Score, safetyFailures, scoreCorpus } from "./score.ts";
import { HOST_RULES, startServer } from "./server.ts";

// Opens every fixture in a real browser and compares what the engine finds with the expectations.

const { values } = parseArgs({
  options: {
    /** Fails below the release thresholds. Unsafe results fail in any case. */
    gate: { type: "boolean", default: false },
    /** Scores the holdout alone, and prints totals only so that it stays unseen. */
    holdout: { type: "boolean", default: false },
    /** Removes all `autocomplete` attributes first, so that only words and structure count. */
    "without-autocomplete": { type: "boolean", default: false },
    browser: { type: "string", default: "chromium" },
  },
});

async function bundle(): Promise<string> {
  const result = await build({
    configFile: false,
    logLevel: "error",
    resolve: { alias: { "@": REPO_ROOT } },
    build: {
      write: false,
      minify: false,
      lib: {
        entry: join(import.meta.dirname, "evaluate.ts"),
        formats: ["iife"],
        name: "pkCorpus",
      },
    },
  });
  const output = Array.isArray(result) ? result[0] : result;
  if (output === undefined || !("output" in output)) throw new Error("No bundle");
  return output.output[0].code;
}

const entries = await loadCorpus(values.holdout ? "only" : "without");
const pages = new Map(entries.map(({ fixture }) => [`/${fixture.id}/`, renderPage(fixture)]));
const server = await startServer(({ pathname }) => pages.get(pathname));
const isFirefox = values.browser === "firefox";
const browser = await (isFirefox ? firefox : chromium).launch(
  isFirefox
    ? { firefoxUserPrefs: { "network.dns.localDomains": "corpus.pk.test" } }
    : { args: HOST_RULES },
);
try {
  const code = await bundle();
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  const results = [];
  for (const entry of entries) {
    await page.goto(server.url("corpus.pk.test", `/${entry.fixture.id}/`));
    await page.addScriptTag({ content: code });
    const result = await page.evaluate(
      ([selectors, ignore]) =>
        (
          globalThis as unknown as {
            evaluatePage(selectors: readonly string[], ignore: boolean): PageResult;
          }
        ).evaluatePage(selectors, ignore),
      [Object.keys(entry.fixture.expect.fields), values["without-autocomplete"]] as const,
    );
    results.push({ entry, result });
  }

  const score = scoreCorpus(results);
  const line = (name: string, { precision, recall, correct, classified, fillable }: Score) =>
    `${name.padEnd(9)} precision ${precision.toFixed(4)}  recall ${recall.toFixed(4)}  (${correct} right of ${classified} classified, ${fillable} fillable)`;
  console.log(
    `${entries.length} ${values.holdout ? "holdout " : ""}fixtures in ${values.browser}` +
      `${values["without-autocomplete"] ? " without autocomplete" : ""}`,
  );
  console.log(line("overall", score.overall));
  for (const [name, it] of Object.entries({ ...score.categories, ...score.languages })) {
    console.log(line(name, it));
  }
  console.log(`intents   ${score.intents.correct} of ${score.intents.total} fixtures`);
  console.log(`unsafe    ${score.unsafe} fields that must stay empty were classified`);
  const timings = results.flatMap(({ result }) => result.timings).sort((a, b) => a - b);
  const p95 = timings[Math.floor(timings.length * 0.95)] ?? 0;
  console.log(`reading a form: p95 ${p95.toFixed(1)} ms of ${timings.length}`);
  if (values.holdout) {
    console.log("Mistakes are not listed, because engine authors must not see the holdout.");
  } else {
    for (const { fixture, expected, result } of score.mistakes) {
      const { selector, kind, veto, signals } = result;
      const reasons = signals.map((it) => `${it.kind}:${it.signal}${it.weight}`).join(" ");
      console.log(
        `MISTAKE ${fixture} ${selector}: expected ${expected}, got ${kind ?? "nothing"}` +
          ` (veto ${veto}, score ${result.score}) ${reasons}`,
      );
    }
    for (const { fixture, expected, actual } of score.intentMistakes) {
      console.log(`INTENT ${fixture}: expected ${expected}, got ${actual}`);
    }
  }
  const failures = gateFailures(score, values.holdout);
  for (const failure of failures)
    console.log(`${values.gate ? "ERROR" : "below gate:"} ${failure}`);
  if ((values.gate ? failures : safetyFailures(score)).length > 0) process.exitCode = 1;
} finally {
  await browser.close();
  await server.close();
}
