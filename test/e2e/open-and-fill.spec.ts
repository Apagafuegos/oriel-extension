import { sealSession } from "../mock-host/unlock.ts";
import { pair, test } from "./support/desktop.ts";
import { noticeSaying } from "./support/notice.ts";
import { expect, PASSWORD, SESSION, USER } from "./support/product.ts";

// The user chooses a login in the launcher of the desktop app, which asks the shipped extension to
// open and fill it.

const FORM = `<!doctype html><title>Sign in</title>
  <form onsubmit="event.preventDefault(); document.title = 'Submitted'">
  <p><label>Username <input name="user" autocomplete="username"></label></p>
  <p><label>Password <input name="pass" type="password" autocomplete="current-password"></label></p>
  <button>Log in</button></form>`;
const redirectTo = (address: string) =>
  `<!doctype html><title>One moment</title><script>location.replace("${address}")</script>`;
const request = (item_id: string, uri: string) => ({
  "fill/open": {
    ...{ request_id: crypto.randomUUID(), item_id, uri },
    expires_at: Math.floor(Date.now() / 1000) + 60,
  },
});

test.describe("open-and-fill", () => {
  test("opens the site, fills once and does not submit", async ({
    context,
    product,
    desktop,
    options,
    pages,
    url,
  }) => {
    const connection = await pair(desktop, options);
    await product.allowSites();
    await product.send("session/unlock", { password: PASSWORD });
    const itemId = await product.saveLogin("Shop", "https://shop.pk.test");
    pages.set("shop.pk.test/login", FORM);
    const opened = context.waitForEvent("page");
    connection.send(request(itemId, url("shop.pk.test", "/login")));
    const page = await opened;
    await expect(page.getByLabel("Username")).toHaveValue("jane");
    await expect(page.getByLabel("Password")).toHaveValue("canary-password");
    await expect(page).toHaveTitle("Sign in");
    await page.reload();
    await page.waitForTimeout(1_500);
    await expect(page.getByLabel("Password")).toHaveValue("");
  });

  test("fills nothing after a redirect to another site, and says why", async ({
    context,
    product,
    desktop,
    options,
    pages,
    url,
  }) => {
    const connection = await pair(desktop, options);
    await product.allowSites();
    await product.send("session/unlock", { password: PASSWORD });
    const itemId = await product.saveLogin("Shop", "", {
      uris: [{ uri: url("shop.pk.test", "/"), match_rule: "host" }],
    });
    pages.set("shop.pk.test/login", redirectTo(url("evil.pk.test", "/login")));
    pages.set("evil.pk.test/login", FORM);
    const opened = context.waitForEvent("page");
    connection.send(request(itemId, url("shop.pk.test", "/login")));
    const page = await opened;
    await page.waitForURL(url("evil.pk.test", "/login"));
    await noticeSaying(page, "This item was saved for a different site.");
    await expect(page.getByLabel("Password")).toHaveValue("");
    // The way back does not bring the login back either.
    pages.set("shop.pk.test/login", FORM);
    await page.goto(url("shop.pk.test", "/login"));
    await page.waitForTimeout(1_500);
    await expect(page.getByLabel("Password")).toHaveValue("");
  });

  test("lets the user unlock first", async ({ context, product, desktop, options, pages, url }) => {
    const connection = await pair(desktop, options);
    await product.allowSites();
    await product.send("session/unlock", { password: PASSWORD });
    const itemId = await product.saveLogin("Shop", "https://shop.pk.test");
    await product.send("session/lock", {});
    pages.set("shop.pk.test/login", FORM);
    connection.send(request(itemId, url("shop.pk.test", "/login")));
    const popupIn = () =>
      context.pages().find((it) => it !== product.page && it.url().includes("popup.html"));
    await expect.poll(() => popupIn() !== undefined).toBe(true);
    await popupIn()?.getByRole("button", { name: "Unlock with the desktop app" }).click();
    const { request_id, response_key } = await connection.next("unlock/request");
    const sealed_session_blob = sealSession(response_key, USER, SESSION);
    connection.send({ "unlock/response": { request_id, account_id: USER, sealed_session_blob } });
    const page = context.pages().find((it) => it.url().includes("shop.pk.test"));
    if (page === undefined) throw new Error("The site was not opened");
    await expect(page.getByLabel("Password")).toHaveValue("canary-password");
  });
});
