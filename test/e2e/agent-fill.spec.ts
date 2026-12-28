import type { Page } from "@playwright/test";
import { type GrantFields, signGrant } from "../mock-host/grant.ts";
import type { Connection, Desktop } from "../mock-host/scenarios.ts";
import { pair, test } from "./support/desktop.ts";
import { noticeSaying, press } from "./support/notice.ts";
import { expect, PASSWORD, type Product } from "./support/product.ts";

// An agent asks the paired desktop app, which asks the shipped extension. The mock signs grants
// like the app does.

const form = (onSubmit: string) => `<!doctype html><title>Sign in</title>
  <form onsubmit="${onSubmit}">
  <p><label>Username <input name="user" autocomplete="username"></label></p>
  <p><label>Password <input name="pass" type="password" autocomplete="current-password"></label></p>
  <button>Log in</button></form>`;
const LEAVES = form("event.preventDefault(); window.sent = pass.value; location = '/welcome'");
const STAYS = form("event.preventDefault(); window.sent = pass.value");

const TURN_ON = "Let agents fill logins";
/** Like a user who reads what it means. */
async function turnOn(options: Page): Promise<void> {
  await options.getByRole("button", { name: TURN_ON }).click();
  await options
    .getByLabel("I understand that an agent may read what is filled and use the account")
    .check();
  await options.getByRole("button", { name: TURN_ON }).click();
  await expect(options.getByRole("button", { name: "Stop all agents" })).toBeVisible();
}

interface Agent {
  readonly page: Page;
  readonly itemId: string;
  ask(grant?: Partial<GrantFields>, body?: object): Promise<void>;
  readonly answer: () => ReturnType<Connection["next"]>;
}
async function start(
  { desktop, options, product }: { desktop: Desktop; options: Page; product: Product },
  { page, address }: { page: Page; address: string },
): Promise<Agent> {
  const connection = await pair(desktop, options);
  await product.allowSites();
  await product.send("session/unlock", { password: PASSWORD });
  await turnOn(options);
  const itemId = await product.saveLogin("Shop", "", {
    uris: [{ uri: `https://shop.pk.test:${new URL(address).port}`, match_rule: "host" }],
  });
  await page.goto(address);
  await page.bringToFront();
  return {
    ...{ page, itemId },
    async ask(grant = {}, body = {}) {
      const now = Math.floor(Date.now() / 1000);
      connection.send({
        "agent/fill": {
          ...{ request_id: crypto.randomUUID(), pk_ref: "pk_ref:01J0000000000000000000000A" },
          ...{ item_id: itemId, fields: ["username", "password"] },
          ...{ target_tab_selector: "active", policy: "fill-and-submit" },
          ...signGrant(desktop.identity, {
            ...{ id: crypto.randomUUID(), principal: "coder", itemIds: [itemId], tags: [] },
            ...{ hosts: ["shop.pk.test"], operations: [3], maxUses: 1 },
            ...{ issuedAt: now - 10, expiresAt: now + 60, access: 2, place: [1] },
            ...grant,
          }),
          ...body,
        },
      });
    },
    answer: () => connection.next("agent/fill-result"),
  };
}

/** Runs in the options page. */
async function readSetting(): Promise<unknown> {
  const { chrome } = globalThis as unknown as {
    chrome: { storage: { local: { get(): Promise<{ settings: { agentFill: boolean } }> } } };
  };
  return (await chrome.storage.local.get()).settings.agentFill;
}

test.describe("agent-fill", () => {
  test("fills and submits, and shows the user who did it", async ({
    context,
    product,
    desktop,
    options,
    pages,
    page,
    url,
  }) => {
    pages.set("shop.pk.test/login", LEAVES);
    pages.set("shop.pk.test/welcome", "<!doctype html><title>Welcome</title><p>Hello");
    const logs: string[] = [];
    context.serviceWorkers()[0]?.on("console", (it) => logs.push(it.text()));
    const agent = await start(
      { desktop, options, product },
      { page, address: url("shop.pk.test", "/login") },
    );
    await agent.ask();
    const answer = await agent.answer();
    expect(answer).toEqual({
      Ok: {
        ...{ origin: new URL(page.url()).origin, title: "Sign in", submitted: true },
        ...{ filled_field_kinds: ["username", "password"], exposure: "dom-readable" },
      },
    });
    await expect(page).toHaveTitle("Welcome");
    // The notice comes along to the next page.
    await noticeSaying(page, /Filled by agent via Oriel\s*coder/);
    const stored = await product.page.evaluate(async () => {
      const { chrome } = globalThis as unknown as {
        chrome: { storage: Record<"local" | "session", { get(): Promise<object> }> };
      };
      return JSON.stringify([await chrome.storage.local.get(), await chrome.storage.session.get()]);
    });
    expect(JSON.stringify([answer, stored, logs]).includes("canary-password")).toBe(false);
  });

  test("clears the password if the form stays", async ({
    product,
    desktop,
    options,
    pages,
    page,
    url,
  }) => {
    pages.set("shop.pk.test/login", STAYS);
    const agent = await start(
      { desktop, options, product },
      { page, address: url("shop.pk.test", "/login") },
    );
    await agent.ask();
    expect(await agent.answer()).toMatchObject({ Ok: { submitted: false } });
    expect(await page.evaluate("window.sent")).toBe("canary-password");
    await expect(page.getByLabel("Password")).toHaveValue("");
  });

  test("writes nothing into a page of another site", async ({
    product,
    desktop,
    options,
    pages,
    page,
    url,
  }) => {
    pages.set("evil.pk.test/phish", STAYS);
    const agent = await start(
      { desktop, options, product },
      { page, address: url("evil.pk.test", "/phish") },
    );
    await agent.ask();
    expect(await agent.answer()).toEqual({ Err: { code: "OriginMismatch" } });
    await agent.ask({ hosts: ["evil.pk.test"] });
    expect(await agent.answer()).toEqual({ Err: { code: "OriginMismatch" } });
    await expect(page.getByLabel("Username")).toHaveValue("");
    await expect(page.getByLabel("Password")).toHaveValue("");
  });

  test("fills nothing while the vault is locked, and asks the user to unlock it", async ({
    context,
    product,
    desktop,
    options,
    pages,
    page,
    url,
  }) => {
    pages.set("shop.pk.test/login", STAYS);
    const address = url("shop.pk.test", "/login");
    const agent = await start({ desktop, options, product }, { page, address });
    await product.send("session/lock", {});
    const opened = context.waitForEvent("page");
    await agent.ask();
    expect(await agent.answer()).toEqual({ Err: { code: "VaultLocked" } });
    await expect(page.getByLabel("Username")).toHaveValue("");
    await expect(page.getByLabel("Password")).toHaveValue("");

    const unlock = await opened;
    await unlock.getByLabel("Master password").fill(PASSWORD);
    const closed = unlock.waitForEvent("close");
    await unlock.getByRole("button", { name: "Unlock", exact: true }).click();
    await closed;
    // Unlocking alone fills nothing. The agent has to ask again.
    await expect(page.getByLabel("Password")).toHaveValue("");
    await agent.ask({}, { target_tab_selector: { origin: new URL(address).origin } });
    expect(await agent.answer()).toMatchObject({ Ok: { exposure: "dom-readable" } });
    expect(await page.evaluate("window.sent")).toBe("canary-password");
  });

  test("fills nothing for a permission that is only for reading", async ({
    product,
    desktop,
    options,
    pages,
    page,
    url,
  }) => {
    pages.set("shop.pk.test/login", STAYS);
    const agent = await start(
      { desktop, options, product },
      { page, address: url("shop.pk.test", "/login") },
    );
    await agent.ask({ access: 1 });
    expect(await agent.answer()).toEqual({ Err: { code: "PolicyDenied" } });
    await expect(page.getByLabel("Password")).toHaveValue("");
  });

  test("fills nothing while the page hides the notice", async ({
    product,
    desktop,
    options,
    pages,
    page,
    url,
  }) => {
    const cover = `<div popover="manual" id="cover" style="inset:0;width:100vw;height:100vh">
      </div><script>setInterval(() => { cover.hidePopover(); cover.showPopover(); }, 20)</script>`;
    pages.set("shop.pk.test/login", STAYS + cover);
    const agent = await start(
      { desktop, options, product },
      { page, address: url("shop.pk.test", "/login") },
    );
    await agent.ask();
    // The extension gives the page five seconds to let the notice be seen.
    await page.waitForTimeout(4_000);
    expect(await agent.answer()).toEqual({ Err: { code: "NoticeBlocked" } });
    await expect(page.getByLabel("Password")).toHaveValue("");
  });

  test("fills nothing when the page shows the notice only for a moment", async ({
    product,
    desktop,
    options,
    pages,
    page,
    url,
  }) => {
    // The page looks harmless until the notice is there, and leaves the form in view.
    const cover = `<div popover="manual" id="cover" style="inset:0 0 auto auto;margin:0;
      width:420px;height:200px"></div><script>
      const isUp = () => [...document.documentElement.children]
        .some((it) => it.localName.startsWith("oriel-") && it.matches(":popover-open"));
      const wait = setInterval(() => {
        if (!isUp()) return;
        clearInterval(wait);
        setTimeout(() => cover.showPopover(), 100);
      }, 5)</script>`;
    pages.set("shop.pk.test/login", STAYS + cover);
    const agent = await start(
      { desktop, options, product },
      { page, address: url("shop.pk.test", "/login") },
    );
    await agent.ask();
    await page.waitForTimeout(4_000);
    expect(await agent.answer()).toEqual({ Err: { code: "NoticeBlocked" } });
    expect(await page.evaluate("window.sent")).toBeUndefined();
  });

  test("stops all agents when the user says so in the notice", async ({
    product,
    desktop,
    options,
    pages,
    page,
    url,
  }) => {
    pages.set("shop.pk.test/login", STAYS);
    const agent = await start(
      { desktop, options, product },
      { page, address: url("shop.pk.test", "/login") },
    );
    await agent.ask();
    const notice = await noticeSaying(page, "Filled by agent via Oriel");
    await press(page, notice, "Stop agent");
    await noticeSaying(page, "Agents stopped");
    await agent.answer();
    expect(await options.evaluate(readSetting)).toBe(false);
    await agent.ask();
    expect(await agent.answer()).toEqual({ Err: { code: "PolicyDenied" } });
  });
});

test.describe("agent-consent", () => {
  test("agents fill nothing before the user has acknowledged the limits", async ({
    product,
    desktop,
    options,
    pages,
    page,
    url,
  }) => {
    pages.set("shop.pk.test/login", STAYS);
    const agent = await start(
      { desktop, options, product },
      { page, address: url("shop.pk.test", "/login") },
    );
    await options.getByRole("button", { name: "Stop all agents" }).click();
    await options.getByRole("button", { name: TURN_ON }).click();
    await expect(options.getByText("every script on that page can read it")).toBeVisible();
    await expect(options.getByText("can also read what was filled in")).toBeVisible();
    await expect(options.getByText("an agent can use your account in this browser")).toBeVisible();
    await expect(options.getByText("separate browser profile")).toBeVisible();
    await expect(options.getByRole("button", { name: TURN_ON })).toBeDisabled();
    await page.bringToFront();
    await agent.ask();
    expect(await agent.answer()).toEqual({ Err: { code: "PolicyDenied" } });
    await expect(page.getByLabel("Password")).toHaveValue("");
    await options.getByRole("button", { name: "Cancel" }).click();
    await turnOn(options);
    await page.bringToFront();
    await agent.ask();
    expect(await agent.answer()).toMatchObject({ Ok: { exposure: "dom-readable" } });
  });
});
