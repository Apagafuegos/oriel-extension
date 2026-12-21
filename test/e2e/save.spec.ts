import type { Page } from "@playwright/test";
import { noNotice, noticeSaying, press } from "./support/notice.ts";
import { type Background, expect, type Scope, test } from "./support/test.ts";

const FORM = (action = "/account") => `<!doctype html><title>Sign in</title>
  <form action="${action}">
    <label>Username <input name="username" autocomplete="username"></label>
    <label>Password <input name="password" type="password" autocomplete="current-password"></label>
    <button>Sign in</button>
  </form>`;
const WELCOME = "<!doctype html><title>Account</title><h1>Welcome</h1>";
/** Longer than the page has to go without a password field. */
const SETTLED = 3_600;

const stored = ({ worker }: Background) =>
  worker.evaluate(async () => (await (globalThis as Scope).harness.stored()).session);
const saved = ({ worker }: Background) =>
  worker.evaluate(() => (globalThis as Scope).harness.saved);

async function signIn(page: Page, address: string, username = "new-user"): Promise<void> {
  await page.goto(address);
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill("typed-secret");
  await page.getByRole("button", { name: "Sign in" }).click();
}

test.describe("save", () => {
  test("offers a login after the site has moved on, and stores it once", async ({
    pages,
    url,
    page,
    background,
  }) => {
    pages.set("new.pk.test/", FORM());
    pages.set("new.pk.test/account", WELCOME);
    await signIn(page, url("new.pk.test", "/"));
    const notice = await noticeSaying(page, "Save this login?");
    expect(await notice.locator("body").textContent()).not.toContain("typed-secret");
    await press(page, notice, "Save");
    await noticeSaying(page, "Saved");
    const origin = new URL(url("new.pk.test", "/")).origin;
    expect(await saved(background)).toEqual([
      { name: "new.pk.test", username: "new-user", password: "typed-secret", uri: origin },
    ]);
    expect(await stored(background)).not.toContain("typed-secret");
    // The vault knows it now.
    await signIn(page, url("new.pk.test", "/"));
    await page.waitForTimeout(SETTLED);
    await noNotice(page);
  });

  test("offers nothing after a refused sign-in", async ({ pages, url, page, background }) => {
    pages.set("new.pk.test/", FORM("/again"));
    pages.set("new.pk.test/again", `${FORM()}<p>Wrong password</p>`);
    await signIn(page, url("new.pk.test", "/"));
    await page.waitForURL(/again/);
    await page.waitForTimeout(SETTLED);
    await noNotice(page);
    expect(await stored(background)).not.toContain("typed-secret");
  });

  test("tells acceptance from refusal in a single page", async ({
    pages,
    url,
    page,
    background,
  }) => {
    pages.set(
      "new.pk.test/",
      `${FORM()}<p id="message"></p><script>
        let attempts = 0;
        const form = document.querySelector("form");
        form.addEventListener("submit", (event) => {
          event.preventDefault();
          setTimeout(() => {
            if (++attempts === 1) message.textContent = "Wrong password";
            else form.outerHTML = "<h1>Welcome</h1>";
          }, 200);
        });
      </script>`,
    );
    await signIn(page, url("new.pk.test", "/"));
    await page.waitForTimeout(SETTLED);
    await noNotice(page);
    await page.getByLabel("Password").fill("second-secret");
    await page.getByRole("button", { name: "Sign in" }).click();
    const notice = await noticeSaying(page, "Save this login?");
    await press(page, notice, "Save");
    await noticeSaying(page, "Saved");
    expect(await saved(background)).toMatchObject([
      { username: "new-user", password: "second-secret" },
    ]);
  });

  test("joins the steps of a sign-in", async ({ pages, url, page, background }) => {
    pages.set(
      "new.pk.test/",
      `<!doctype html><title>1</title><form action="/password">
        <label>Username <input name="username" autocomplete="username"></label><button>Next</button></form>`,
    );
    pages.set(
      "new.pk.test/password",
      `<!doctype html><title>2</title><form action="/account"><label>Password
        <input name="password" type="password" autocomplete="current-password"></label><button>Go</button></form>`,
    );
    pages.set("new.pk.test/account", WELCOME);
    await page.goto(url("new.pk.test", "/"));
    await page.getByLabel("Username").fill("two-steps");
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByLabel("Password").fill("typed-secret");
    await page.keyboard.press("Enter");
    await press(page, await noticeSaying(page, "two-steps"), "Save");
    await noticeSaying(page, "Saved");
    expect(await saved(background)).toMatchObject([
      { username: "two-steps", password: "typed-secret" },
    ]);
  });

  test("updates a changed password and keeps the old one", async ({
    pages,
    url,
    page,
    background,
  }) => {
    pages.set("shop.pk.test/", FORM());
    pages.set("shop.pk.test/account", WELCOME);
    await signIn(page, url("shop.pk.test", "/"), "JANE");
    await press(page, await noticeSaying(page, "Update the password of Shop?"), "Update");
    await noticeSaying(page, "Updated");
    const updated = await background.worker.evaluate(() => (globalThis as Scope).harness.updated);
    expect(updated).toMatchObject([
      { itemId: "login", password: "typed-secret", previousPassword: "canary-password" },
    ]);
  });

  test("forgets the credentials when the vault is locked", async ({
    pages,
    url,
    page,
    background,
  }) => {
    pages.set("new.pk.test/", FORM());
    pages.set("new.pk.test/account", WELCOME);
    await signIn(page, url("new.pk.test", "/"));
    await noticeSaying(page, "Save this login?");
    expect(await stored(background)).toContain("typed-secret");
    await background.worker.evaluate(() => (globalThis as Scope).harness.lock());
    expect(await stored(background)).not.toContain("typed-secret");
    await noNotice(page);
  });

  test("forgets the credentials when the tab is closed", async ({
    pages,
    url,
    context,
    page,
    background,
  }) => {
    pages.set("new.pk.test/", FORM());
    pages.set("new.pk.test/account", WELCOME);
    await page.goto("about:blank");
    const tab = await context.newPage();
    await signIn(tab, url("new.pk.test", "/"));
    await expect.poll(() => stored(background)).toContain("typed-secret");
    await tab.close();
    await expect.poll(() => stored(background)).not.toContain("typed-secret");
  });
});
