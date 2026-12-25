import type { Page } from "@playwright/test";
import { noNotice, noticeSaying, press } from "./support/notice.ts";
import { type Background, expect, type Scope, test } from "./support/test.ts";

const FORM = `<!doctype html><title>Sign in</title>
  <form action="/account">
    <label>Username <input name="username" autocomplete="username"></label>
    <label>Password <input name="password" type="password" autocomplete="current-password"></label>
    <button>Sign in</button>
  </form>`;
const WELCOME = "<!doctype html><title>Account</title><h1>Welcome</h1><a href='/next'>Next</a>";

test.describe("notice", () => {
  test.beforeEach(({ pages }) => {
    pages.set("new.pk.test/", FORM);
    pages.set("new.pk.test/account", WELCOME);
    pages.set("new.pk.test/next", "<!doctype html><title>Next</title><h1>Next</h1>");
  });
  const signIn = async (page: Page, address: string, background: Background, name = "new-user") => {
    await page.goto(address);
    await page.getByLabel("Username").click();
    // A test can be faster than the extension comes into the page, and a user cannot.
    await background.focusedOn(new URL(address).origin);
    await page.getByLabel("Username").fill(name);
    await page.getByLabel("Password").fill("typed-secret");
    await page.keyboard.press("Enter");
  };

  test("saves what the user changed", async ({ url, page, background }) => {
    await signIn(page, url("new.pk.test", "/"), background);
    const notice = await noticeSaying(page, "Save this login?");
    await press(page, notice, "Edit");
    await notice.getByLabel("Name", { exact: true }).fill("My account");
    await notice.getByLabel("Username").fill("someone");
    await notice.getByLabel("Website").fill("javascript:alert(1)");
    await notice.getByLabel("Folder").selectOption({ label: "Work" });
    await press(page, notice, "Save");
    await noticeSaying(page, "My account");
    expect(await background.worker.evaluate(() => (globalThis as Scope).harness.saved)).toEqual([
      {
        ...{ name: "My account", username: "someone", password: "typed-secret", folderId: "work" },
        // Only web addresses are taken over.
        uri: new URL(page.url()).origin,
      },
    ]);
  });

  test("never asks again for a site", async ({ url, page, background }) => {
    await signIn(page, url("new.pk.test", "/"), background);
    await press(page, await noticeSaying(page, "Save this login?"), "Never for this site");
    await noNotice(page);
    await signIn(page, url("new.pk.test", "/"), background);
    await page.waitForTimeout(3_600);
    await noNotice(page);
    const { local, session } = await background.worker.evaluate(() =>
      (globalThis as Scope).harness.stored(),
    );
    // Which sites somebody uses is nobody's business.
    expect(local).not.toContain("new.pk.test");
    expect(session).not.toContain("typed-secret");
  });

  test("unlocks before it saves", async ({ url, page, background }) => {
    await background.worker.evaluate(() => {
      (globalThis as Scope).harness.isLocked = true;
    });
    await signIn(page, url("new.pk.test", "/"), background);
    await press(page, await noticeSaying(page, "is locked"), "Unlock and save");
    await noticeSaying(page, "Saved");
    expect(
      await background.worker.evaluate(() => (globalThis as Scope).harness.saved),
    ).toMatchObject([{ username: "new-user", password: "typed-secret" }]);
  });

  test("shows an update instead of saving twice when unlocking reveals the login", async ({
    pages,
    url,
    page,
    background,
  }) => {
    pages.set("shop.pk.test/", FORM);
    pages.set("shop.pk.test/account", WELCOME);
    await background.worker.evaluate(() => {
      (globalThis as Scope).harness.isLocked = true;
    });
    await signIn(page, url("shop.pk.test", "/"), background, "jane");
    await press(page, await noticeSaying(page, "is locked"), "Unlock and save");
    await press(page, await noticeSaying(page, "Update the password of Shop?"), "Update");
    await noticeSaying(page, "Updated");
    const { saved, updated } = await background.worker.evaluate(() => {
      const { harness } = globalThis as Scope;
      return { saved: harness.saved, updated: harness.updated };
    });
    expect(saved).toEqual([]);
    expect(updated).toMatchObject([{ itemId: "login", password: "typed-secret" }]);
  });

  test("follows the user to the next page and goes away when dismissed", async ({
    url,
    page,
    background,
  }) => {
    await signIn(page, url("new.pk.test", "/"), background);
    await noticeSaying(page, "Save this login?");
    await page.getByRole("link", { name: "Next" }).click();
    await page.waitForURL(/next/);
    const notice = await noticeSaying(page, "Save this login?");
    await press(page, notice, "Close");
    await noNotice(page);
    const { session } = await background.worker.evaluate(() =>
      (globalThis as Scope).harness.stored(),
    );
    expect(session).not.toContain("typed-secret");
  });

  test("saves nothing when a page lies on top of it", async ({ url, page, background }) => {
    await signIn(page, url("new.pk.test", "/"), background);
    const notice = await noticeSaying(page, "Save this login?");
    const box = await notice.getByRole("button", { name: "Save" }).boundingBox();
    if (box === null) throw new Error("No button");
    await page.evaluate(() => {
      const lid = document.createElement("div");
      lid.style.cssText =
        "position:fixed;inset:0;z-index:2147483647;background:#fff;pointer-events:none";
      lid.popover = "manual";
      document.body.append(lid);
      lid.showPopover();
    });
    await page.waitForTimeout(500);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(500);
    expect(await background.worker.evaluate(() => (globalThis as Scope).harness.saved)).toEqual([]);
  });

  test("stays empty in a page that loads its document", async ({
    pages,
    url,
    page,
    background,
  }) => {
    const address = await background.worker.evaluate(() =>
      (
        globalThis as unknown as { chrome: { runtime: { getURL(path: string): string } } }
      ).chrome.runtime.getURL("notice.html"),
    );
    pages.set(
      "new.pk.test/frame",
      `<!doctype html><title>Frame</title><iframe src="${address}"
        onload="this.contentWindow.postMessage('0'.repeat(64), '*', [new MessageChannel().port1])"></iframe>`,
    );
    await page.goto(url("new.pk.test", "/frame"));
    await page.waitForTimeout(1_000);
    const [, frame] = page.frames();
    const content = await frame?.evaluate(() => document.getElementById("app")?.childNodes.length);
    expect(content).toBe(0);
  });
});
