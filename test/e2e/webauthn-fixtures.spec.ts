import type { BrowserContext, Frame, Page } from "@playwright/test";
import type { Ceremony, Passkeys } from "../corpus/batch.ts";
import { loadCorpus } from "../corpus/load.ts";
import { renderPage } from "../corpus/page.ts";
import { createRelyingParty, PAGE_SCRIPT, type RpMessage } from "../mock-server/rp.ts";
import { firstOption, menuOpened } from "./support/menu.ts";
import { addAuthenticator } from "./support/passkeys.ts";
import { expect, PASSWORD, test } from "./support/product.ts";
import { unlessStuck, until } from "./support/test.ts";

// Plays the fixtures of the category `webauthn` in the extension as it is shipped.

const fixtures = (await loadCorpus("without")).flatMap(({ fixture }) =>
  fixture.passkeys === undefined ? [] : [{ fixture, passkeys: fixture.passkeys }],
);
const windowOf = (context: BrowserContext) =>
  context.pages().find((it) => it.url().includes("confirm.html"));

/** Runs in the page: starts a call whose end `ended` reads. */
const start = (frame: Frame, call: string) =>
  frame.evaluate(`void (window.end = undefined, (async () => ${call})().then(
    (id) => { window.end = { id }; },
    (it) => { window.end = { error: it instanceof Error || it instanceof DOMException
      ? it.name + (it instanceof DOMException ? "" : ": " + it.message) : String(it) }; }))`);
interface End {
  readonly id?: string | null;
  readonly error?: string;
}
const endOf = (frame: Frame) => frame.evaluate<End | undefined>("window.end");

async function press(context: BrowserContext, name: string): Promise<void> {
  const page = (await until(
    async () => windowOf(context),
    (it) => it !== undefined,
  )) as Page;
  const button = page.getByRole("button", { name, exact: true });
  // The buttons count only after the user had the time to read the question.
  await expect(button).toBeEnabled();
  await unlessStuck(button.click());
}
async function takeFrom(page: Page, frame: Frame, field: string): Promise<void> {
  await frame.locator(field).click();
  const { x, y } = firstOption(await menuOpened(page));
  await page.waitForTimeout(700);
  await page.mouse.move(x, y, { steps: 5 });
  await page.mouse.click(x, y);
}

async function play(page: Page, frame: Frame, ceremony: Ceremony): Promise<End> {
  const { call, presses, takesFrom, meanwhile } = ceremony;
  const context = page.context();
  let hasAsked = false;
  const onPage = () => {
    hasAsked = true;
  };
  context.on("page", onPage);
  await start(frame, call);
  for (const name of presses ?? []) await press(context, name);
  if (takesFrom !== undefined) await takeFrom(page, frame, takesFrom);
  if (meanwhile !== undefined) {
    await page.waitForTimeout(500);
    expect(await endOf(frame)).toBeUndefined();
    await frame.evaluate(meanwhile);
  }
  const end = await until(
    () => endOf(frame),
    (it) => it !== undefined,
  );
  await expect.poll(() => windowOf(context)).toBeUndefined();
  context.off("page", onPage);
  expect(hasAsked, "the extension asks").toBe(presses !== undefined);
  return end ?? {};
}

const siteOf = ({ host = "shop.pk.test", framedBy }: Passkeys) => ({ host, framedBy });

test.describe("webauthn-fixtures", () => {
  for (const { fixture, passkeys } of fixtures) {
    test(fixture.id, async ({ product, page, pages, url }) => {
      const { host, framedBy } = siteOf(passkeys);
      const authenticator = await addAuthenticator(page);
      const party = createRelyingParty({
        ...{ origin: new URL(url(host, "/")).origin, rpId: passkeys.rpId ?? host },
        ...(framedBy && { topOrigin: new URL(url(framedBy.host, "/")).origin }),
      });
      const isForeign = async (id: string) => (await authenticator.credentials()).includes(id);
      await page.exposeFunction("rp", (it: RpMessage) => party.answer(it, isForeign));
      await product.send("session/unlock", { password: PASSWORD });
      await product.allowSites();

      pages.set(`${host}/`, `${renderPage(fixture)}<script>${PAGE_SCRIPT}</script>`);
      if (framedBy !== undefined) {
        const frame = `<iframe src="${url(host, "/")}" allow="${framedBy.allow}"
          width="900" height="600"></iframe>`;
        pages.set(`${framedBy.host}/`, `<!doctype html><title>Outer page</title>${frame}`);
      }
      await page.bringToFront();
      await page.goto(url(framedBy?.host ?? host, "/"));
      const frame = page.frames().find((it) => it.url() === url(host, "/"));
      if (frame === undefined) throw new Error("There is no such page");

      for (const ceremony of passkeys.ceremonies) {
        // It answers by itself, also a request that waits for the user next to a field.
        const waits = ceremony.takesFrom !== undefined || ceremony.meanwhile !== undefined;
        await authenticator.setPresent(!waits);
        const { id, error } = await play(page, frame, ceremony);
        const { ends } = ceremony;
        const isCredential = ends === "vault" || ends === "browser";
        expect(error, ceremony.call).toBe(ends === null || isCredential ? undefined : ends);
        if (ends === null) expect(id, ceremony.call).toBeNull();
        if (isCredential) {
          expect(await isForeign(id ?? ""), ceremony.call).toBe(ends === "browser");
        }
        await page.bringToFront();
      }
    });
  }
});
