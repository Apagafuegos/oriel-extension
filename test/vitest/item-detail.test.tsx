import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { type ErrorCode, ProtocolError } from "@/src/protocol/errors.ts";
import type { ItemField, ItemSummary } from "@/src/protocol/messages.ts";
import { ItemDetail, labelOf } from "@/src/ui/ItemDetail.tsx";
import { loadTexts, t } from "@/src/ui/i18n.ts";
import { TOTP_FIELD } from "@/src/vault/item-fields.ts";
import { expectAccessible, fails, fakeClient, mount, unmount } from "./support/ui.ts";

// The item view: which fields it shows, what stays hidden, and what the buttons send.

beforeAll(() => loadTexts("en"));
afterEach(() => {
  unmount();
  vi.useRealTimers();
});

/** One field of a test item: its place, the name the server gives, whether it is secret, its value. */
type Row = readonly [field: string, label: string, secret: boolean, value: string];

const toFields = (rows: readonly Row[]): readonly ItemField[] =>
  rows.map(([field, label, secret, value]) =>
    secret ? { field, label, secret: true } : { field, label, secret: false, value },
  );

const LOGIN: readonly Row[] = [
  ["/data/login/username", "username", false, "alice"],
  ["/data/login/password", "password", true, "hunter2"],
  [TOTP_FIELD, "totp", true, "123456"],
];

/** Every kind of item, with the labels that `en.ts` gives its fields. */
const TYPES: readonly {
  readonly rows: readonly Row[];
  readonly labels: readonly string[];
}[] = [
  { rows: LOGIN, labels: ["User name", "Password", "One-time code"] },
  {
    rows: [
      ["/data/api_key/service", "service", false, "Stripe"],
      ["/data/api_key/key", "key", true, "pk_live_1"],
      ["/data/api_key/secret", "secret", true, "sk_live_1"],
      ["/data/api_key/endpoint", "endpoint", false, "https://api.test"],
    ],
    labels: ["Service", "Key", "Secret", "Endpoint"],
  },
  {
    rows: [
      ["/data/payment_card/cardholder_name", "cardholder_name", false, "Alice"],
      ["/data/payment_card/brand", "brand", false, "Visa"],
      ["/data/payment_card/number", "number", true, "4111111111111111"],
      ["/data/payment_card/exp_month", "exp_month", false, "12"],
      ["/data/payment_card/exp_year", "exp_year", false, "2030"],
      ["/data/payment_card/security_code", "security_code", true, "999"],
    ],
    labels: [
      "Name on card",
      "Brand",
      "Card number",
      "Expiry month",
      "Expiry year",
      "Security code",
    ],
  },
  {
    rows: [
      ["/data/identity/first_name", "first_name", false, "Alice"],
      ["/data/identity/last_name", "last_name", false, "Doe"],
      ["/data/identity/email", "email", false, "alice@test"],
      ["/data/identity/ssn", "ssn", true, "123-45-6789"],
    ],
    labels: ["First name", "Last name", "Email", "National ID number"],
  },
  { rows: [["/notes", "notes", true, "a secret note"]], labels: ["Notes"] },
  {
    rows: [
      ["/data/ssh_key/fingerprint", "fingerprint", false, "SHA256:abc"],
      ["/data/ssh_key/public_key", "public_key", false, "ssh-ed25519 AAA"],
      ["/data/ssh_key/private_key", "private_key", true, "PRIVATE-KEY"],
      ["/data/ssh_key/passphrase", "passphrase", true, "key-pass"],
    ],
    labels: ["Fingerprint", "Public key", "Private key", "Passphrase of the key"],
  },
];

const ITEM_ID = "item-1";

/** Mounts the view with a background that answers from `rows`. */
function show(rows: readonly Row[], name = "Shop") {
  const values = new Map(rows.map(([field, , , value]) => [field, value]));
  const fake = fakeClient({
    "items/get": () => ({
      item: { itemId: ITEM_ID, itemType: "login", name, subtitle: "" } as ItemSummary,
      revision: 7,
      fields: toFields(rows),
    }),
    "items/reveal": ({ field }) => {
      const value = values.get(field) ?? "";
      return field === TOTP_FIELD
        ? { value, countdown: { validUntil: Date.now() + 30_000, periodSeconds: 30 } }
        : { value };
    },
    "items/copy": () => null,
    "items/delete": () => null,
  });
  const calls = { deleted: 0, back: 0, edit: [] as string[] };
  const host = mount(() => (
    <ItemDetail
      client={fake.client}
      itemId={ITEM_ID}
      onBack={() => {
        calls.back += 1;
      }}
      onEdit={(itemId) => calls.edit.push(itemId)}
      onDeleted={() => {
        calls.deleted += 1;
      }}
    />
  ));
  return { ...fake, host, calls };
}

const dt = (host: HTMLElement) => [...host.querySelectorAll("dt")].map((it) => it.textContent);
const click = (host: HTMLElement, label: string) => {
  host.querySelector<HTMLElement>(`[aria-label='${label}']`)?.click();
};

describe("item-detail", () => {
  it("item-detail: shows the fields of every item type in order, with secrets kept out of the page", async () => {
    for (const { rows, labels } of TYPES) {
      const { host } = show(rows);
      await expect.poll(() => host.querySelectorAll("dt").length).toBe(rows.length);
      expect(dt(host)).toEqual(labels);
      for (const [, , secret, value] of rows) {
        if (secret) expect(host.innerHTML).not.toContain(value);
        else expect(host.innerHTML).toContain(value);
      }
      unmount();
    }
    // A field name that `en.ts` does not know is shown as the server gave it.
    expect(labelOf({ field: "/data/login/mystery", label: "mystery", secret: true })).toBe(
      "mystery",
    );
  });

  it("item-detail: reveals a secret, hides it again, and hides it by itself after 30 s", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "Date"] });
    const { host } = show(LOGIN);
    await vi.advanceTimersByTimeAsync(0);
    expect(host.querySelector("[aria-label='Show: Password']")).not.toBeNull();
    click(host, "Show: Password");
    await vi.advanceTimersByTimeAsync(0);
    expect(host.innerHTML).toContain("hunter2");
    expect(host.querySelector("[aria-label='Hide: Password']")).not.toBeNull();

    click(host, "Hide: Password");
    expect(host.innerHTML).not.toContain("hunter2");

    click(host, "Show: Password");
    await vi.advanceTimersByTimeAsync(0);
    expect(host.innerHTML).toContain("hunter2");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(host.innerHTML).not.toContain("hunter2");
  });

  it("item-detail: copies through the background and announces it without showing the value", async () => {
    const { host, sent } = show(LOGIN);
    await expect.poll(() => host.querySelectorAll("dt").length).toBe(LOGIN.length);
    click(host, "Copy: Password");
    await expect.poll(() => sent.some((it) => it.type === "items/copy")).toBe(true);
    expect(sent.find((it) => it.type === "items/copy")?.payload).toEqual({
      itemId: ITEM_ID,
      field: "/data/login/password",
    });
    await expect
      .poll(() => host.querySelector("[role=status]")?.textContent)
      .toBe(t("clipboard.copied", { label: "Password" }));
    expect(host.innerHTML).not.toContain("hunter2");
  });

  it("item-detail: shows the one-time code, counts it down, asks again, and stops on unmount", async () => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "setInterval", "Date"],
      now: new Date("2026-01-01T00:00:00Z"),
    });
    const { host, payloads } = show(LOGIN);
    await vi.advanceTimersByTimeAsync(0);
    expect(host.textContent).toContain("123 456");
    expect(host.textContent).toContain(t("totp.expiresIn", { seconds: 30 }));
    expect(payloads("items/reveal").length).toBe(1);

    await vi.advanceTimersByTimeAsync(1000);
    expect(host.textContent).toContain(t("totp.expiresIn", { seconds: 29 }));
    expect(payloads("items/reveal").length).toBe(1);

    // At the end of the period the code is asked for again.
    await vi.advanceTimersByTimeAsync(29_000);
    expect(payloads("items/reveal").length).toBe(2);

    unmount();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(payloads("items/reveal").length).toBe(2);
  });

  it("item-detail: shows a name, a value and a custom field label as text, never as markup", async () => {
    const markup = "<img src=x onerror=alert(1)>";
    const { host } = show(
      [
        ["/data/login/username", "username", false, markup],
        ["/fields/0/value", markup, false, markup],
      ],
      markup,
    );
    await expect.poll(() => host.querySelectorAll("dt").length).toBe(2);
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector("a")).toBeNull();
    expect(host.textContent).toContain(markup);
  });

  it("item-detail: asks before deleting, sends the revision, and reports the deletion", async () => {
    const { host, sent, calls } = show(LOGIN);
    await expect.poll(() => host.querySelectorAll("dt").length).toBe(LOGIN.length);

    click(host, "Delete");
    expect(host.querySelector("[role=alertdialog]")).not.toBeNull();
    const button = (text: string) =>
      [...host.querySelectorAll("button")].find((it) => it.textContent === text);
    button(t("action.cancel"))?.click();
    expect(host.querySelector("[role=alertdialog]")).toBeNull();
    expect(sent.some((it) => it.type === "items/delete")).toBe(false);

    click(host, "Delete");
    button(t("item.delete"))?.click();
    await expect.poll(() => sent.some((it) => it.type === "items/delete")).toBe(true);
    expect(sent.find((it) => it.type === "items/delete")?.payload).toEqual({
      itemId: ITEM_ID,
      expectedRevision: 7,
    });
    expect(calls.deleted).toBe(1);
  });

  it("item-detail: asks for the master password before the secrets of a protected item", async () => {
    let isOpen = false;
    const { client, payloads } = fakeClient({
      "items/get": () => ({
        item: { itemId: ITEM_ID, itemType: "login", name: "Bank", subtitle: "" } as ItemSummary,
        ...{ revision: 7, fields: toFields(LOGIN), needsConfirmation: true },
      }),
      "items/confirm": ({ password }) => {
        isOpen = password === "right";
        return { isConfirmed: isOpen, retryAt: null };
      },
      "items/reveal": () => {
        if (!isOpen) throw new ProtocolError("ConfirmationNeeded");
        return { value: "hunter2" };
      },
    });
    const none = () => {};
    const host = mount(() => (
      <ItemDetail {...{ client, itemId: ITEM_ID, onBack: none, onEdit: none, onDeleted: none }} />
    ));
    await expect.poll(() => dt(host)).toEqual(["User name"]);
    expect(host.textContent).toContain(t("item.protected"));
    await expectAccessible(host);
    await userEvent.keyboard("wrong{Enter}");
    await expect
      .poll(() => host.querySelector("[role=alert]")?.textContent)
      .toBe(t("unlock.wrongPassword"));
    expect(payloads("items/reveal")).toEqual([]);
    await userEvent.keyboard("right{Enter}");
    await expect.poll(() => dt(host)).toHaveLength(LOGIN.length);
    click(host, "Show: Password");
    await expect.poll(() => host.innerHTML).toContain("hunter2");
    // Some minutes later.
    isOpen = false;
    click(host, "Hide: Password");
    click(host, "Show: Password");
    await expect.poll(() => dt(host)).toEqual(["User name"]);
    expect(host.innerHTML).not.toContain("hunter2");
  });

  it("item-detail: tells the user what went wrong, and stays quiet when the vault is locked", async () => {
    const codes: readonly (readonly [ErrorCode, string | null])[] = [
      ["NotFound", t("item.notFound")],
      ["VaultLocked", null],
      ["Internal", t("popup.failed")],
    ];
    for (const [code, message] of codes) {
      const { client } = fakeClient({ "items/get": fails(code) });
      const host = mount(() => (
        <ItemDetail
          client={client}
          itemId={ITEM_ID}
          onBack={() => {}}
          onEdit={() => {}}
          onDeleted={() => {}}
        />
      ));
      if (message === null) {
        // The parent shows the unlock screen, so this view says nothing.
        await Promise.resolve();
        expect(host.querySelector("[role=alert]")).toBeNull();
      } else {
        await expect.poll(() => host.querySelector("[role=alert]")?.textContent).toBe(message);
      }
      unmount();
    }
  });

  it("item-detail: forgets an error when the next copy works", async () => {
    let isBroken = true;
    const { client } = fakeClient({
      "items/get": () => ({
        item: { itemId: ITEM_ID, itemType: "login", name: "Shop", subtitle: "" },
        ...{ revision: 1, fields: toFields(LOGIN.slice(0, 1)) },
      }),
      "items/copy": () => (isBroken ? fails("Internal")() : null),
    });
    const nothing = () => {};
    const host = mount(() => (
      <ItemDetail
        {...{ client, itemId: ITEM_ID, onBack: nothing, onEdit: nothing, onDeleted: nothing }}
      />
    ));
    expect(host.querySelector("[aria-label='Delete']")).toBeNull();
    await expect.poll(() => host.querySelector("[aria-label='Delete']")).not.toBeNull();
    click(host, "Copy: User name");
    await expect.poll(() => host.querySelector("[role=alert]")).not.toBeNull();
    isBroken = false;
    click(host, "Copy: User name");
    await expect.poll(() => host.querySelector("[role=status]")?.textContent).not.toBe("");
    expect(host.querySelector("[role=alert]")).toBeNull();
  });

  it("item-detail: stays accessible with every secret of a login revealed", async () => {
    const { host } = show(LOGIN);
    await expect.poll(() => host.querySelectorAll("dt").length).toBe(LOGIN.length);
    click(host, "Show: Password");
    await expect.poll(() => host.innerHTML).toContain("hunter2");
    await expectAccessible(host);
  });
});
