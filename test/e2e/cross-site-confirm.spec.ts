import type { BrowserContext, Page } from "@playwright/test";
import { expect, outcomeOf, type Scope, test } from "./support/test.ts";

const LOGIN = `<!doctype html><title>Sign in</title><form>
  <label>Username <input name="username" autocomplete="username"></label>
  <label>Password <input name="password" type="password" autocomplete="current-password"></label>
  </form>`;

test.describe("cross-site-confirm", () => {
  test.beforeEach(async ({ pages, url, page, background }) => {
    pages.set("shop.pk.test/login", LOGIN);
    pages.set(
      "blog.pk.test/",
      `<!doctype html><title>Blog</title><h1>Blog</h1>
        <iframe src="${url("shop.pk.test", "/login")}" width="400" height="200"></iframe>`,
    );
    await background.worker.evaluate(() => {
      (globalThis as Scope).harness.asksInWindow = true;
    });
    await page.goto(url("blog.pk.test", "/"));
    await page.frameLocator("iframe").getByLabel("Username").click();
    await background.focusedOn(new URL(url("shop.pk.test", "/")).origin);
  });
  const ask = async (context: BrowserContext, start: () => Promise<unknown>): Promise<Page> => {
    const opened = context.waitForEvent("page");
    await start();
    const window = await opened;
    await window.getByRole("heading").waitFor();
    return window;
  };
  const start = () => (globalThis as Scope).harness.start("login");
  const password = (page: Page) => page.frameLocator("iframe").getByLabel("Password");

  test("names both sites and fills after a yes", async ({ context, page, background, url }) => {
    const window = await ask(context, () => background.worker.evaluate(start));
    const { host: top } = new URL(url("blog.pk.test", "/"));
    const { host: inner } = new URL(url("shop.pk.test", "/"));
    await expect(window.locator("main")).toContainText(top);
    await expect(window.locator("main")).toContainText(inner);
    // Nothing is decrypted before the answer.
    expect(await background.worker.evaluate(() => (globalThis as Scope).harness.asked)).toBe(0);
    await window.getByRole("button", { name: "Fill anyway" }).click();
    expect(await outcomeOf(background.worker)).toMatchObject({
      ...{ status: "done", filled: ["username", "currentPassword"] },
    });
    await expect(password(page)).toHaveValue("canary-password");
    await expect.poll(() => window.isClosed()).toBe(true);
  });

  for (const [name, refuse] of [
    [
      "the user says no",
      // The window closes under the click. What counts is the outcome.
      (window: Page) =>
        window
          .getByRole("button", { name: "Do not" })
          .click()
          .catch(() => {}),
    ],
    [
      "the user presses Enter at once",
      (window: Page) => window.keyboard.press("Enter").catch(() => {}),
    ],
    ["the window is closed", (window: Page) => window.close()],
  ] as const) {
    test(`fills nothing when ${name}`, async ({ context, page, background }) => {
      const window = await ask(context, () => background.worker.evaluate(start));
      await refuse(window);
      expect(await outcomeOf(background.worker)).toEqual({
        ...{ status: "cancelled", code: "NotConfirmed" },
      });
      await expect(password(page)).toHaveValue("");
      expect(await background.worker.evaluate(() => (globalThis as Scope).harness.asked)).toBe(0);
    });
  }

  test("does not take a yes at once", async ({ context, background }) => {
    const window = await ask(context, () => background.worker.evaluate(start));
    const isDisabled = await window.evaluate(async () => {
      const button = document.querySelector<HTMLButtonElement>("button:not(.primary)");
      const isEarly = performance.now() < 500;
      return !isEarly || button?.disabled === true;
    });
    expect(isDisabled).toBe(true);
    await window.close();
  });

  test("forgets the question when the page is left", async ({ context, page, background, url }) => {
    const window = await ask(context, () => background.worker.evaluate(start));
    await page.goto(url("blog.pk.test", "/"));
    await window.getByRole("button", { name: "Fill anyway" }).click();
    expect(await outcomeOf(background.worker)).toEqual({
      ...{ status: "cancelled", code: "TargetChanged" },
    });
    expect(await background.worker.evaluate(() => (globalThis as Scope).harness.asked)).toBe(0);
  });
});
