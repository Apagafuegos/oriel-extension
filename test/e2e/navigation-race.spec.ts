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
      test.setTimeout(90_000);
      pages.set("shop.pk.test/", `<iframe src="/login" width="600" height="300"></iframe>`);
      const [login = "", evil = ""] = ["shop", "evil"].map((host) => url(`${host}.pk.test`, "/"));
      /** One race. The navigation starts `lead` milliseconds before the fill, or after it. */
      const race = async (lead: number): Promise<string> => {
        await page.goto(login);
        await page.frameLocator("iframe").getByLabel("Username").focus();
        await background.focusedOn(new URL(login).origin);
        const filled = page.waitForTimeout(Math.max(0, lead)).then(() => background.fill("login"));
        await page.waitForTimeout(Math.max(0, -lead));
        await page.evaluate((src) => {
          (document.querySelector("iframe") as HTMLIFrameElement).src = src;
        }, evil);
        await background.focusedOn(new URL(evil).origin);
        const outcome = await filled;
        const frame = page.frames().find((it) => it.url() === evil);
        expect(await seenBy(frame as unknown as Page)).toEqual([]);
        return outcome?.status === "cancelled" ? outcome.code : "done";
      };
      // How long a fill and a navigation take depends on the machine, so fixed times would miss the
      // interesting moment on some. This searches for it: a fill that got through asks for an
      // earlier navigation, any other one for a later one, in steps that shrink at every turn.
      const outcomes: string[] = [];
      let lead = -part * 6;
      let step = 16;
      for (
        let round = 0;
        round < 10 || (round < 40 && !outcomes.includes("TargetChanged"));
        round++
      ) {
        const outcome = await race(lead);
        const isTurn = round > 0 && (outcome === "done") !== (outcomes.at(-1) === "done");
        outcomes.push(outcome);
        step = isTurn ? Math.max(2, step / 2) : Math.min(128, step * 1.5);
        lead += outcome === "done" ? step : -step;
      }
      expect(outcomes).toContain("TargetChanged");
    });
  }
});
