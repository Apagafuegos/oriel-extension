import type { Page } from "@playwright/test";
import { menuClosed, menuOpened, offerMenus } from "./support/menu.ts";
import { noNotice, noticeSaying, press } from "./support/notice.ts";
import { type Background, expect, type Scope, test } from "./support/test.ts";

const LOGIN = `<!doctype html><title>Sign in</title><form>
  <label>Username <input name="username" autocomplete="username"></label>
  <label>Password <input name="password" type="password" autocomplete="current-password"></label>
  </form>`;
const SIGN_UP = `<!doctype html><title>Sign up</title><form>
  <label>Email <input name="email" type="email" autocomplete="email"></label>
  <label>New password <input name="password" type="password" autocomplete="new-password"
    passwordrules="minlength: 12; maxlength: 12; required: digit; allowed: lower"></label>
  <label>Repeat password <input name="repeat" type="password" autocomplete="new-password"></label>
  </form>`;

/** What the browser does when the user presses the keys, which tests cannot press for it. */
const pressShortcut = ({ worker }: Background) =>
  worker.evaluate(() => {
    const { chrome } = globalThis as unknown as {
      chrome: { commands: { onCommand: { dispatch(command: string): void } } };
    };
    chrome.commands.onCommand.dispatch("fill");
  });
const contextMenu = ({ worker }: Background, id: string) =>
  worker.evaluate((it) => (globalThis as Scope).harness.contextMenu(it), id);
const choosers = ({ worker }: Background) =>
  worker.evaluate(() => (globalThis as Scope).harness.choosers.length);
const value = (page: Page, name: string) => page.locator(`[name="${name}"]`);

test.describe("shortcut", () => {
  test("is registered under the name that the background knows", async ({ background }) => {
    const names = await background.worker.evaluate(async () => {
      const { chrome } = globalThis as unknown as {
        chrome: { commands: { getAll(): Promise<{ name: string }[]> } };
      };
      return (await chrome.commands.getAll()).map(({ name }) => name);
    });
    expect(names).toContain("fill");
  });

  test("fills the only match, also before any field was used", async ({
    pages,
    url,
    page,
    background,
  }) => {
    pages.set("shop.pk.test/", LOGIN);
    await page.goto(url("shop.pk.test", "/"));
    await pressShortcut(background);
    await expect(value(page, "password")).toHaveValue("canary-password");
    await expect(value(page, "username")).toHaveValue("jane");
    await noNotice(page);
  });

  test("lets the user choose between several matches", async ({ pages, url, page, background }) => {
    pages.set("two.pk.test/", LOGIN);
    await page.goto(url("two.pk.test", "/"));
    await pressShortcut(background);
    await expect.poll(() => choosers(background)).toBe(1);
    await expect(value(page, "password")).toHaveValue("");
  });

  test("opens the popup while the vault is locked", async ({ pages, url, page, background }) => {
    pages.set("shop.pk.test/", LOGIN);
    await page.goto(url("shop.pk.test", "/"));
    await background.worker.evaluate(() => (globalThis as Scope).harness.lock());
    await pressShortcut(background);
    await expect.poll(() => choosers(background)).toBe(1);
    await expect(value(page, "password")).toHaveValue("");
  });

  test("says that nothing is saved for a site", async ({ pages, url, page, background }) => {
    pages.set("none.pk.test/", LOGIN);
    await page.goto(url("none.pk.test", "/"));
    await pressShortcut(background);
    await noticeSaying(page, "You have no saved item for this site.");
  });

  test("tells what is missing and copies it", async ({ pages, url, page, background }) => {
    pages.set("shop.pk.test/", LOGIN.replace('type="password"', 'type="password" readonly'));
    await page.goto(url("shop.pk.test", "/"));
    await pressShortcut(background);
    const notice = await noticeSaying(page, "the field is read-only");
    await expect(value(page, "username")).toHaveValue("jane");
    await press(page, notice, "Copy password");
    await expect
      .poll(() => background.worker.evaluate(() => (globalThis as Scope).harness.copied))
      .toEqual(["canary-password"]);
  });

  test("keeps a guarded part back without offering to copy it", async ({
    pages,
    url,
    page,
    background,
  }) => {
    pages.set("guarded.pk.test/", LOGIN);
    await page.goto(url("guarded.pk.test", "/"));
    await pressShortcut(background);
    const notice = await noticeSaying(page, "you did not confirm it");
    expect(await notice.getByRole("button", { name: "Copy password" }).count()).toBe(0);
    await expect(value(page, "password")).toHaveValue("");
    await expect(value(page, "username")).toHaveValue("jane");
  });

  test("fills custom fields by name and copies the code if the user wants that", async ({
    pages,
    url,
    page,
    background,
  }) => {
    const customer = `<label>Customer number <input name="nr"></label></form>`;
    pages.set("steps.pk.test/", LOGIN.replace("</form>", customer));
    await background.worker.evaluate(() => {
      (globalThis as Scope).harness.copyTotpAfterFill = true;
    });
    await page.goto(url("steps.pk.test", "/"));
    await pressShortcut(background);
    await expect(value(page, "password")).toHaveValue("canary-password");
    await expect(value(page, "nr")).toHaveValue("4711");
    await noticeSaying(page, "One-time code copied");
    expect(await background.worker.evaluate(() => (globalThis as Scope).harness.copied)).toEqual([
      "123456",
    ]);
  });

  test("context menu makes a password that the site accepts and remembers it first", async ({
    pages,
    url,
    page,
    background,
  }) => {
    pages.set("new.pk.test/", SIGN_UP);
    await page.goto(url("new.pk.test", "/"));
    await value(page, "password").click();
    await background.focusedOn(new URL(page.url()).origin);
    await contextMenu(background, "generate");
    await expect(value(page, "password")).toHaveValue(/^(?=.*\d)[a-z0-9]{12}$/);
    const password = await value(page, "password").inputValue();
    await expect(value(page, "repeat")).toHaveValue(password);
    const generated = await background.worker.evaluate(() =>
      (globalThis as Scope).harness.generated(),
    );
    expect(generated).toMatchObject([{ password, site: new URL(page.url()).origin }]);
  });

  test("context menu corrects a field for good, but not for hidden fields", async ({
    pages,
    url,
    page,
    background,
  }) => {
    const odd = `<!doctype html><title>Sign in</title><form>
      <label>Membership thing <input name="odd-one"></label>
      <input name="odd-two" style="opacity:0" autocomplete="username">
      <label>Password <input name="password" type="password" autocomplete="current-password"></label>
      </form>`;
    pages.set("shop.pk.test/", odd);
    await page.goto(url("shop.pk.test", "/"));
    await value(page, "password").click();
    await background.focusedOn(new URL(page.url()).origin);
    await value(page, "odd-one").click();
    await contextMenu(background, "field:username");
    await noticeSaying(page, "This field is treated that way");
    await page.reload();
    await value(page, "password").click();
    await pressShortcut(background);
    await expect(value(page, "password")).toHaveValue("canary-password");
    await expect(value(page, "odd-one")).toHaveValue("jane");
    await expect(value(page, "odd-two")).toHaveValue("");
  });

  test("still works where suggestions are turned off", async ({ pages, url, page, background }) => {
    await offerMenus(background);
    pages.set("shop.pk.test/", LOGIN);
    await page.goto(url("shop.pk.test", "/"));
    await value(page, "username").click();
    await menuOpened(page);
    await contextMenu(background, "toggle-site");
    await menuClosed(page);
    await page.reload();
    await value(page, "username").click();
    await page.waitForTimeout(800);
    await menuClosed(page);
    await pressShortcut(background);
    await expect(value(page, "password")).toHaveValue("canary-password");
  });
});
