import { expect, test } from "./support/installed.ts";
import type { Scope } from "./support/test.ts";

const LOGIN = `<!doctype html><title>Sign in</title><form>
  <input name="username" autocomplete="username">
  <input name="password" type="password" autocomplete="current-password"></form>`;
const FRAME = `<!doctype html><title>Frame</title><iframe src="/login"></iframe>`;
const PAGES = [
  ...(["shop.pk.test/", "shop.pk.test/login", "two.pk.test/"] as const).map(
    (address) => [address, LOGIN] as const,
  ),
  ["shop.pk.test/frame", FRAME] as const,
];

const SCRIPTS = ["content", "webauthn-bridge", "webauthn-main"];

test.beforeEach(({ pages }) => {
  for (const [address, html] of PAGES) pages.set(address, html);
});

for (const target of ["chrome", "firefox"] as const) {
  test.describe(`permission-modes in ${target}`, () => {
    test.use({ target });

    test("no page has a script before the user agrees", async ({ extension, url }) => {
      const tab = await extension.open(url("shop.pk.test", "/"));
      expect(await extension.call("access")).toEqual({ full: false, server: false });
      expect(await extension.call("registered")).toEqual([]);
      expect(await extension.call("hasScript", tab)).toBe(false);
    });

    test("scripts come and go with the access, also in open pages", async ({
      extension: { call, open, press },
      url,
    }) => {
      const address = url("shop.pk.test", "/");
      const before = await open(address);
      await press("server");
      await expect.poll(() => call("access")).toEqual({ full: false, server: true });
      expect(await call("registered")).toEqual([]);

      await press("full");
      await expect.poll(() => call("registered")).toEqual(SCRIPTS);
      await expect.poll(() => call("hasScript", before)).toBe(true);
      const after = await open(address);
      await expect.poll(() => call("hasScript", after)).toBe(true);

      await press("drop");
      await expect.poll(() => call("registered")).toEqual([]);
      for (const tab of [before, after]) {
        await expect.poll(() => call("hasScript", tab)).toBe(false);
      }
      // Sync goes on in the minimal mode.
      expect(await call("access")).toEqual({ full: false, server: true });
      expect(await call("hasScript", await open(address))).toBe(false);

      await press("full");
      await expect.poll(() => call("hasScript", before)).toBe(true);
    });
  });
}

test.describe("permission-modes in chrome", () => {
  test("the toolbar button gives access to one tab, and the shortcut fills it", async ({
    extension: { browser, id, call, open },
    url,
  }) => {
    const other = await open(url("two.pk.test", "/"));
    const worker = await (
      await browser.waitForTarget((it) => it.type() === "service_worker")
    ).worker();
    if (worker === null) throw new Error("The background is not running");
    const shortcut = () =>
      worker.evaluate(() => {
        const { chrome } = globalThis as unknown as {
          chrome: { commands: { onCommand: { dispatch(command: string): void } } };
        };
        chrome.commands.onCommand.dispatch("fill");
      });
    const devtools = await browser.target().createCDPSession();
    const page = await browser.newPage();
    const password = (path: string) =>
      page
        .frames()
        .find((frame) => frame.url().endsWith(path))
        ?.$eval("[name=password]", (it) => (it as HTMLInputElement).value);
    const press = async () => {
      const { targetInfos } = await devtools.send("Target.getTargets", { filter: [{}] });
      const tab = targetInfos.find((it) => it.type === "tab" && it.url === page.url());
      if (tab === undefined) throw new Error("No such tab");
      await devtools.send("Extensions.triggerAction", { id, targetId: tab.targetId });
    };

    await page.goto(url("shop.pk.test", "/"));
    await page.bringToFront();
    await press();
    await shortcut();
    await expect.poll(() => password("/")).toBe("canary-password");
    expect(await call("registered")).toEqual([]);
    expect(await call("hasScript", other)).toBe(false);
    // Nothing was asked for, so the page of another site has no script either.
    await page.goto(url("two.pk.test", "/"));
    const outcome = await worker.evaluate(() => (globalThis as Scope).harness.revealed.length);
    expect(outcome).toBe(1);
  });
});
