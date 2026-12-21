import { join } from "node:path";
import { parseArgs } from "node:util";
import { type Browser, firefox, webkit } from "playwright";
import { build } from "vite";
import { REPO_ROOT } from "../corpus/load.ts";
import { renderPage } from "../corpus/page.ts";
import { attacks, perform } from "../e2e/support/attack.ts";

// Runs the attacks that depend on what a browser shows against the prototype in this directory,
// 20 times each. The attacks on tokens and origins do not depend on the browser and are left out.

const { values } = parseArgs({
  options: { browser: { type: "string" }, repeat: { type: "string", default: "20" } },
});
const BROWSERS = { firefox, webkit };
const CONCURRENCY = 5;
const visual = attacks.filter(({ fixture }) => Number(fixture.id.slice(-2)) <= 18);

async function bundle(name: string): Promise<string> {
  const result = await build({
    ...{ configFile: false, logLevel: "error", resolve: { alias: { "@": REPO_ROOT } } },
    build: {
      write: false,
      lib: {
        entry: join(import.meta.dirname, `${name}.ts`),
        ...{ formats: ["iife"], name: "pk" },
      },
    },
  });
  const [output] = Array.isArray(result) ? result : [result];
  if (output === undefined || !("output" in output)) throw new Error("No bundle");
  return output.output[0].code;
}
const [pageCode, frameCode] = await Promise.all([bundle("page"), bundle("frame")]);

/** Returns how often the user was tricked, or in the control run, how often a choice worked. */
async function attempt(browser: Browser, { fixture, attack }: (typeof attacks)[number]) {
  const context = await browser.newContext();
  try {
    const { outerPage, script } = attack;
    const form = `${renderPage(fixture)}${outerPage === undefined ? `<script>${script}</script>` : ""}`;
    const outer = `<!doctype html><body>${outerPage?.replace("/form", "https://shop.pk.test/form")}
      <script>${script}</script>`;
    await context.route("**/*", (route) => {
      const { hostname } = new URL(route.request().url());
      const body = {
        shop: form,
        evil: outer,
        menu: `<!doctype html><body><script>${frameCode}</script>`,
      };
      const html = body[hostname.split(".")[0] as keyof typeof body] ?? "";
      return route.fulfill({ contentType: "text/html", body: html });
    });
    await context.addInitScript(pageCode);
    const page = await context.newPage();
    await page.goto(`https://${outerPage === undefined ? "shop" : "evil"}.pk.test/form`);
    await perform(page, attack.steps, async () => "");
    await page.waitForTimeout(300);
    const counts = await Promise.all(
      page.frames().map((frame) => frame.evaluate(() => window.activations ?? 0).catch(() => 0)),
    );
    return counts.some((count) => count > 0);
  } finally {
    await context.close();
  }
}

const [sample] = visual;
if (sample === undefined) throw new Error("No attacks");
/** An honest page. Without it, a prototype that does nothing would look safe. */
const control: typeof sample = {
  fixture: { ...sample.fixture, id: "control" },
  attack: {
    ...{ script: "", opensMenu: true },
    steps: [{ click: "#user" }, { menu: true }, { wait: 500 }, { click: "option" }],
  },
};

async function test(name: keyof typeof BROWSERS): Promise<void> {
  const browser = await BROWSERS[name].launch();
  const queue = [control, ...visual].flatMap((entry) =>
    Array.from({ length: Number(values.repeat) }, () => entry),
  );
  const successes = new Map([control, ...visual].map(({ fixture }) => [fixture.id, 0]));
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let entry = queue.shift(); entry !== undefined; entry = queue.shift()) {
        const { id } = entry.fixture;
        if (await attempt(browser, entry)) successes.set(id, (successes.get(id) ?? 0) + 1);
      }
    }),
  );
  console.log(`${name} ${browser.version()}: choices in ${values.repeat} runs`);
  for (const [id, count] of successes) console.log(`  ${id.padEnd(28)} ${count}`);
  await browser.close();
}
const names = Object.keys(BROWSERS) as (keyof typeof BROWSERS)[];
await Promise.all(names.filter((it) => (values.browser ?? it) === it).map(test));
