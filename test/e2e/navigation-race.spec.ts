import type { Page } from "@playwright/test";
import { type Background, expect, outcomeOf, type Scope, test, until } from "./support/test.ts";

const FORM = `<form><label>Username <input name="user"></label>
  <label>Password <input name="pass" type="password"></label><button>Log in</button></form>`;
/** Keeps everything that ever appears in its fields. */
const COLLECTOR = `${FORM}<script>
  window.seen = [];
  for (const type of ["input", "change", "focusin"])
    addEventListener(type, (event) => event.target.value && seen.push(event.target.value), true);
  document.querySelector("input").focus();
</script>`;

const seenBy = (page: Page) =>
  page.evaluate(() => [
    ...(window as unknown as { seen: string[] }).seen,
    ...[...document.querySelectorAll("input")].map(({ value }) => value).filter(Boolean),
  ]);
const decryptionBegan = ({ worker }: Background) =>
  until(
    () => worker.evaluate(() => (globalThis as Scope).harness.asked),
    (asked) => asked > 0,
  );

test.describe("navigation-race", () => {
  test.beforeEach(({ pages }) => {
    pages.set("shop.pk.test/login", FORM);
    pages.set("evil.pk.test/", COLLECTOR);
  });

  test("a value that is decrypted after the page changed goes nowhere", async ({
    url,
    page,
    background,
  }) => {
    await page.goto(url("shop.pk.test", "/login"));
    await page.getByLabel("Username").click();
    await background.focusedOn(new URL(page.url()).origin);
    await background.worker.evaluate(() => {
      const { harness } = globalThis as Scope;
      harness.holdDecryption();
      harness.start("login");
    });
    await decryptionBegan(background);
    await page.goto(url("evil.pk.test", "/"));
    await background.focusedOn(new URL(page.url()).origin);
    await background.worker.evaluate(() => (globalThis as Scope).harness.releaseDecryption());
    expect(await outcomeOf(background.worker)).toEqual({
      ...{ status: "cancelled", code: "TargetChanged" },
    });
    await page.waitForTimeout(100);
    expect(await seenBy(page)).toEqual([]);
  });

  test("a page that comes back from the cache gets no old values and can be filled again", async ({
    url,
    page,
    background,
  }) => {
    await page.goto(url("shop.pk.test", "/login"));
    await page.evaluate(() => {
      addEventListener("pageshow", ({ persisted }) => {
        document.title = persisted ? "cached" : "new";
      });
    });
    await page.getByLabel("Username").click();
    await background.focusedOn(new URL(page.url()).origin);
    await background.worker.evaluate(() => {
      const { harness } = globalThis as Scope;
      harness.holdDecryption();
      harness.start("login");
    });
    await decryptionBegan(background);
    await page.goto(url("evil.pk.test", "/"));
    await background.focusedOn(new URL(page.url()).origin);
    await page.goBack({ waitUntil: "commit" });
    await expect(page).toHaveTitle("cached");
    await background.worker.evaluate(() => (globalThis as Scope).harness.releaseDecryption());
    expect(await outcomeOf(background.worker)).toMatchObject({ code: "TargetChanged" });
    await page.waitForTimeout(100);
    await expect(page.getByLabel("Password")).toHaveValue("");

    await page.getByLabel("Password").click();
    await background.focusedOn(new URL(page.url()).origin);
    expect(await background.fill("login")).toMatchObject({ status: "done" });
    await expect(page.getByLabel("Password")).toHaveValue("canary-password");
  });

  // Four independent parts, because one after the other they take a while.
  for (const part of [0, 1, 2, 3]) {
    test(`no timing of a navigation leaks a value to the next page of a frame, part ${part}`, async ({
      pages,
      url,
      page,
      background,
    }) => {
      pages.set("shop.pk.test/", `<iframe src="/login" width="600" height="300"></iframe>`);
      const [login = "", evil = ""] = ["shop", "evil"].map((host) => url(`${host}.pk.test`, "/"));
      const outcomes = new Set<string>();
      for (let round = 0; round < 10; round++) {
        await page.goto(login);
        await page.frameLocator("iframe").getByLabel("Username").focus();
        await background.focusedOn(new URL(login).origin);
        const filled = background.fill("login");
        // Round 0 races immediately without sleep overhead so every part hits mid-fill
        // cancellation even on fast/jittery CI runners; remaining rounds sweep ~200 ms.
        const delay = round === 0 ? 0 : part * 6 + round * 24;
        if (delay > 0) await page.waitForTimeout(delay);
        await page.evaluate((src) => {
          (document.querySelector("iframe") as HTMLIFrameElement).src = src;
        }, evil);
        await background.focusedOn(new URL(evil).origin);
        const outcome = await filled;
        outcomes.add(outcome?.status === "cancelled" ? outcome.code : "done");
        const frame = page.frames().find((it) => it.url() === evil);
        expect(await seenBy(frame as unknown as Page)).toEqual([]);
      }
      expect(outcomes).toContain("TargetChanged");
    });
  }
});
