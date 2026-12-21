import type { Page } from "@playwright/test";
import { firstOption, menuOpened, offerMenus } from "./support/menu.ts";
import { noticeSaying } from "./support/notice.ts";
import { type Background, expect, type Scope, test } from "./support/test.ts";

const NAME = `<label>Username <input name="username" autocomplete="username"></label>`;
const PASSWORD = `<label>Password <input name="password" type="password"
  autocomplete="current-password"></label>`;
const CODE = `<label>One-time code <input name="code" autocomplete="one-time-code"></label>`;
const step = (field: string, next: string) => `<!doctype html><title>Sign in</title>
  <form action="${next}">${field}<button>Next</button></form>`;

/** All steps in one document. Each one takes the place of the one before it. */
const SINGLE_PAGE = `<!doctype html><title>Sign in</title>
  <form id="form">${NAME}<button>Next</button></form>
  <script>
    const steps = [${JSON.stringify(PASSWORD)}, ${JSON.stringify(CODE)}];
    window.sent = [];
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      sent.push(new FormData(form).values().next().value);
      const next = steps.shift();
      setTimeout(() => {
        form.innerHTML = next === undefined ? "Welcome" : next + "<button>Next</button>";
      }, 200);
    });
  </script>`;

const field = (page: Page, name: string) => page.locator(`[name="${name}"]`);
const revealed = ({ worker }: Background) =>
  worker.evaluate(() => (globalThis as Scope).harness.revealed.length);

async function beginAt(page: Page, background: Background, address: string): Promise<void> {
  await page.goto(address);
  await field(page, "username").click();
  await background.focusedOn(new URL(address).origin);
  expect(await background.fill("steps")).toMatchObject({ filled: ["username"] });
}

test.describe("continuation", () => {
  test("fills every step of a single page after one choice in the menu", async ({
    pages,
    url,
    page,
    background,
  }) => {
    await offerMenus(background);
    pages.set("steps.pk.test/", SINGLE_PAGE);
    await page.goto(url("steps.pk.test", "/"));
    await field(page, "username").click();
    const option = firstOption(await menuOpened(page));
    await page.mouse.move(option.x, option.y, { steps: 4 });
    await page.waitForTimeout(500);
    await page.mouse.click(option.x, option.y);
    await expect(field(page, "username")).toHaveValue("jane");
    await page.getByRole("button", { name: "Next" }).click();
    await expect(field(page, "password")).toHaveValue("canary-password");
    await noticeSaying(page, /Sign-in continued\s*Steps · jane/);
    await page.getByRole("button", { name: "Next" }).click();
    await expect(field(page, "code")).toHaveValue("123456");
    await page.getByRole("button", { name: "Next" }).click();
    expect(await page.evaluate("sent")).toEqual(["jane", "canary-password", "123456"]);
  });

  test("goes on after a redirect to another host of the same login", async ({
    pages,
    url,
    page,
    background,
  }) => {
    pages.set("steps.pk.test/", step(NAME, url("id.pk.test", "/password")));
    pages.set("id.pk.test/password", step(PASSWORD, "/code"));
    pages.set("id.pk.test/code", step(CODE, "/done"));
    await beginAt(page, background, url("steps.pk.test", "/"));
    await page.getByRole("button", { name: "Next" }).click();
    await expect(field(page, "password")).toHaveValue("canary-password");
    await page.getByRole("button", { name: "Next" }).click();
    await expect(field(page, "code")).toHaveValue("123456");
  });

  test("ends on a host that the login was not saved for, also after coming back", async ({
    pages,
    url,
    page,
    background,
  }) => {
    pages.set("steps.pk.test/", step(NAME, url("evil.pk.test", "/password")));
    for (const host of ["steps", "evil"]) {
      pages.set(`${host}.pk.test/password`, step(PASSWORD, "/done"));
    }
    await beginAt(page, background, url("steps.pk.test", "/"));
    await page.getByRole("button", { name: "Next" }).click();
    await page.waitForURL(/evil/);
    await page.waitForTimeout(1_000);
    await expect(field(page, "password")).toHaveValue("");
    await page.goto(url("steps.pk.test", "/password"));
    await page.waitForTimeout(1_000);
    await expect(field(page, "password")).toHaveValue("");
    expect(await revealed(background)).toBe(1);
  });

  test("fills each step once", async ({ pages, url, page, background }) => {
    pages.set("steps.pk.test/", step(NAME, "/password"));
    pages.set("steps.pk.test/password", step(PASSWORD, "/done"));
    await beginAt(page, background, url("steps.pk.test", "/"));
    await page.getByRole("button", { name: "Next" }).click();
    await expect(field(page, "password")).toHaveValue("canary-password");
    await page.reload();
    await page.waitForTimeout(1_000);
    await expect(field(page, "password")).toHaveValue("");
  });

  test("does not reach another tab", async ({ pages, url, page, context, background }) => {
    pages.set("steps.pk.test/", step(NAME, "/password"));
    pages.set("steps.pk.test/password", step(PASSWORD, "/done"));
    await beginAt(page, background, url("steps.pk.test", "/"));
    const other = await context.newPage();
    await other.goto(url("steps.pk.test", "/password"));
    await other.waitForTimeout(1_000);
    await expect(field(other, "password")).toHaveValue("");
  });

  for (const [name, change] of [
    ["the vault is locked", "lock"],
    ["the setting is off", "setting"],
  ] as const) {
    test(`does nothing when ${name}`, async ({ pages, url, page, background }) => {
      pages.set("steps.pk.test/", SINGLE_PAGE);
      if (change === "setting") {
        await background.worker.evaluate(() => {
          (globalThis as Scope).harness.continueSignIn = false;
        });
      }
      await beginAt(page, background, url("steps.pk.test", "/"));
      if (change === "lock") {
        await background.worker.evaluate(() => (globalThis as Scope).harness.lock());
      }
      await page.getByRole("button", { name: "Next" }).click();
      await field(page, "password").waitFor();
      await page.waitForTimeout(1_000);
      await expect(field(page, "password")).toHaveValue("");
    });
  }

  test("waits for a field that the user cannot see yet", async ({
    pages,
    url,
    page,
    background,
  }) => {
    const covered = `${PASSWORD}<div id="lid" style="position:fixed;inset:0;background:#fff">Wait</div>`;
    pages.set("steps.pk.test/", step(NAME, "/password"));
    pages.set("steps.pk.test/password", step(covered, "/done"));
    await beginAt(page, background, url("steps.pk.test", "/"));
    await page.getByRole("button", { name: "Next" }).click();
    await page.waitForURL(/password/);
    await page.waitForTimeout(800);
    expect(await revealed(background)).toBe(1);
    await page.evaluate(() => document.getElementById("lid")?.remove());
    await expect(field(page, "password")).toHaveValue("canary-password");
  });
});
