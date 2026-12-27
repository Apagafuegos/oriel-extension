import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BrowserContext, Page } from "@playwright/test";
import { build } from "wxt";
import type { MessageType, Payload, Reply, ReplyPayload } from "../../../src/protocol/messages.ts";
import { REPO_ROOT } from "../../corpus/load.ts";
import { loadCore } from "../../vitest/support/core.ts";
import { withOwnTypes } from "../../vitest/support/own-types.ts";
import { sessionBlob } from "../../vitest/support/session-blob.ts";
import { test as base, expect } from "./test.ts";

// The extension as it is shipped, with an account that was signed in before. There is no server,
// so this is also how everything works offline.

export const PASSWORD = "correct horse";
export const USER = "8f3b8f0e-6a55-4d0b-9f0e-1f2a3b4c5d6e";
const EMAIL = "jane@pk.test";
const DEVICE = "0d7f6f3a-3f5e-4e39-8a47-5b1d3a0c9e21";

interface Chrome {
  readonly runtime: { sendMessage(message: unknown): Promise<Reply<never>> };
  readonly storage: { readonly local: { set(items: object): Promise<void> } };
  readonly permissions: { request(permissions: object): Promise<boolean> };
}
type Scope = typeof globalThis & { chrome: Chrome };

/** What signing in leaves on the device. */
export async function createAccountRecord(): Promise<object> {
  const core = await loadCore();
  const handle = core.unlock_with_session_blob(USER, SESSION, 1n);
  const record = await core.create_unlock_record(
    ...([handle, EMAIL, DEVICE, PASSWORD, core.default_kdf_params()] as const),
  );
  core.lock(handle);
  return {
    ...{ v: 1, server: "http://localhost:9", email: EMAIL, userId: USER, deviceId: DEVICE },
    unlockRecord: Buffer.from(record).toString("base64"),
  };
}
/** The account ID in a session blob is short in tests, and longer ones need another header. */
function sessionBlobOf(key: Uint8Array): Uint8Array {
  const id = new TextEncoder().encode(USER);
  const blob = sessionBlob("x", key);
  return new Uint8Array([...blob.slice(0, 2), 0x78, id.length, ...id, ...blob.slice(4)]);
}

/** The open vault, as another application of the same user has it. */
export const SESSION = sessionBlobOf(crypto.getRandomValues(new Uint8Array(32)));

export interface Product {
  /** `chrome-extension://…/` */
  readonly baseUrl: string;
  /** A page of the extension that stays open and sends messages like the popup does. */
  readonly page: Page;
  send<T extends MessageType>(type: T, payload: Payload<T>): Promise<ReplyPayload<T>>;
  saveLogin(name: string, uri: string, login?: object, item?: object): Promise<string>;
  /** Gives access to all sites, like the user in the settings. */
  allowSites(): Promise<void>;
}

export async function connect(context: BrowserContext): Promise<Product> {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const baseUrl = new URL("/", worker.url()).href;
  const page = await context.newPage();
  await page.goto(`${baseUrl}popup.html`);
  await page.evaluate(
    (account) => (globalThis as Scope).chrome.storage.local.set({ account }),
    await createAccountRecord(),
  );
  const send: Product["send"] = async (type, payload) => {
    const reply = await page.evaluate(
      (message) => (globalThis as Scope).chrome.runtime.sendMessage(message),
      { v: 1, id: "test", type, payload },
    );
    if (!reply.ok) throw new Error(`${type}: ${reply.code}`);
    return reply.payload;
  };
  return {
    ...{ baseUrl, page, send },
    async saveLogin(name, uri, login = {}, item = {}) {
      const value = {
        ...{ schema_version: 1, item_version: 1, created_at: 1, updated_at: 1, name, ...item },
        data: {
          login: { username: "jane", password: "canary-password", uris: [{ uri }], ...login },
        },
      };
      return (await send("items/save", { item: JSON.stringify(value) })).itemId;
    },
    async allowSites() {
      const sites = ["https://*/*", "http://*/*"];
      // Nobody can answer the browser's question here, so it gets its answer in advance.
      const settings = await context.newPage();
      await settings.goto("chrome://extensions");
      await settings.evaluate(
        async ([id, hosts]) => {
          const { chrome } = globalThis as unknown as {
            chrome: {
              developerPrivate: { addHostPermission(id: string, host: string): Promise<void> };
            };
          };
          for (const host of hosts) await chrome.developerPrivate.addHostPermission(id, host);
        },
        [new URL(baseUrl).hostname, sites] as const,
      );
      await settings.close();
      await page.evaluate((origins) => {
        const button = document.createElement("button");
        button.id = "allow";
        button.onclick = () => void (globalThis as Scope).chrome.permissions.request({ origins });
        document.body.append(button);
      }, sites);
      await page.click("#allow");
      await expect.poll(async () => (await send("session/state", {})).mode).toBe("full");
      await page.evaluate(() => document.querySelector("#allow")?.remove());
    },
  };
}

export const test = base.extend<{ product: Product }>({
  extension: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the names from this pattern.
    async ({}, use) => {
      const outDir = await mkdtemp(join(tmpdir(), "oriel-e2e-product-"));
      await build({ root: REPO_ROOT, browser: "chrome", logger: SILENT, ...withOwnTypes(outDir) });
      await use(join(outDir, "chrome-mv3"));
      await rm(outDir, { recursive: true, force: true });
    },
    { scope: "worker", timeout: 60_000 },
  ],
  product: async ({ context }, use) => use(await connect(context)),
});
const quiet = () => {};
const SILENT = {
  ...{ debug: quiet, log: quiet, info: quiet, warn: quiet, success: quiet },
  ...{ error: console.error, fatal: console.error, level: 0 },
};

export { expect };
