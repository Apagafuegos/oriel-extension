import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { installHost } from "../mock-host/install.ts";
import { startDesktop } from "../mock-host/scenarios.ts";
import { sealSession } from "../mock-host/unlock.ts";
import { pair, test } from "./support/desktop.ts";
import { test as base, connect, expect, type Product, SESSION, USER } from "./support/product.ts";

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
    const { request_id, response_key } = await connection.next("unlock/request");
    expect(await statusOf(product)).toBe("locked");
    const approvedAt = Date.now();
    const sealed_session_blob = sealSession(response_key, USER, SESSION);
    connection.send({ "unlock/response": { request_id, account_id: USER, sealed_session_blob } });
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

  test("connects when the user allows it only now", async ({ extension, launch, profile }) => {
    // Nobody can answer the browser's question here. It does not ask again for what its user has
    // allowed before, but the extension starts without the permission all the same.
    await (await launch(extension)).close();
    const file = join(profile, "Default", "Preferences");
    const preferences = JSON.parse(await readFile(file, "utf8"));
    const [own] = Object.entries<Record<string, unknown>>(preferences.extensions.settings)
      .filter(([, it]) => it["path"] === extension)
      .map(([, it]) => it);
    if (own === undefined) throw new Error("The browser has not kept the extension");
    own["runtime_granted_permissions"] = {
      ...{ api: ["nativeMessaging"], explicit_host: [], manifest_permissions: [] },
      scriptable_host: [],
    };
    await writeFile(file, JSON.stringify(preferences));
    const context = await launch(extension);
    const product = await connect(context);
    const desktop = await startDesktop();
    await installHost({
      ...{ profile, socketPath: desktop.socketPath, extensionOrigin: product.baseUrl },
    });
    const before = await context.newPage();
    // Whoever loads an extension from a folder has this on. Without it, none of them starts again.
    await before.goto("chrome://extensions");
    await before.evaluate(() => {
      const { chrome } = globalThis as unknown as {
        chrome: { developerPrivate: { updateProfileConfiguration(it: object): Promise<void> } };
      };
      return chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true });
    });
    await before.goto(`${product.baseUrl}options.html`);
    const reopened = context.waitForEvent("page");
    await before.getByRole("button", { name: "Connect the desktop app" }).click();
    const options = await reopened;
    const connection = await desktop.connection();
    await expect(options.locator(".words li")).toHaveText(connection.fingerprint.split("-"));
    await expect(options.locator(".words")).toBeInViewport();
    await desktop.stop();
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
