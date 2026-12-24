import type { BrowserContext, Page } from "@playwright/test";
import { firstOption, menuOpened } from "./support/menu.ts";
import { noticeSaying, press } from "./support/notice.ts";
import { addAuthenticator } from "./support/passkeys.ts";
import { expect, PASSWORD, test } from "./support/product.ts";
import { unlessStuck, until } from "./support/test.ts";

// Passkeys next to a field and after a sign-in with a password, in the extension as it is shipped.

const SITE = `<!doctype html><title>Sign in</title><form>
  <input name="user" autocomplete="username webauthn">
  <input name="pass" type="password" autocomplete="current-password"></form><script>
  const text = (it) => new TextEncoder().encode(it);
  const create = (rest) => navigator.credentials.create({ publicKey: {
    challenge: text("challenge"), rp: { name: "Shop" },
    user: { id: text("user"), name: "jane", displayName: "Jane" },
    pubKeyCredParams: [{ type: "public-key", alg: -7 }],
    authenticatorSelection: { residentKey: "required" },
  }, ...rest });
  const get = (rest) => navigator.credentials.get({
    publicKey: { challenge: text("challenge") }, mediation: "conditional", ...rest,
  });
  const outcomeOf = (call) => call.then((it) => it.id, (it) => it.name);
</script>`;
const start = (page: Page, call: string) =>
  page.evaluate(`void (window.isEnded = false,
    window.call = outcomeOf(${call}).finally(() => { window.isEnded = true; }))`);
const ended = async (page: Page): Promise<string> => {
  await expect.poll(() => page.evaluate("window.isEnded"), { timeout: 5_000 }).toBe(true);
  return page.evaluate<string>("window.call");
};

const sessionKeys = (page: Page) =>
  page.evaluate(async () => {
    const { chrome } = globalThis as unknown as {
      chrome: { storage: { session: { get(): Promise<object> } } };
    };
    return Object.keys(await chrome.storage.session.get());
  });

/** The window that asks the user. */
const question = (context: BrowserContext) =>
  until(
    async () => context.pages().find((it) => it.url().includes("confirm.html")),
    (it) => it !== undefined,
  ) as Promise<Page>;
async function register(context: BrowserContext, page: Page, button = "Save"): Promise<string> {
  await start(page, "create()");
  await unlessStuck((await question(context)).getByRole("button", { name: button }).click());
  const id = await ended(page);
  await page.bringToFront();
  return id;
}

/** Of all frames, because an empty one for the next menu can appear while a menu is open. */
async function optionsIn(page: Page): Promise<string[]> {
  const titles = page
    .frames()
    .filter((it) => it.url().includes("menu.html"))
    .map((it) =>
      it
        .getByRole("option")
        .locator(".title")
        .allTextContents()
        .catch(() => []),
    );
  return (await Promise.all(titles)).flat();
}
/** Takes the first option of a field, like a user who looks at it before. */
async function choose(page: Page, field: string, options: string[]): Promise<void> {
  await page.locator(field).click();
  await expect.poll(() => optionsIn(page)).toEqual(options);
  // The menu ignores choices until the user had the time to see it.
  await page.waitForTimeout(700);
  const { x, y } = firstOption(await menuOpened(page));
  // A pointer that appears deep inside the menu did not move there, and does not count.
  await page.mouse.move(x, y, { steps: 5 });
  await page.mouse.click(x, y);
}

/** What the browser does by itself after half a minute. Returns how to wait for the end. */
async function stopBackground(context: BrowserContext, page: Page): Promise<() => Promise<void>> {
  const devtools = await context.newCDPSession(page);
  const targets = async () => (await devtools.send("Target.getTargets")).targetInfos;
  const worker = (await targets()).find(({ type }) => type === "service_worker");
  if (worker === undefined) throw new Error("The background is not running");
  const { targetId } = worker;
  const { success } = await devtools.send("Target.closeTarget", { targetId });
  expect(success).toBe(true);
  return async () => {
    await until(targets, (all) => !all.some((it) => it.targetId === targetId));
  };
}

const HOST = "shop.pk.test";

test.describe("conditional", () => {
  test.beforeEach(async ({ product, page, pages, url }) => {
    await product.send("session/unlock", { password: PASSWORD });
    await product.allowSites();
    pages.set(`${HOST}/`, SITE);
    await page.goto(url(HOST, "/"));
  });

  test("signs in with the passkey that was chosen next to the field", async ({ context, page }) => {
    // Nobody confirms there, so the browser's own request stays open until ours ends it.
    await addAuthenticator(page, false);
    const id = await register(context, page);
    await start(page, "get()");
    // The passkey, and the login that holds it.
    await choose(page, "[name=user]", [HOST, HOST]);
    expect(await ended(page)).toBe(id);
  });

  test("offers the passkey also after the browser has suspended the background", async ({
    context,
    page,
  }) => {
    await addAuthenticator(page, false);
    const id = await register(context, page);
    await start(page, "get()");
    // The request has to reach the background first.
    await page.waitForTimeout(500);
    await (await stopBackground(context, page))();
    expect(await page.evaluate("window.isEnded")).toBe(false);
    await choose(page, "[name=user]", [HOST, HOST]);
    expect(await ended(page)).toBe(id);
  });

  test("still opens the menu when the background goes away at that moment", async ({
    context,
    page,
  }) => {
    await addAuthenticator(page, false);
    await register(context, page);
    // The click may start the background again at once, which then keeps its ID in the list.
    await Promise.all([stopBackground(context, page), page.locator("[name=user]").click()]);
    await expect.poll(() => optionsIn(page)).toEqual([HOST]);
  });

  test("takes the option away when the page withdraws the request", async ({ context, page }) => {
    await addAuthenticator(page, false);
    await register(context, page);
    await page.evaluate("window.controller = new AbortController()");
    await start(page, "get({ signal: controller.signal })");
    await page.locator("[name=user]").click();
    await expect.poll(() => optionsIn(page)).toEqual([HOST, HOST]);
    await page.evaluate("controller.abort()");
    expect(await ended(page)).toBe("AbortError");
    await expect.poll(() => optionsIn(page)).toEqual([HOST]);
  });

  test("offers no passkey after the browser's own one was used", async ({ context, page }) => {
    const authenticator = await addAuthenticator(page, false);
    await register(context, page);
    await authenticator.setPresent(true);
    const id = await register(context, page, "Use another device");
    expect(await authenticator.credentials()).toEqual([id]);
    await start(page, "get()");
    expect(await ended(page)).toBe(id);
    await page.locator("[name=user]").click();
    await expect.poll(() => optionsIn(page)).toEqual([HOST]);
  });

  test("adds a passkey after a sign-in with a password if the user allows it", async ({
    context,
    page,
    product,
  }) => {
    await addAuthenticator(page, false);
    await product.saveLogin("My shop", new URL(page.url()).origin);
    const settings = await context.newPage();
    await settings.goto(`${product.baseUrl}options.html`);
    await settings.getByLabel("Let websites add a passkey").check();
    await settings.close();
    await page.bringToFront();
    await choose(page, "[name=pass]", ["My shop"]);
    await expect(page.locator("[name=pass]")).toHaveValue("canary-password");
    // The page shows the password a moment before the background has noted which login it was.
    await expect.poll(() => sessionKeys(product.page)).toContain("filled");

    await start(page, `create({ mediation: "conditional" })`);
    expect(await ended(page)).toHaveLength(43);
    expect(context.pages().some((it) => it.url().includes("confirm.html"))).toBe(false);
    const notice = await noticeSaying(page, "Passkey added");
    await start(page, "get()");
    await page.locator("[name=user]").click();
    await expect.poll(() => optionsIn(page)).toEqual(["My shop", "My shop"]);

    await press(page, notice, "Undo");
    await noticeSaying(page, "Passkey removed");
    await page.locator("[name=pass]").click();
    // Once with the first menu already open, which a fast machine would never get to.
    await menuOpened(page);
    await page.locator("[name=user]").click();
    await expect.poll(() => optionsIn(page)).toEqual(["My shop"]);
  });
});
