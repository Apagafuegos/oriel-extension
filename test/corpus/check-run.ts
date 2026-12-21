import { parseArgs } from "node:util";
import { checkCorpus } from "./check.ts";
import { loadCorpus, loadRoutes } from "./load.ts";

const { values } = parseArgs({
  options: {
    /** Reports missing fixtures without failing, until all batches exist. */
    "allow-incomplete": { type: "boolean", default: false },
    /** Checks the holdout alone. */
    holdout: { type: "boolean", default: false },
  },
});

const { errors, gaps, categories, languages, total, holdout } = checkCorpus(
  await loadCorpus(values.holdout ? "only" : "with"),
  values.holdout ? [] : await loadRoutes(),
);
const list = (counts: Readonly<Record<string, number>>) =>
  Object.entries(counts)
    .map(([name, count]) => `${name} ${count}`)
    .join(", ");
console.log(`corpus: ${total} fixtures, ${holdout} of them holdout`);
console.log(`categories: ${list(categories)}`);
console.log(`languages: ${list(languages)}`);
const incomplete = values["allow-incomplete"] || values.holdout;
for (const gap of values.holdout ? [] : gaps)
  console.log(`${incomplete ? "missing" : "ERROR"} ${gap}`);
for (const error of errors) console.error(`ERROR ${error}`);
if (errors.length > 0 || (gaps.length > 0 && !incomplete)) process.exitCode = 1;
