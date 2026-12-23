import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { startServer } from "../../corpus/server.ts";
import {
  FRAMEWORKS,
  type Framework,
  type RouteExpectation,
} from "../../fixtures/framework/contract.ts";
import { frameworkPage } from "../support/frameworks.ts";
import { PASSWORD } from "../support/product.ts";
import { type FirefoxDriver, launchFirefox, type Tab, until } from "./driver.ts";

// Runs the packaged Firefox extension against a real vault, over WebDriver BiDi. The extension is
// the one that `pnpm release:dry-run` produced, so this checks what a user would install.

const FORM = `<!doctype html><title>Sign in</title><form onsubmit="event.preventDefault()">
  <p><label>Username <input name="user" autocomplete="username"></label></p>
  <p><label>Password <input name="pass" type="password" autocomplete="current-password"></label></p>
  <button>Log in</button></form>`;

/** Not two hosts of one site: a login for `shop.pk.test` belongs to all of `pk.test`. */
const HOSTS = ["shop.pk.test", "other.test"];

const CARD = {
  name: "Visa",
  data: {
    payment_card: {
      ...{ cardholder_name: "Jane Doe", number: "4111111111111111" },
      ...{ exp_month: "12", exp_year: "2030", security_code: "123" },
    },
  },
};

/** Remembers shadow roots, because a scenario cannot look into a closed one. */
function rememberRoots(): void {
  const roots: ShadowRoot[] = [];
  Object.assign(window, { roots });
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (this: Element, init: ShadowRootInit) {
    const root = attach.call(this, init);
    roots.push(root);
    return root;
  };
}
/** Init scripts never run on a page that is already served, so this goes before the application. */
const ROOTS = `<script>(${rememberRoots.toString()})()</script>`;
const HAS_INPUT = "[document, ...window.roots].some((it) => it.querySelector('input') !== null)";

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
const valuesOf = (tab: Tab): Promise<string[]> =>
  tab.evaluate("[...document.querySelectorAll('input')].map((it) => it.value)");
const pkElements = (tab: Tab): Promise<string[]> =>
  tab.evaluate(
    `[...document.documentElement.children].map((it) => it.localName)
      .filter((name) => /^oriel-[a-z]{8}$/.test(name))`,
  );

interface Scenario {
  readonly name: string;
  run(driver: FirefoxDriver): Promise<void>;
}

/** Fails a scenario that hangs, so one broken page cannot stop the run. */
const withLimit = <T>(work: Promise<T>, ms: number, what: string): Promise<T> =>
  Promise.race([
    work,
    new Promise<never>((_resolve, reject) => {
      setTimeout(() => reject(new Error(`${what} took longer than ${ms} ms`)), ms).unref();
    }),
  ]);

const main = async (): Promise<number> => {
  const { values } = parseArgs({ options: { grep: { type: "string" } } });
  const grep = values.grep;
  const { version } = JSON.parse(readFileSync(resolve("package.json"), "utf8")) as {
    readonly version: string;
  };
  const xpi = resolve(`.output/release/oriel-extension-${version}-firefox.xpi`);
  if (!existsSync(xpi)) throw new Error("Run pnpm release:dry-run first");

  const load = async (framework: Framework): Promise<readonly RouteExpectation[]> =>
    (await import(`../../fixtures/framework/${framework}/expect.ts`)).default;
  const routes = Object.fromEntries(
    await Promise.all(FRAMEWORKS.map(async (it) => [it, await load(it)] as const)),
  ) as Readonly<Record<Framework, readonly RouteExpectation[]>>;
  const pages = new Map<Framework, (lang: string) => string>();
  for (const framework of FRAMEWORKS) pages.set(framework, await frameworkPage(framework));

  const server = await startServer(({ hostname, pathname }) => {
    if (pathname === "/login" && HOSTS.includes(hostname)) {
      return FORM;
    }
    if (hostname !== "shop.pk.test") return undefined;
    const [framework, route] = pathname.split("/").filter(Boolean);
    if (!FRAMEWORKS.includes(framework as Framework)) return undefined;
    const expectation = routes[framework as Framework].find((it) => it.route === route);
    const page = pages.get(framework as Framework);
    if (expectation === undefined || page === undefined) return undefined;
    return page(expectation.lang).replace("<head>", `<head>${ROOTS}`);
  });

  let loginId = "";
  let cardId = "";
  const scenarios: Scenario[] = [
    {
      name: "a locked vault gives nothing",
      async run(driver) {
        const state = await driver.send("session/state", {});
        assert.equal(state.status, "locked");
        assert.equal(state.mode, "minimal");
        await assert.rejects(
          driver.send("items/search", { query: "", offset: 0, limit: 10 }),
          /VaultLocked/,
        );
        await assert.rejects(
          driver.send("session/unlock", { password: "wrong" }),
          /AuthenticationFailed/,
        );
        assert.equal(
          (await driver.send("session/unlock", { password: PASSWORD })).status,
          "unlocked",
        );
      },
    },
    {
      name: "no page has a menu before the user allows it",
      async run(driver) {
        const login = (name: string, uri: string) => ({
          name,
          data: { login: { username: "jane", password: "canary-password", uris: [{ uri }] } },
        });
        loginId = await driver.saveItem(login("Shop", "https://shop.pk.test"));
        await driver.saveItem(login("Other", "https://other.test"));
        const tab = await driver.open(server.url("shop.pk.test", "/login"));
        await tab.click('input[name="user"]');
        await sleep(1_000);
        assert.equal(await tab.menuText(), null);
        assert.deepEqual(await pkElements(tab), []);
        await driver.allowSites();
        await driver.closeTab(tab);
      },
    },
    {
      name: "the menu hands the choice to the toolbar popup",
      async run(driver) {
        const tab = await driver.open(server.url("shop.pk.test", "/login"));
        await tab.click('input[name="user"]');
        const menu = await until(
          () => tab.menuText(),
          (text) => text?.includes("Shop") === true,
          "the menu with the Shop login",
        );
        assert.ok(menu?.includes("Other") === false);
        await tab.press("ArrowDown");
        await sleep(300);
        await tab.press("Enter");
        const popup = await until(
          () => driver.toolbarPopup(),
          (url) => url?.endsWith("popup.html") === true,
          "the toolbar popup",
        );
        assert.ok(popup?.endsWith("popup.html"));
        assert.deepEqual(await valuesOf(tab), ["", ""]);
        await driver.closeToolbarPopup();
        await driver.closeTab(tab);
      },
    },
    {
      name: "the popup fills the page",
      async run(driver) {
        const tab = await driver.open(server.url("shop.pk.test", "/login"));
        const outcome = await driver.send("fill/request", { tabId: tab.id, itemId: loginId });
        if (outcome.status !== "done") throw new Error(`Expected a fill, got ${outcome.status}`);
        assert.deepEqual([...outcome.filled], ["username", "currentPassword"]);
        assert.deepEqual(await valuesOf(tab), ["jane", "canary-password"]);
        await driver.closeTab(tab);
      },
    },
    {
      name: "a login is not offered on another site",
      async run(driver) {
        const tab = await driver.open(server.url("other.test", "/login"));
        await tab.click('input[name="user"]');
        // This site has a login of its own, so a menu without "Shop" is not just a missing menu.
        const menu = await until(
          () => tab.menuText(),
          (text) => text?.includes("Other") === true,
          "the menu with the other login",
        );
        assert.ok(menu?.includes("Shop") === false);
        assert.deepEqual(await valuesOf(tab), ["", ""]);
        await driver.closeTab(tab);
      },
    },
    ...FRAMEWORKS.flatMap((framework) =>
      routes[framework].map((expectation) => ({
        name: `${expectation.id} sends what the extension filled in`,
        async run(driver: FirefoxDriver) {
          if (cardId === "") cardId = await driver.saveItem(CARD);
          const tab = await driver.open(
            server.url("shop.pk.test", `/${framework}/${expectation.route}`),
          );
          if (expectation.route === "dialog") {
            assert.equal(
              await tab.evaluate<number>("document.querySelectorAll('input').length"),
              0,
            );
            await tab.click("button");
          }
          await until(
            () => tab.evaluate<boolean>(HAS_INPUT),
            (found) => found,
            "the form",
          );
          // The page replaces its inputs once, 200 ms after the form appeared.
          if (expectation.route === "delayed") await sleep(400);
          await tab.press("Tab");
          const itemId = expectation.route === "formatted" ? cardId : loginId;
          const outcome = await driver.send("fill/request", { tabId: tab.id, itemId });
          if (outcome.status !== "done") {
            throw new Error(`Expected a fill, got ${outcome.status} ${outcome.code}`);
          }
          assert.deepEqual(
            [...outcome.filled],
            Object.values(expectation.fields).filter((kind) => kind !== "mustNotFill"),
          );
          assert.deepEqual([...outcome.skipped], []);
          assert.deepEqual([...outcome.failed], []);
          // The extension gave the focus back, so Enter sends the form.
          await tab.press("Enter");
          await until(
            () => tab.evaluate<Readonly<Record<string, string>> | undefined>("window.submitted"),
            (submitted) => isDeepStrictEqual(submitted, expectation.submitState),
            "the application to submit",
          );
          await driver.closeTab(tab);
        },
      })),
    ),
    {
      name: "a locked vault forgets",
      async run(driver) {
        await driver.send("session/lock", {});
        await assert.rejects(driver.send("items/get", { itemId: loginId }), /VaultLocked/);
      },
    },
  ];

  let failed = 0;
  let ran = 0;
  let matched = 0;
  let driver: FirefoxDriver | undefined;
  try {
    driver = await launchFirefox(xpi, HOSTS);
    for (const [index, scenario] of scenarios.entries()) {
      // The first two scenarios unlock and save, so every later one depends on them.
      if (grep !== undefined && index >= 2 && !scenario.name.includes(grep)) continue;
      if (grep !== undefined && scenario.name.includes(grep)) matched += 1;
      ran += 1;
      const started = Date.now();
      try {
        await withLimit(scenario.run(driver), 30_000, scenario.name);
        console.log(`ok ${scenario.name} (${Date.now() - started} ms)`);
      } catch (error) {
        failed += 1;
        console.log(`FAILED ${scenario.name}`);
        console.error(error);
      }
    }
  } finally {
    if (driver !== undefined) await driver.close();
    await server.close();
  }
  console.log(`\n${ran - failed} passed, ${failed} failed, ${ran} ran`);
  if (grep !== undefined && matched === 0) {
    console.error(`No scenario matches "${grep}"`);
    return 1;
  }
  return failed > 0 || ran === 0 ? 1 : 0;
};

process.exit(await main());
