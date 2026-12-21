import type { Frame, Page } from "@playwright/test";
import type { Fixture, Stage } from "../corpus/batch.ts";
import { loadCorpus } from "../corpus/load.ts";
import { renderPage } from "../corpus/page.ts";
import { noNotice, noticeSaying, press } from "./support/notice.ts";
import { type Background, expect, type Scope, test, until } from "./support/test.ts";

// Plays the fixtures of the category `flow`: pages that ask for one thing after the other, change
// under the user's hands, or accept and refuse what was typed in.

const flows = (await loadCorpus("without")).flatMap(({ fixture }) =>
  fixture.flow === undefined ? [] : [{ fixture, flow: fixture.flow }],
);

/** What the item `steps` puts into a field of a kind. */
const VALUES: Readonly<Record<string, string>> = {
  ...{ username: "jane", email: "jane", currentPassword: "canary-password", totp: "123456" },
};
/** Longer than anything waits before it fills or offers to save. */
const SETTLED = 3_600;

/** What the user types into a field of a kind. */
const typedText = (kind: string) =>
  kind === "email" || kind === "mustNotFill"
    ? "typed@pk.test"
    : `typed-${kind === "confirmPassword" ? "newPassword" : kind}`;

type Shown = Record<string, string>;

/** The address of every stage. A stage without a page of its own stays where the one before is. */
function addressesOf(first: string, stages: readonly Stage[]): { host: string; path: string }[] {
  const all = [{ host: first, path: "/" }];
  for (const [index, { how }] of stages.entries()) {
    const { host, path } = all[index] ?? { host: "", path: "" };
    all.push({
      host: how === "redirect" ? "id.pk.test" : host,
      path: how === "replace" || how === "insert" ? path : `/${index + 1}`,
    });
  }
  return all;
}

/** Runs in the page: puts the stages that need no new document in place, and leads to the others. */
interface Script {
  readonly html: string;
  readonly how: Stage["how"];
  readonly onFocus: boolean;
  readonly address: string;
}
function play(script: readonly Script[]): void {
  let at = 0;
  const go = () => {
    const next = script[at++];
    if (next === undefined) return;
    if (next.how === "page" || next.how === "redirect") {
      location.assign(next.address);
      return;
    }
    if (next.how === "route") history.pushState(null, "", next.address);
    const parsed = new DOMParser().parseFromString(next.html, "text/html").body.childNodes;
    if (next.how === "insert") document.querySelector("[data-slot]")?.append(...parsed);
    else document.body.replaceChildren(...parsed);
    const soon = script[at];
    if (soon?.onFocus) enter();
  };
  const enter = () =>
    document.addEventListener("focusin", () => setTimeout(go, 150), { once: true });
  if (script[0]?.onFocus) enter();
  // Like a real site: a button or Enter sends the form, and the answer takes a moment.
  const send = () => {
    if (script[at]?.onFocus !== true) setTimeout(go, 150);
  };
  document.addEventListener("submit", (event) => {
    event.preventDefault();
    send();
  });
  document.addEventListener("click", (event) => {
    const button = (event.target as Element).closest("button[type=button][data-next]");
    if (button !== null) send();
  });
}

function serve(
  pages: Map<string, string>,
  url: (host: string, path: string) => string,
  first: string,
  fixture: Fixture,
  stages: readonly Stage[],
): void {
  const addresses = addressesOf(first, stages);
  const script = stages.map((stage, index): Script => {
    const { host, path } = addresses[index + 1] ?? { host: "", path: "" };
    const { html, how, on } = stage;
    return { html, how, onFocus: on === "focus", address: url(host, path) };
  });
  const all = [{ how: "page", html: fixture.html }, ...stages];
  for (const [index, { how, html }] of all.entries()) {
    if (how !== "page" && how !== "redirect") continue;
    const { host, path } = addresses[index] ?? { host: "", path: "" };
    const rest = JSON.stringify(script.slice(index)).replaceAll("<", "\\u003c");
    const code = `<script>(${play.toString()})(${rest})</script></body>`;
    pages.set(
      `${host}${path}`,
      renderPage({ ...fixture, html }).replace("</body>", () => code),
    );
  }
}

/** Boxes of a split code get one digit each. */
function expectedValues(fields: Fixture["expect"]["fields"], isFilled: boolean): Shown {
  const codes = Object.keys(fields).filter((it) => fields[it] === "totp");
  return Object.fromEntries(
    Object.entries(fields).map(([selector, kind]) => {
      const value = isFilled ? (VALUES[kind] ?? "") : "";
      return [
        selector,
        codes.length > 1 && kind === "totp" ? (value[codes.indexOf(selector)] ?? "") : value,
      ];
    }),
  );
}
const read = (page: Page | Frame, selectors: readonly string[]) =>
  page
    .evaluate(
      (all) =>
        Object.fromEntries(
          all.map((it) => [it, document.querySelector<HTMLInputElement>(it)?.value ?? "missing"]),
        ),
      selectors,
    )
    // The page is on its way to the next step.
    .catch((): Shown => ({}));

async function expectShown(page: Page, id: string, expected: Shown): Promise<void> {
  const selectors = Object.keys(expected);
  await expect.poll(() => read(page, selectors), { message: id, timeout: 8_000 }).toEqual(expected);
}
const focused = ({ worker }: Background) =>
  worker.evaluate(() => (globalThis as Scope).harness.focused());

for (const { fixture, flow } of flows) {
  const { id } = fixture;
  const { stages, saves } = flow;

  if (saves === undefined) {
    test(`flow › ${id} is filled after one choice`, async ({ pages, url, page, background }) => {
      serve(pages, url, "steps.pk.test", fixture, stages);
      await page.goto(url("steps.pk.test", "/"));
      const first = Object.entries(fixture.expect.fields).find(([, it]) => it !== "mustNotFill");
      await page.locator(first?.[0] ?? "").click();
      await background.focusedOn(new URL(page.url()).origin);

      // What the page changes by itself comes before the choice.
      const own = stages.filter(({ on }) => on === "focus");
      let { fields } = fixture.expect;
      for (const { how, fields: added } of own) {
        fields = how === "insert" ? { ...fields, ...added } : added;
        await expectShown(page, id, expectedValues(fields, false));
        // The elements may have had the same names before.
        await page.waitForTimeout(400);
        if (how === "insert") continue;
        // The user goes back into the form, whose old field is gone.
        const { count } = await focused(background);
        await page.locator(Object.keys(fields)[0] ?? "").click();
        await until(
          async () => (await focused(background)).count,
          (it) => it > count,
        );
      }
      expect(await background.fill("steps")).toMatchObject({ status: "done", failed: [] });
      await expectShown(page, `${id} at first`, expectedValues(fields, true));

      for (const stage of stages.slice(own.length)) {
        const kept = stage.how === "insert" ? expectedValues(fields, true) : {};
        await page.locator("[data-next]").click();
        fields = stage.fields;
        await expectShown(page, `${id} ${stage.how}`, { ...kept, ...expectedValues(fields, true) });
      }
    });
    continue;
  }

  test(`flow › ${id} ${saves === null ? "offers nothing" : "offers to save"}`, async ({
    pages,
    url,
    page,
    background,
  }) => {
    serve(pages, url, "new.pk.test", fixture, stages);
    await page.goto(url("new.pk.test", "/"));
    let { fields } = fixture.expect;
    for (const stage of stages) {
      for (const [selector, kind] of Object.entries(fields)) {
        await page.locator(selector).click();
        await page.locator(selector).pressSequentially(typedText(kind));
      }
      await page.locator("[data-next]").click();
      const title = /<h1>(.*?)<\/h1>/.exec(stage.html)?.[1] ?? "";
      await page.getByRole("heading", { name: title, exact: true }).waitFor();
      ({ fields } = stage);
    }
    if (saves === null) {
      await page.waitForTimeout(SETTLED);
      await noNotice(page);
      return;
    }
    await press(page, await noticeSaying(page, "Save this login?"), "Save");
    await noticeSaying(page, "Saved");
    const saved = await background.worker.evaluate(() => (globalThis as Scope).harness.saved);
    expect(saved).toMatchObject([saves]);
  });
}
