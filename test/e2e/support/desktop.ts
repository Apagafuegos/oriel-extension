import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { installHost } from "../../mock-host/install.ts";
import { type Connection, type Desktop, startDesktop } from "../../mock-host/scenarios.ts";
import { test as base, expect } from "./product.ts";

// The extension with a desktop app behind a real native messaging host. The app is a mock that
// runs in the test. Nobody can answer the browser's question for `nativeMessaging` here, so this
// build has the permission from the start. Everything else is as it is shipped.

export const test = base.extend<{ desktop: Desktop; options: Page }, { withNative: string }>({
  withNative: [
    async ({ extension }, use) => {
      const directory = await mkdtemp(join(tmpdir(), "oriel-e2e-native-"));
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

/** Connects both and lets both users confirm the words. */
export async function pair(desktop: Desktop, options: Page): Promise<Connection> {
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
