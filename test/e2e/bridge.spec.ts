import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { installHost } from "../mock-host/install.ts";
import { type Connection, type Desktop, startDesktop } from "../mock-host/scenarios.ts";
import { test as base, expect, type Product, SESSION } from "./support/product.ts";

// The extension with a desktop app behind a real native messaging host. The app is a mock that
// runs in the test. Nobody can answer the browser's question for `nativeMessaging` here, so this
// build has the permission from the start. Everything else is as it is shipped.

const test = base.extend<{ desktop: Desktop; options: Page }, { withNative: string }>({
  withNative: [
    async ({ extension }, use) => {
      const directory = await mkdtemp(join(tmpdir(), "pk-e2e-native-"));
      await cp(extension, directory, { recursive: true });
      const file = join(directory, "manifest.json");
      const manifest = JSON.parse(await readFile(file, "utf8"));
      const isNative = (it: string) => it === "nativeMessaging";
      manifest.permissions.push(...manifest.optional_permissions.filter(isNative));
      manifest.optional_permissions = manifest.optional_permissions.filter(
        (it: string) => !isNative(it),
      );
      await writeFile(file, JSON.stringify(manifest));
      await use(directory);
      await rm(directory, { recursive: true, force: true });
    },
    { scope: "worker", timeout: 60_000 },
  ],
  context: async ({ withNative, launch }, use) => use(await launch(withNative)),
  desktop: async ({ product, profile }, use) => {
    const desktop = await startDesktop();
    await installHost({
      ...{ profile, socketPath: desktop.socketPath },
      extensionOrigin: product.baseUrl,
    });
    await use(desktop);
    await desktop.stop();
  },
  options: async ({ context, product }, use) => {
    const page = await context.newPage();
    await page.goto(`${product.baseUrl}options.html`);
    await use(page);
  },
});

async function pair(desktop: Desktop, options: Page): Promise<Connection> {
  await options.getByRole("button", { name: "Connect the desktop app" }).click();
  const connection = await desktop.connection();
  await expect(options.locator(".words li")).toHaveText(connection.fingerprint.split("-"));
  await options.getByRole("button", { name: "The words are the same" }).click();
  await connection.next("bridge/hello");
  await expect(options.getByText("Now confirm the words in the desktop app.")).toBeVisible();
  connection.hello();
  await expect(options.getByText("Connected", { exact: true })).toBeVisible();
  desktop.paired = connection.peer;
  return connection;
}
const statusOf = async (product: Product) => (await product.send("session/state", {})).status;

test.describe("bridge", () => {
  test("pairs, unlocks with the desktop app, and locks together with it", async ({
    context,
    product,
    desktop,
    options,
  }) => {
    const connection = await pair(desktop, options);
    const popup = await context.newPage();
    await popup.goto(`${product.baseUrl}popup.html`);
    await popup.getByRole("button", { name: "Unlock with the desktop app" }).click();
    const { request_id } = await connection.next("unlock/request");
    expect(await statusOf(product)).toBe("locked");
    const approvedAt = Date.now();
    connection.send({ "unlock/response": { request_id, sealed_session_blob: [...SESSION] } });
    await expect.poll(() => statusOf(product), { intervals: [20] }).toBe("unlocked");
    expect(Date.now() - approvedAt).toBeLessThan(1_000);
    await expect(popup.getByRole("button", { name: "Unlock with the desktop app" })).toBeHidden();

    const lockedAt = Date.now();
    connection.send({ "lock/broadcast": { reason: "sleep" } });
    await expect.poll(() => statusOf(product), { intervals: [20] }).toBe("locked");
    expect(Date.now() - lockedAt).toBeLessThan(1_000);

    await product.send("session/unlock", { password: "correct horse" });
    await product.send("session/lock", {});
    expect(await connection.next("lock/broadcast")).toEqual({ reason: "extension" });
  });

  test("says what is wrong, and stays paired while the desktop app is closed", async ({
    context,
    product,
    desktop,
    options,
  }) => {
    const connection = await pair(desktop, options);
    await product.send("session/unlock", { password: "correct horse" });
    await desktop.stop();
    await connection.closed;
    await expect(options.getByText("Not connected")).toBeVisible();
    expect(await statusOf(product)).toBe("unlocked");
    await options.getByRole("button", { name: "Try again" }).click();
    await expect(options.getByRole("alert")).toHaveText("Start the desktop app and try again.");
    await product.send("session/lock", {});
    const popup = await context.newPage();
    await popup.goto(`${product.baseUrl}popup.html`);
    await popup.getByRole("button", { name: "Unlock with the desktop app" }).click();
    await expect(popup.getByRole("alert")).toHaveText("Start the desktop app and try again.");
    await options.getByRole("button", { name: "Remove connection" }).click();
    await expect(options.getByRole("button", { name: "Connect the desktop app" })).toBeVisible();
  });
});

base.describe("bridge without a desktop app", () => {
  base("tells the user to install it", async ({ product }) => {
    // The browser would ask first, and the question stays open here.
    expect(await product.send("desktop/state", {})).toEqual({
      ...{ isPaired: false, state: { status: "off", problem: null } },
    });
    await expect(product.send("desktop/pair", {})).rejects.toThrow("Unauthorized");
    expect(await product.send("desktop/unlock", {})).toBe("unavailable");
  });
});
