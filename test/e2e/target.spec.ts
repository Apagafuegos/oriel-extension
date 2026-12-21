import type { Frame } from "@playwright/test";
import { expect, type Scope, test } from "./support/test.ts";

const LOGIN = `<form><label>Username <input name="user"></label>
  <label>Password <input name="pass" type="password"></label><button>Log in</button></form>`;
const FILLED = { user: "jane", pass: "canary-password" };
const EMPTY = { user: "", pass: "" };

const valuesOf = (frame: Frame) =>
  frame.evaluate(() =>
    Object.fromEntries([...document.querySelectorAll("input")].map((it) => [it.name, it.value])),
  );
const frame = (src: string, more = "") =>
  `<h1>Blog</h1><iframe src="${src}" width="500" height="200" ${more}></iframe>`;

test.describe("target", () => {
  test("fills a login in the top document", async ({ pages, url, page, background }) => {
    pages.set("shop.pk.test/login", LOGIN);
    await page.goto(url("shop.pk.test", "/login"));
    await page.getByLabel("Username").click();
    await background.focusedOn(new URL(page.url()).origin);
    expect(await background.fill("login")).toEqual({
      ...{ status: "done", filled: ["username", "currentPassword"], skipped: [], failed: [] },
    });
    expect(await valuesOf(page.mainFrame())).toEqual(FILLED);
  });

  test("fills a login inside closed shadow roots", async ({ pages, url, page, background }) => {
    pages.set(
      "shop.pk.test/login",
      `<x-login></x-login><script>
        const host = document.querySelector("x-login");
        const root = host.attachShadow({ mode: "closed" });
        root.innerHTML = ${JSON.stringify(LOGIN)};
        window.read = () => [...root.querySelectorAll("input")].map((it) => it.value);
        window.start = () => root.querySelector("input").focus();
      </script>`,
    );
    await page.goto(url("shop.pk.test", "/login"));
    await page.evaluate("start()");
    await background.focusedOn(new URL(page.url()).origin);
    expect(await background.fill("login")).toMatchObject({
      filled: ["username", "currentPassword"],
    });
    expect(await page.evaluate("read()")).toEqual(Object.values(FILLED));
  });

  test("refuses a page of another site without asking it", async ({
    pages,
    url,
    page,
    background,
  }) => {
    pages.set("evil.pk.test/", LOGIN);
    await page.goto(url("evil.pk.test", "/"));
    await page.getByLabel("Username").click();
    await background.focusedOn(new URL(page.url()).origin);
    expect(await background.fill("login")).toEqual({
      ...{ status: "cancelled", code: "OriginMismatch" },
    });
    expect(await valuesOf(page.mainFrame())).toEqual(EMPTY);
  });

  for (const answer of [true, false]) {
    test(`asks about a frame of another site, answer ${answer}`, async ({
      pages,
      url,
      page,
      background,
    }) => {
      const src = url("shop.pk.test", "/login");
      pages.set("shop.pk.test/login", LOGIN);
      pages.set("blog.pk.test/", frame(src));
      await background.worker.evaluate((it) => {
        (globalThis as Scope).harness.answer = it;
      }, answer);
      await page.goto(url("blog.pk.test", "/"));
      await page.frameLocator("iframe").getByLabel("Username").click();
      await background.focusedOn(new URL(src).origin);
      expect(await background.fill("login")).toMatchObject(
        answer
          ? { status: "done", filled: ["username", "currentPassword"] }
          : { status: "cancelled", code: "NotConfirmed" },
      );
      expect(await valuesOf(page.frames()[1] as Frame)).toEqual(answer ? FILLED : EMPTY);
      expect(
        await background.worker.evaluate(() => (globalThis as Scope).harness.questions),
      ).toEqual([{ origin: new URL(src).origin, topOrigin: new URL(page.url()).origin }]);
    });
  }

  for (const [name, more] of [
    ["is transparent", 'style="opacity:0.01"'],
    ["lies under a decoy", ""],
  ] as const) {
    test(`fills nothing into a frame that ${name}`, async ({ pages, url, page, background }) => {
      const src = url("shop.pk.test", "/login");
      const decoy = `<div style="position:fixed;inset:0;background:#fff">Win a prize</div>`;
      pages.set("shop.pk.test/login", LOGIN);
      pages.set("blog.pk.test/", frame(src, more) + (more === "" ? decoy : ""));
      await page.goto(url("blog.pk.test", "/"));
      await page.frameLocator("iframe").getByLabel("Username").focus();
      await background.focusedOn(new URL(src).origin);
      const skipped = ["username", "currentPassword"].map((kind) => ({
        ...{ kind, reason: "NotVisible" },
      }));
      expect(await background.fill("login")).toMatchObject({ filled: [], skipped });
      expect(await valuesOf(page.frames()[1] as Frame)).toEqual(EMPTY);
      expect(await background.worker.evaluate(() => (globalThis as Scope).harness.asked)).toBe(0);
    });
  }

  test("refuses a sandboxed frame, even of the matching site", async ({
    pages,
    url,
    page,
    background,
  }) => {
    pages.set("shop.pk.test/login", LOGIN);
    pages.set("shop.pk.test/", frame("/login", 'sandbox="allow-scripts"'));
    await page.goto(url("shop.pk.test", "/"));
    await page.frameLocator("iframe").getByLabel("Username").click();
    await expect
      .poll(() => background.worker.evaluate(() => (globalThis as Scope).harness.focused()))
      .toEqual({ count: 1, origin: null });
    expect(await background.fill("login")).toEqual({ status: "cancelled", code: "OpaqueOrigin" });
  });
});
