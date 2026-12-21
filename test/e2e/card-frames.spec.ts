import type { Page } from "@playwright/test";
import { expect, type Scope, test } from "./support/test.ts";

const field = (label: string, autocomplete: string) =>
  `<!doctype html><html lang="en"><title>${label}</title><body style="margin:0">
    <label>${label} <input name="value" autocomplete="${autocomplete}"></label>`;
const FRAME = `style="border:0;width:300px;height:50px;display:block"`;

test.describe("card-frames", () => {
  test.beforeEach(({ pages, url }) => {
    pages.set("pay.pk.test/number", field("Card number", "cc-number"));
    pages.set("pay.pk.test/expiry", field("Expiry date (MM/YY)", "cc-exp"));
    pages.set("pay.pk.test/code", field("Security code", "cc-csc"));
    pages.set("evil.pk.test/code", field("Security code", "cc-csc"));
    const frame = (host: string, name: string) =>
      `<iframe title="${host} ${name}" src="${url(`${host}.pk.test`, `/${name}`)}" ${FRAME}></iframe>`;
    pages.set(
      "store.pk.test/",
      `<!doctype html><html lang="en"><title>Pay</title><h1>Pay</h1>
        ${frame("evil", "code")}${frame("pay", "number")}${frame("pay", "expiry")}${frame("pay", "code")}`,
    );
  });
  const values = async (page: Page) =>
    Object.fromEntries(
      await Promise.all(
        page
          .frames()
          // The extension has frames of its own, and one that still loads has no address.
          .filter((it) => it !== page.mainFrame() && it.url().includes("pk.test"))
          .map(async (frame) => [
            `${new URL(frame.url()).hostname.split(".")[0]}${new URL(frame.url()).pathname}`,
            await frame.locator("input").inputValue(),
          ]),
      ),
    );
  const input = (page: Page) => page.frameLocator('[title="pay number"]').locator("input");

  test("fills the frames of one provider after one choice and one question", async ({
    url,
    page,
    background,
  }) => {
    await page.goto(url("store.pk.test", "/"));
    await input(page).click();
    await background.focusedOn(new URL(url("pay.pk.test", "/")).origin);
    expect(await background.fill("card")).toEqual({
      status: "done",
      filled: ["cardNumber", "cardExpCombined", "cardCvv"],
      ...{ skipped: [], failed: [] },
    });
    expect(await values(page)).toEqual({
      ...{ "evil/code": "", "pay/number": "4111111111111111" },
      ...{ "pay/expiry": "12/30", "pay/code": "123" },
    });
    expect(await background.worker.evaluate(() => (globalThis as Scope).harness.questions)).toEqual(
      [
        {
          origin: new URL(url("pay.pk.test", "/")).origin,
          topOrigin: new URL(url("store.pk.test", "/")).origin,
        },
      ],
    );
  });

  test("fills no frame when the user says no", async ({ url, page, background }) => {
    await background.worker.evaluate(() => {
      (globalThis as Scope).harness.answer = false;
    });
    await page.goto(url("store.pk.test", "/"));
    await input(page).click();
    await background.focusedOn(new URL(url("pay.pk.test", "/")).origin);
    expect(await background.fill("card")).toEqual({ status: "cancelled", code: "NotConfirmed" });
    expect(new Set(Object.values(await values(page)))).toEqual(new Set([""]));
    expect(await background.worker.evaluate(() => (globalThis as Scope).harness.asked)).toBe(0);
  });

  test("keeps a part whose frame the user cannot see", async ({ url, page, background }) => {
    await page.goto(url("store.pk.test", "/"));
    await page.evaluate(() => {
      const frame = document.querySelector<HTMLElement>('[title="pay code"]');
      if (frame) frame.style.opacity = "0.01";
    });
    await input(page).click();
    await background.focusedOn(new URL(url("pay.pk.test", "/")).origin);
    expect(await background.fill("card")).toMatchObject({
      filled: ["cardNumber", "cardExpCombined"],
      skipped: [{ kind: "cardCvv", reason: "NotVisible" }],
    });
    expect(await values(page)).toMatchObject({ "pay/code": "", "pay/expiry": "12/30" });
  });
});
