import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { ProtocolError } from "@/src/protocol/errors.ts";
import type { Client } from "@/src/ui/client.ts";
import type { Data } from "@/src/ui/edit/draft.ts";
import { ItemForm, type ItemType } from "@/src/ui/edit/ItemForm.tsx";
import { loadTexts, t } from "@/src/ui/i18n.ts";
import { expectAccessible, fails, fakeClient, mount, type Sent, unmount } from "./support/ui.ts";

beforeAll(() => loadTexts("en"));
afterEach(unmount);

interface ShowOptions {
  readonly itemId: string | null;
  readonly itemType: ItemType;
  readonly initial?: { readonly name?: string; readonly data?: Data };
}
function show(client: Client, options: ShowOptions) {
  const saved: string[] = [];
  let backs = 0;
  const props = {
    client,
    itemId: options.itemId,
    itemType: options.itemType,
    onBack: () => {
      backs += 1;
    },
    onSaved: (itemId: string) => saved.push(itemId),
    ...(options.initial === undefined ? {} : { initial: options.initial }),
  };
  const host = mount(() => <ItemForm {...props} />);
  return { host, saved, backs: () => backs };
}

/** The control of the label with this text. */
function field<T extends HTMLElement>(root: ParentNode, label: string): T {
  const control = [...root.querySelectorAll<HTMLLabelElement>("label")].find(
    (it) => it.textContent === label,
  )?.control;
  if (control === undefined || control === null) throw new Error(`No field: ${label}`);
  return control as T;
}

function clickText(host: HTMLElement, text: string): void {
  const button = [...host.querySelectorAll("button")].find((it) => it.textContent === text);
  if (button === undefined) throw new Error(`No button: ${text}`);
  button.click();
}

function clickBack(host: HTMLElement): void {
  const button = host.querySelector<HTMLElement>(`[aria-label='${t("item.back")}']`);
  if (button === null) throw new Error("No back button");
  button.click();
}

const rows = (host: HTMLElement): readonly HTMLElement[] => [
  ...host.querySelectorAll<HTMLElement>(".website"),
];
function rowAt(host: HTMLElement, index: number): HTMLElement {
  const row = rows(host)[index];
  if (row === undefined) throw new Error(`No website row: ${index}`);
  return row;
}

interface SavePayload {
  readonly item: string;
  readonly itemId?: string;
  readonly expectedRevision?: number;
}
const saves = (sent: readonly Sent[]): SavePayload[] =>
  sent.filter((it) => it.type === "items/save").map((it) => it.payload as SavePayload);

const sentItem = (sent: readonly Sent[]): unknown => {
  const payload = saves(sent)[0];
  if (payload === undefined) throw new Error("Nothing was saved");
  return JSON.parse(payload.item) as unknown;
};

/** An item with one login part, for the website tests. */
const oneSite = (uris: readonly Data[]) => ({ name: "Shop", data: { login: { uris } } });

const LOGIN_JSON = {
  name: "Shop",
  notes: "keep me",
  reprompt: false,
  folder_id: null,
  schema_version: 1,
  item_version: 4,
  updated_at: 111,
  created_at: 5,
  extra_top: "keep",
  data: {
    login: {
      username: "jane",
      password: "old",
      extra_login: true,
      uris: [{ uri: "https://shop.test", match_rule: "host", extra_site: 1 }],
    },
  },
};

describe("item-form: editing", () => {
  it("changes only the touched fields and keeps every unknown key", async () => {
    const { client, sent } = fakeClient({
      "items/edit": () => ({ revision: 4, item: JSON.stringify(LOGIN_JSON) }),
      "items/folders": () => [{ id: "f1", name: "Work" }],
      "items/save": () => ({ itemId: "i1", revision: 5 }),
    });
    const { host, saved } = show(client, { itemId: "i1", itemType: "login" });
    await expect.poll(() => field<HTMLInputElement>(host, t("edit.name")).value).toBe("Shop");

    await userEvent.fill(field<HTMLInputElement>(host, t("edit.name")), "Shop at work");
    await userEvent.fill(field<HTMLInputElement>(host, t("field.password")), "new-secret");
    await userEvent.selectOptions(field<HTMLSelectElement>(host, t("edit.folder")), "f1");
    clickText(host, t("action.save"));

    await expect.poll(() => saved).toEqual(["i1"]);
    const payload = saves(sent)[0];
    expect(payload?.itemId).toBe("i1");
    expect(payload?.expectedRevision).toBe(4);
    const item = sentItem(sent) as typeof LOGIN_JSON;
    expect(item.name).toBe("Shop at work");
    expect(item.folder_id).toBe("f1");
    expect(item.data.login.password).toBe("new-secret");
    expect(item.data.login.username).toBe("jane");
    expect(item.extra_top).toBe("keep");
    expect(item.data.login.extra_login).toBe(true);
    expect(item.data.login.uris).toEqual([
      { uri: "https://shop.test", match_rule: "host", extra_site: 1 },
    ]);
  });
});

describe("item-form: new items", () => {
  it("sends a new login with the address of the page and no itemId", async () => {
    const { client, sent } = fakeClient({
      "items/folders": () => [],
      "items/save": () => ({ itemId: "n1", revision: 1 }),
    });
    const { host, saved } = show(client, {
      itemId: null,
      itemType: "login",
      initial: { name: "shop.test", data: { uris: [{ uri: "https://shop.test" }] } },
    });
    clickText(host, t("action.save"));
    await expect.poll(() => saved).toEqual(["n1"]);
    expect(saves(sent)[0]?.item).toBe(
      JSON.stringify({
        name: "shop.test",
        data: { login: { uris: [{ uri: "https://shop.test" }] } },
      }),
    );
    expect(Object.hasOwn(saves(sent)[0] ?? {}, "itemId")).toBe(false);
    expect(Object.hasOwn(saves(sent)[0] ?? {}, "expectedRevision")).toBe(false);
  });

  it("sends a new card, and hides the folder list that cannot be loaded", async () => {
    const { client, sent } = fakeClient({
      "items/folders": fails("Unsupported"),
      "items/save": () => ({ itemId: "n2", revision: 1 }),
    });
    const { host, saved } = show(client, {
      itemId: null,
      itemType: "paymentCard",
      initial: { name: "Visa", data: { cardholder_name: "JANE" } },
    });
    await expect.poll(() => host.querySelector("form")).not.toBeNull();
    expect(host.textContent).not.toContain(t("edit.folder"));
    clickText(host, t("action.save"));
    await expect.poll(() => saved).toEqual(["n2"]);
    expect(saves(sent)[0]?.item).toBe(
      JSON.stringify({ name: "Visa", data: { payment_card: { cardholder_name: "JANE" } } }),
    );
  });

  it("sends a new identity", async () => {
    const { client, sent } = fakeClient({
      "items/folders": () => [],
      "items/save": () => ({ itemId: "n3", revision: 1 }),
    });
    const { host, saved } = show(client, {
      itemId: null,
      itemType: "identity",
      initial: { name: "Me", data: { email: "jane@shop.test" } },
    });
    clickText(host, t("action.save"));
    await expect.poll(() => saved).toEqual(["n3"]);
    expect(saves(sent)[0]?.item).toBe(
      JSON.stringify({ name: "Me", data: { identity: { email: "jane@shop.test" } } }),
    );
  });
});

describe("item-form: websites", () => {
  const answers = (item: unknown) => ({
    "items/edit": () => ({ revision: 1, item: JSON.stringify(item) }),
    "items/folders": () => [],
    "items/save": () => ({ itemId: "i1", revision: 2 }),
  });

  it("adds, changes the rule of and removes websites", async () => {
    const { client, sent } = fakeClient(
      answers(oneSite([{ uri: "https://a.test", match_rule: "host" }])),
    );
    const { host, saved } = show(client, { itemId: "i1", itemType: "login" });
    await expect.poll(() => rows(host).length).toBe(1);

    clickText(host, t("edit.addWebsite"));
    await expect.poll(() => rows(host).length).toBe(2);
    const added = rowAt(host, 1);
    await userEvent.fill(field<HTMLInputElement>(added, t("field.uri")), "https://b.test");
    await userEvent.selectOptions(field<HTMLSelectElement>(added, t("edit.matchRule")), "never");

    rowAt(host, 0).querySelector<HTMLButtonElement>(".icon-button")?.click();
    await expect.poll(() => rows(host).length).toBe(1);
    clickText(host, t("action.save"));

    await expect.poll(() => saved).toEqual(["i1"]);
    const item = sentItem(sent) as unknown as { data: { login: { uris: unknown } } };
    expect(item.data.login.uris).toEqual([{ uri: "https://b.test", match_rule: "never" }]);
  });

  it("writes no rule for base_domain and keeps a rule it does not know", async () => {
    const { client, sent } = fakeClient(
      answers(
        oneSite([
          { uri: "https://a.test", match_rule: "host" },
          { uri: "https://b.test", match_rule: "weird" },
        ]),
      ),
    );
    const { host, saved } = show(client, { itemId: "i1", itemType: "login" });
    await expect.poll(() => rows(host).length).toBe(2);
    await userEvent.selectOptions(
      field<HTMLSelectElement>(rowAt(host, 0), t("edit.matchRule")),
      "base_domain",
    );
    clickText(host, t("action.save"));

    await expect.poll(() => saved).toEqual(["i1"]);
    const item = sentItem(sent) as unknown as { data: { login: { uris: unknown } } };
    expect(item.data.login.uris).toEqual([
      { uri: "https://a.test" },
      { uri: "https://b.test", match_rule: "weird" },
    ]);
  });

  it("leaves out a website without an address", async () => {
    const { client, sent } = fakeClient(answers(oneSite([{ uri: "https://a.test" }])));
    const { host, saved } = show(client, { itemId: "i1", itemType: "login" });
    await expect.poll(() => rows(host).length).toBe(1);
    clickText(host, t("edit.addWebsite"));
    await expect.poll(() => rows(host).length).toBe(2);
    clickText(host, t("action.save"));

    await expect.poll(() => saved).toEqual(["i1"]);
    const item = sentItem(sent) as unknown as { data: { login: { uris: unknown } } };
    expect(item.data.login.uris).toEqual([{ uri: "https://a.test" }]);
  });

  it("keeps the focus while typing in a website", async () => {
    const { client } = fakeClient(answers(oneSite([{ uri: "https://a.test" }])));
    const { host } = show(client, { itemId: "i1", itemType: "login" });
    await expect.poll(() => rows(host).length).toBe(1);
    clickText(host, t("edit.addWebsite"));
    await expect.poll(() => rows(host).length).toBe(2);
    const uri = field<HTMLInputElement>(rowAt(host, 1), t("field.uri"));
    await userEvent.type(uri, "https://c.test");
    expect(uri.value).toBe("https://c.test");
    expect(document.activeElement).toBe(uri);
  });
});

describe("item-form: validation", () => {
  it("refuses to save without a name and says why", async () => {
    const { client, sent } = fakeClient({ "items/folders": () => [] });
    const { host } = show(client, { itemId: null, itemType: "login" });
    clickText(host, t("action.save"));
    await expect.poll(() => host.textContent).toContain(t("edit.nameNeeded"));
    expect(field<HTMLInputElement>(host, t("edit.name")).getAttribute("aria-invalid")).toBe("true");
    expect(saves(sent)).toEqual([]);
  });

  it("saves only once when the button is clicked twice", async () => {
    let finish = (): void => {};
    const { client, sent } = fakeClient({
      "items/folders": () => [],
      "items/save": () =>
        new Promise<{ itemId: string; revision: number }>((resolve) => {
          finish = () => resolve({ itemId: "n1", revision: 1 });
        }),
    });
    const { host, saved } = show(client, {
      itemId: null,
      itemType: "login",
      initial: { name: "Shop" },
    });
    clickText(host, t("action.save"));
    clickText(host, t("action.save"));
    await expect.poll(() => saves(sent).length).toBe(1);
    finish();
    await expect.poll(() => saved).toEqual(["n1"]);
  });
});

describe("item-form: failures", () => {
  it("offers the conflict copy and stays on the page", async () => {
    const { client, sent } = fakeClient({
      "items/edit": () => ({ revision: 3, item: JSON.stringify(oneSite([])) }),
      "items/folders": () => [],
      "items/save": () => ({ itemId: "i1", revision: 4, conflictCopyId: "copy1" }),
    });
    const { host, saved } = show(client, { itemId: "i1", itemType: "login" });
    await expect.poll(() => field<HTMLInputElement>(host, t("edit.name")).value).toBe("Shop");
    clickText(host, t("action.save"));
    await expect.poll(() => host.textContent).toContain(t("edit.conflict"));
    expect(host.querySelector("[role=status]")?.textContent).toBe(t("edit.conflict"));
    expect(saved).toEqual([]);
    // Another click must not make another copy.
    host.querySelector("form")?.requestSubmit();
    expect(host.querySelector("[type=submit]")).toBeNull();
    expect(saves(sent)).toHaveLength(1);
    clickText(host, t("action.continue"));
    expect(saved).toEqual(["i1"]);
  });

  it("keeps what was typed after an error", async () => {
    const { client } = fakeClient({
      "items/folders": () => [],
      "items/save": fails("Internal"),
    });
    const { host } = show(client, {
      itemId: null,
      itemType: "login",
      initial: { name: "Shop" },
    });
    await userEvent.fill(field<HTMLInputElement>(host, t("edit.name")), "Shop at work");
    clickText(host, t("action.save"));
    await expect.poll(() => host.querySelector(".error")?.textContent).toBe(t("popup.failed"));
    expect(field<HTMLInputElement>(host, t("edit.name")).value).toBe("Shop at work");
  });

  it("asks for the master password to open and to save a protected item", async () => {
    let isOpen = false;
    const guarded =
      <T,>(value: T) =>
      () => {
        if (!isOpen) throw new ProtocolError("ConfirmationNeeded");
        return value;
      };
    const { client } = fakeClient({
      "items/edit": guarded({ revision: 4, item: JSON.stringify(LOGIN_JSON) }),
      "items/folders": () => [],
      "items/save": guarded({ itemId: "i1", revision: 5 }),
      "items/confirm": () => {
        isOpen = true;
        return { isConfirmed: true, retryAt: null };
      },
    });
    const { host, saved } = show(client, { itemId: "i1", itemType: "login" });
    await expect.poll(() => host.textContent).toContain(t("item.protected"));
    await userEvent.fill(field<HTMLInputElement>(host, t("unlock.masterPassword")), "right");
    clickText(host, t("action.continue"));
    await expect.poll(() => host.textContent).not.toContain(t("item.protected"));
    await expect.poll(() => host.textContent).toContain(t("edit.name"));
    await userEvent.fill(field<HTMLInputElement>(host, t("edit.name")), "Typed");
    // The confirmation has run out.
    isOpen = false;
    clickText(host, t("action.save"));
    await expect.poll(() => host.textContent).toContain(t("item.protected"));
    await userEvent.fill(field<HTMLInputElement>(host, t("unlock.masterPassword")), "right");
    clickText(host, t("action.continue"));
    await expect.poll(() => host.textContent).not.toContain(t("item.protected"));
    expect(field<HTMLInputElement>(host, t("edit.name")).value).toBe("Typed");
    clickText(host, t("action.save"));
    await expect.poll(() => saved).toEqual(["i1"]);
  });
});

describe("item-form: leaving", () => {
  it("asks before leaving only after a change", async () => {
    const { client } = fakeClient({ "items/folders": () => [] });

    const plain = show(client, { itemId: null, itemType: "login", initial: { name: "Shop" } });
    clickBack(plain.host);
    expect(plain.backs()).toBe(1);
    expect(plain.host.textContent).not.toContain(t("edit.discardConfirm"));

    const changed = show(client, { itemId: null, itemType: "login", initial: { name: "Shop" } });
    await userEvent.fill(field<HTMLInputElement>(changed.host, t("edit.name")), "Other");
    clickBack(changed.host);
    await expect.poll(() => changed.host.textContent).toContain(t("edit.discardConfirm"));
    expect(changed.backs()).toBe(0);

    clickText(changed.host, t("action.cancel"));
    await expect.poll(() => changed.host.textContent).not.toContain(t("edit.discardConfirm"));
    expect(changed.backs()).toBe(0);

    clickBack(changed.host);
    await expect.poll(() => changed.host.textContent).toContain(t("edit.discardConfirm"));
    clickText(changed.host, t("edit.discard"));
    expect(changed.backs()).toBe(1);
  });
});

describe("item-form: accessible", () => {
  it.each(["login", "paymentCard", "identity"] as const)(
    "has no axe violations for %s",
    async (itemType) => {
      const { client } = fakeClient({ "items/folders": () => [{ id: "f1", name: "Work" }] });
      const { host } = show(client, { itemId: null, itemType, initial: { name: "Example" } });
      await expect.poll(() => host.querySelector("form")).not.toBeNull();
      await expectAccessible(host);
    },
  );
});
