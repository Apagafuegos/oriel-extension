import { sealSession } from "../mock-host/unlock.ts";
import { pair, test } from "./support/desktop.ts";
import { test as base, expect, type Product, SESSION, USER } from "./support/product.ts";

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
