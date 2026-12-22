import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import type { Client } from "@/src/ui/client.ts";
import type { Data } from "@/src/ui/edit/draft.ts";
import { ItemForm, type ItemType } from "@/src/ui/edit/ItemForm.tsx";
import { loadTexts, t } from "@/src/ui/i18n.ts";
import { expectAccessible, fakeClient, mount, type Sent, unmount } from "./support/ui.ts";

beforeAll(() => loadTexts("en"));
afterEach(unmount);

interface ShowOptions {
  readonly itemId: string | null;
  readonly itemType: ItemType;
  readonly initial?: { readonly name?: string; readonly data?: Data };
}
function show(client: Client, options: ShowOptions) {
  const saved: string[] = [];
  const props = {
    client,
    itemId: options.itemId,
    itemType: options.itemType,
    onBack: () => undefined,
    onSaved: (itemId: string) => saved.push(itemId),
    ...(options.initial === undefined ? {} : { initial: options.initial }),
  };
  const host = mount(() => <ItemForm {...props} />);
  return { host, saved };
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

const rows = (host: HTMLElement): readonly HTMLElement[] => [
  ...host.querySelectorAll<HTMLElement>(".website"),
];
function rowAt(host: HTMLElement, index: number): HTMLElement {
  const row = rows(host)[index];
  if (row === undefined) throw new Error(`No row: ${index}`);
  return row;
}

interface SavePayload {
  readonly item: string;
}
const saves = (sent: readonly Sent[]): SavePayload[] =>
  sent.filter((it) => it.type === "items/save").map((it) => it.payload as SavePayload);

const sentItem = (sent: readonly Sent[]): unknown => {
  const payload = saves(sent)[0];
  if (payload === undefined) throw new Error("Nothing was saved");
  return JSON.parse(payload.item) as unknown;
};

const answers = (item: unknown) => ({
  "items/edit": () => ({ revision: 2, item: JSON.stringify(item) }),
  "items/folders": () => [],
  "items/save": () => ({ itemId: "i1", revision: 3 }),
});

describe("item-form-extra: new API key", () => {
  it("keeps the typed text and reports the trimmed websites", async () => {
    const { client, sent } = fakeClient({
      "items/folders": () => [],
      "items/save": () => ({ itemId: "a1", revision: 1 }),
    });
    const { host, saved } = show(client, {
      itemId: null,
      itemType: "apiKey",
      initial: { name: "Stripe" },
    });
    await userEvent.fill(field<HTMLInputElement>(host, t("field.service")), "Stripe");
    await userEvent.fill(field<HTMLInputElement>(host, t("field.key")), "pk_live_1");
    await userEvent.fill(field<HTMLInputElement>(host, t("field.secret")), "sk_live_2");
    await userEvent.fill(field<HTMLInputElement>(host, t("field.endpoint")), "https://s.test");
    const sites = field<HTMLTextAreaElement>(host, t("field.bound_domains"));
    await userEvent.fill(sites, "stripe.test\n\n  api.stripe.test  \n");
    // The text stays exactly as it was typed.
    expect(sites.value).toBe("stripe.test\n\n  api.stripe.test  \n");

    clickText(host, t("action.save"));
    await expect.poll(() => saved).toEqual(["a1"]);
    expect(saves(sent)[0]?.item).toBe(
      JSON.stringify({
        name: "Stripe",
        data: {
          api_key: {
            service: "Stripe",
            key: "pk_live_1",
            secret: "sk_live_2",
            endpoint: "https://s.test",
            bound_domains: ["stripe.test", "api.stripe.test"],
          },
        },
      }),
    );
  });
});

describe("item-form-extra: SSH key", () => {
  const PRIVATE = "-----BEGIN KEY-----\nline two\nline three\n-----END KEY-----";

  it("keeps the line breaks of a pasted key and toggles the concealment", async () => {
    const { client, sent } = fakeClient({
      "items/folders": () => [],
      "items/save": () => ({ itemId: "s1", revision: 1 }),
    });
    const { host, saved } = show(client, {
      itemId: null,
      itemType: "sshKey",
      initial: { name: "Deploy" },
    });
    const key = field<HTMLTextAreaElement>(host, t("field.private_key"));
    expect(key.tagName).toBe("TEXTAREA");
    // Hidden at first, as a wrapper around the line-preserving textarea.
    expect(key.closest(".concealed")).not.toBeNull();

    await userEvent.fill(key, PRIVATE);
    expect(key.value).toBe(PRIVATE);

    host
      .querySelector<HTMLButtonElement>(
        `[aria-label='${t("action.reveal")}: ${t("field.private_key")}']`,
      )
      ?.click();
    await expect.poll(() => key.closest(".concealed")).toBeNull();
    expect(key.value).toBe(PRIVATE);

    await userEvent.fill(field<HTMLInputElement>(host, t("field.public_key")), "ssh-ed25519 AAAA");
    await userEvent.fill(field<HTMLInputElement>(host, t("field.fingerprint")), "SHA256:abc");
    clickText(host, t("action.save"));

    await expect.poll(() => saved).toEqual(["s1"]);
    const item = sentItem(sent) as { data: { ssh_key: Record<string, unknown> } };
    expect(item.data.ssh_key["algorithm"]).toBe("ed25519");
    expect(item.data.ssh_key["private_key"]).toBe(PRIVATE);
    expect(item.data.ssh_key["public_key"]).toBe("ssh-ed25519 AAAA");
    expect(item.data.ssh_key["fingerprint"]).toBe("SHA256:abc");
  });

  it("refuses to save without a fingerprint and names it", async () => {
    const { client, sent } = fakeClient({
      "items/folders": () => [],
      "items/save": () => ({ itemId: "s2", revision: 1 }),
    });
    const { host, saved } = show(client, {
      itemId: null,
      itemType: "sshKey",
      initial: { name: "Deploy" },
    });
    await userEvent.fill(field<HTMLTextAreaElement>(host, t("field.private_key")), "PRIVATE");
    await userEvent.fill(field<HTMLInputElement>(host, t("field.public_key")), "PUBLIC");
    clickText(host, t("action.save"));

    await expect
      .poll(() => host.querySelector(".error")?.textContent)
      .toContain(t("field.fingerprint"));
    expect(host.querySelector(".error")?.textContent).toBe(
      `${t("field.fingerprint")}: ${t("edit.needed")}`,
    );
    expect(saves(sent)).toEqual([]);
    expect(saved).toEqual([]);
  });

  it("keeps an unknown algorithm and unknown keys while editing", async () => {
    const ssh = {
      name: "Deploy",
      extra_top: "keep",
      data: {
        ssh_key: {
          algorithm: "weird",
          private_key: "PRIV",
          public_key: "PUB",
          fingerprint: "FP",
          extra_ssh: 7,
        },
      },
    };
    const { client, sent } = fakeClient(answers(ssh));
    const { host, saved } = show(client, { itemId: "i1", itemType: "sshKey" });
    await expect.poll(() => field<HTMLInputElement>(host, t("edit.name")).value).toBe("Deploy");

    const select = field<HTMLSelectElement>(host, t("field.algorithm"));
    expect(select.value).toBe("weird");
    await userEvent.fill(field<HTMLInputElement>(host, t("field.public_key")), "PUB2");
    clickText(host, t("action.save"));

    await expect.poll(() => saved).toEqual(["i1"]);
    const item = sentItem(sent) as typeof ssh;
    expect(item.data.ssh_key.algorithm).toBe("weird");
    expect(item.data.ssh_key.extra_ssh).toBe(7);
    expect(item.extra_top).toBe("keep");
  });
});

describe("item-form-extra: custom fields", () => {
  const note = (fields: readonly Data[]) => ({
    name: "Note",
    data: { secure_note: {} },
    fields,
  });

  it("adds, renames, changes each kind and removes a field", async () => {
    const { client, sent } = fakeClient({
      "items/folders": () => [],
      "items/save": () => ({ itemId: "f1", revision: 1 }),
    });
    const { host, saved } = show(client, {
      itemId: null,
      itemType: "secureNote",
      initial: { name: "Note" },
    });
    clickText(host, t("edit.addField"));
    await expect.poll(() => rows(host).length).toBe(1);

    await userEvent.fill(field<HTMLInputElement>(rowAt(host, 0), t("edit.fieldName")), "PIN");
    await userEvent.selectOptions(
      field<HTMLSelectElement>(rowAt(host, 0), t("edit.fieldKind")),
      "hidden",
    );
    await userEvent.fill(field<HTMLInputElement>(rowAt(host, 0), t("edit.fieldValue")), "1234");
    // Boolean has no text: its value becomes "false", and leaving boolean clears it again.
    await userEvent.selectOptions(
      field<HTMLSelectElement>(rowAt(host, 0), t("edit.fieldKind")),
      "boolean",
    );
    await expect
      .poll(() => field<HTMLInputElement>(rowAt(host, 0), t("edit.fieldValue")).checked)
      .toBe(false);
    await userEvent.selectOptions(
      field<HTMLSelectElement>(rowAt(host, 0), t("edit.fieldKind")),
      "text",
    );
    const value = field<HTMLInputElement>(rowAt(host, 0), t("edit.fieldValue"));
    expect(value.value).toBe("");
    await userEvent.fill(value, "hello");

    // A second field is added and removed again.
    clickText(host, t("edit.addField"));
    await expect.poll(() => rows(host).length).toBe(2);
    rowAt(host, 1).querySelector<HTMLButtonElement>(".icon-button")?.click();
    await expect.poll(() => rows(host).length).toBe(1);

    clickText(host, t("action.save"));
    await expect.poll(() => saved).toEqual(["f1"]);
    const item = sentItem(sent) as { fields: unknown };
    expect(item.fields).toEqual([{ name: "PIN", kind: "text", value: "hello" }]);
  });

  it("keeps linked and unknown kinds unchanged", async () => {
    const fields = [
      { name: "Linked", kind: "linked", value: "x", linked_to: 3, extra_field: true },
      { name: "Future", kind: "quantum", value: "y", extra2: "keep" },
    ];
    const { client, sent } = fakeClient(answers(note(fields)));
    const { host, saved } = show(client, { itemId: "i1", itemType: "secureNote" });
    await expect.poll(() => rows(host).length).toBe(2);
    // Only the name and the remove button are shown.
    expect(rowAt(host, 0).querySelector("select")).toBeNull();
    expect(rowAt(host, 1).querySelector("select")).toBeNull();

    clickText(host, t("action.save"));
    await expect.poll(() => saved).toEqual(["i1"]);
    const item = sentItem(sent) as { fields: unknown };
    expect(item.fields).toEqual(fields);
  });

  it("drops the fields without a name and a value", async () => {
    const fields = [
      { name: "", kind: "text", value: "" },
      { name: "Kept", kind: "text", value: "" },
      { name: "", kind: "text", value: "value" },
    ];
    const { client, sent } = fakeClient(answers(note(fields)));
    const { host, saved } = show(client, { itemId: "i1", itemType: "secureNote" });
    await expect.poll(() => rows(host).length).toBe(3);
    clickText(host, t("action.save"));

    await expect.poll(() => saved).toEqual(["i1"]);
    const item = sentItem(sent) as { fields: unknown };
    expect(item.fields).toEqual([
      { name: "Kept", kind: "text", value: "" },
      { name: "", kind: "text", value: "value" },
    ]);
  });

  it("keeps a linked field without a name, and hides the others when one is removed", async () => {
    const linked = { name: null, kind: "linked", linked_to: "username" };
    const fields = [
      { name: "One", kind: "hidden", value: "first" },
      { name: "Two", kind: "hidden", value: "second" },
      linked,
    ];
    const { client, sent } = fakeClient({
      "items/edit": () => ({
        ...{ revision: 1, item: JSON.stringify({ name: "Shop", data: { login: {} }, fields }) },
      }),
      "items/folders": () => [],
      "items/save": () => ({ itemId: "i1", revision: 2 }),
    });
    const host = mount(() => (
      <ItemForm
        {...{ client, itemId: "i1", itemType: "login", onBack: () => {}, onSaved: () => {} }}
      />
    ));
    const button = (label: string) => host.querySelector<HTMLElement>(`[aria-label='${label}']`);
    const second = () =>
      [...host.querySelectorAll("input")].find((it) => it.value === "second")?.type;
    await expect.poll(second).toBe("password");
    button("Show: Value")?.click();
    button("Remove One")?.click();
    expect(second()).toBe("password");
    host.querySelector("form")?.requestSubmit();
    await expect.poll(() => sent.some(({ type }) => type === "items/save")).toBe(true);
    expect((sentItem(sent) as { fields: unknown }).fields).toEqual([fields[1], linked]);
  });

  it("keeps the focus while typing in a field", async () => {
    const { client } = fakeClient({
      "items/folders": () => [],
    });
    const { host } = show(client, {
      itemId: null,
      itemType: "secureNote",
      initial: { name: "Note" },
    });
    clickText(host, t("edit.addField"));
    await expect.poll(() => rows(host).length).toBe(1);
    const name = field<HTMLInputElement>(rowAt(host, 0), t("edit.fieldName"));
    await userEvent.type(name, "PIN");
    expect(name.value).toBe("PIN");
    expect(document.activeElement).toBe(name);
  });
});

describe("item-form-extra: new secure note", () => {
  it("sends only the name and the notes", async () => {
    const { client, sent } = fakeClient({
      "items/folders": () => [],
      "items/save": () => ({ itemId: "n1", revision: 1 }),
    });
    const { host, saved } = show(client, {
      itemId: null,
      itemType: "secureNote",
      initial: { name: "Note" },
    });
    await userEvent.fill(field<HTMLTextAreaElement>(host, t("field.notes")), "secret text");
    clickText(host, t("action.save"));

    await expect.poll(() => saved).toEqual(["n1"]);
    expect(saves(sent)[0]?.item).toBe(
      JSON.stringify({ name: "Note", data: { secure_note: {} }, notes: "secret text" }),
    );
  });
});

describe("item-form-extra: accessible", () => {
  it("has no axe violations for a new API key", async () => {
    const { client } = fakeClient({ "items/folders": () => [] });
    const { host } = show(client, {
      itemId: null,
      itemType: "apiKey",
      initial: { name: "Example" },
    });
    await expect.poll(() => host.querySelector("form")).not.toBeNull();
    await expectAccessible(host);
  });

  it("has no axe violations for a new SSH key", async () => {
    const { client } = fakeClient({ "items/folders": () => [] });
    const { host } = show(client, {
      itemId: null,
      itemType: "sshKey",
      initial: { name: "Example" },
    });
    await expect.poll(() => host.querySelector("form")).not.toBeNull();
    await expectAccessible(host);
  });

  it("has no axe violations for one custom field of each kind", async () => {
    const fields = [
      { name: "Text", kind: "text", value: "a" },
      { name: "Hidden", kind: "hidden", value: "b" },
      { name: "Flag", kind: "boolean", value: "true" },
    ];
    const { client } = fakeClient(answers({ name: "Example", data: { secure_note: {} }, fields }));
    const { host } = show(client, { itemId: "i1", itemType: "secureNote" });
    await expect.poll(() => rows(host).length).toBe(3);
    await expectAccessible(host);
  });
});
