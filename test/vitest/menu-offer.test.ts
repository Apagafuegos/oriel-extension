import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FieldKind } from "../../src/protocol/kinds.ts";
import type { MenuOption } from "../../src/protocol/messages.ts";
import { createBackground } from "./support/background.ts";

const LOGIN: readonly (readonly [FieldKind, string])[] = [
  ["username", "sign-in"],
  ["email", "sign-in"],
  ["currentPassword", "sign-in"],
  ["currentPassword", "change-password"],
  ["newPassword", "sign-up"],
  ["totp", "one-time-code"],
];
const OTHER: readonly (readonly [FieldKind, string])[] = [
  // A checkout.
  ["email", "identity"],
  ["givenName", "identity"],
  ["addressLine1", "identity"],
  ["city", "identity"],
  ["phone", "identity"],
  ["cardNumber", "payment"],
  // Next to a password.
  ["city", "sign-up"],
  ["city", "sign-in"],
  ["fullName", "change-password"],
];

describe("the menu", () => {
  beforeEach(() => void vi.useFakeTimers({ now: 0 }));
  afterEach(() => void vi.useRealTimers());

  it.each(LOGIN)("says that the vault is locked in %s of %s", async (kind, intent) => {
    const background = createBackground({});
    background.state.isLocked = true;
    const page = await background.page();
    await page.focus(kind, intent);
    expect(page.of("menu/open")).toHaveLength(1);
  });

  it.each(OTHER)("stays away from %s of %s while the vault is locked", async (kind, intent) => {
    const background = createBackground({});
    background.state.isLocked = true;
    const page = await background.page();
    await page.focus(kind, intent);
    expect(page.of("menu/open")).toEqual([]);
  });

  it.each(OTHER)("stays away from %s of %s without a saved item", async (kind, intent) => {
    const page = await createBackground({ hosts: [] }).page();
    await page.focus(kind, intent);
    expect(page.of("menu/open")).toEqual([]);
  });

  it("offers a saved address", async () => {
    const page = await createBackground({ kinds: ["city"] }).page();
    await page.focus("city", "identity");
    expect(page.of("menu/open")).toHaveLength(1);
  });

  it("offers what the tags of this browser leave out only where a login goes", async () => {
    const login = await createBackground({ isHidden: true }).page();
    await login.focus("username");
    expect(login.of("menu/open")).toHaveLength(1);
    const address = await createBackground({ isHidden: true, kinds: ["city"] }).page();
    await address.focus("city", "identity");
    expect(address.of("menu/open")).toEqual([]);
  });

  it("closes when the page no longer wants the only option", async () => {
    const offers: MenuOption[] = [{ optionId: "p", kind: "passkey", title: "Shop", subtitle: "" }];
    const passkeys = { offersFor: async () => offers, choose: async () => {} };
    const background = createBackground({ hosts: [], passkeys });
    const page = await background.page();
    await page.send("field/focused", {
      ...{ fieldRef: "f-email", kinds: [{ kind: "email", score: 100 }], intent: "sign-up" },
      ...{ webauthn: true, limits: {} },
    });
    expect(page.of("menu/open")).toHaveLength(1);
    offers.length = 0;
    const [document] = background.autofill.documents.inTab(1);
    if (document === undefined) throw new Error("No such document");
    background.autofill.offersChanged(document.sender, false);
    await vi.advanceTimersByTimeAsync(0);
    expect(page.of("menu/open")).toHaveLength(1);
    expect(page.of("menu/close")).toHaveLength(1);
  });
});
