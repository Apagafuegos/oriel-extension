import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import type { PasskeyOption, PasskeyQuestion } from "@/src/protocol/messages.ts";
import { loadTexts, t } from "@/src/ui/i18n.ts";
import { Choose, type ChooseProps } from "@/src/ui/passkey/Choose.tsx";
import { Create, type CreateProps } from "@/src/ui/passkey/Create.tsx";
import { Verify } from "@/src/ui/passkey/Verify.tsx";
import { expectAccessible, mount, unmount } from "./support/ui.ts";

beforeAll(() => loadTexts("en"));
afterEach(unmount);
const OPTIONS: readonly PasskeyOption[] = [
  { optionId: "o1", kind: "passkey", name: "Work", username: "alice", needsVerification: false },
  { optionId: "o2", kind: "passkey", name: "Personal", username: "", needsVerification: false },
];
const ACCOUNT = { name: "alice", displayName: "Alice A." };
const SAME = { name: "a", displayName: "a" };
const question = (over: Partial<PasskeyQuestion> = {}): PasskeyQuestion => ({
  passkey: "get",
  site: "example.com",
  origin: "https://example.com",
  options: OPTIONS,
  isVerified: true,
  ...over,
});
const button = (host: HTMLElement, text: string): HTMLButtonElement => {
  const found = [...host.querySelectorAll("button")].find((it) => it.textContent === text);
  if (found === undefined) throw new Error(`no button ${text}`);
  return found;
};
const select = (host: HTMLElement) => host.querySelector("select") as HTMLSelectElement;
const click = (host: HTMLElement, text: string) => userEvent.click(button(host, text));
const shows = (host: HTMLElement, ...texts: string[]) => {
  for (const text of texts) expect(host.textContent, text).toContain(text);
};
const states = (host: HTMLElement, texts: readonly string[], isDisabled: boolean) => {
  for (const text of texts) expect(button(host, text).disabled, text).toBe(isDisabled);
};
const showChoose = (q: PasskeyQuestion, over: Partial<ChooseProps> = {}) => {
  const calls = { onChoose: vi.fn(), onAcknowledge: vi.fn(), onNative: vi.fn(), onCancel: vi.fn() };
  const host = mount(() => (
    <Choose question={q} isArmed isBusy={false} error={null} {...calls} {...over} />
  ));
  return { host, ...calls };
};
const showCreate = (q: PasskeyQuestion, over: Partial<CreateProps> = {}) => {
  const calls = { onChoose: vi.fn(), onAcknowledge: vi.fn(), onNative: vi.fn(), onCancel: vi.fn() };
  const host = mount(() => (
    <Create question={q} isArmed isBusy={false} error={null} {...calls} {...over} />
  ));
  return { host, ...calls };
};
describe("passkey-ui", () => {
  it("keeps what the tags of this browser leave out apart, and within reach", async () => {
    const [work, personal] = OPTIONS as [PasskeyOption, PasskeyOption];
    const options = [work, { ...personal, hidden: true as const }];
    const get = showChoose(question({ options }));
    expect(get.host.textContent).not.toContain("Personal");
    await expectAccessible(get.host);
    await click(get.host, t("tags.showAll", { count: 1 }));
    await click(get.host, "Personal");
    expect(get.onChoose.mock.calls).toEqual([["o2"]]);
    unmount();

    const create = showCreate(question({ passkey: "create", options, account: SAME }));
    expect(select(create.host).value).toBe("o1");
    const group = create.host.querySelector("optgroup");
    expect([group?.label, group?.textContent]).toEqual([t("tags.other"), "Personal"]);
    await userEvent.selectOptions(select(create.host), "o2");
    await click(create.host, t("action.save"));
    expect(create.onChoose.mock.calls).toEqual([["o2"]]);
  });

  it("shows choose get with the frame and calls back for every button", async () => {
    const c = showChoose(question({ topOrigin: "https://shop.example" }));
    shows(c.host, t("passkey.get"), "example.com", "Work (alice)", "Personal");
    shows(c.host, t("passkey.within", { site: "shop.example" }));
    expect(c.host.textContent).not.toContain("Personal (");
    await click(c.host, "Work (alice)");
    await click(c.host, "Personal");
    expect(c.onChoose.mock.calls).toEqual([["o1"], ["o2"]]);
    await click(c.host, t("passkey.another"));
    await click(c.host, t("action.cancel"));
    expect(c.onNative).toHaveBeenCalledOnce();
    expect(c.onCancel).toHaveBeenCalledOnce();
  });
  it("shows choose exists as text and calls back for every button", async () => {
    const c = showChoose(question({ passkey: "exists" }));
    shows(c.host, t("passkey.exists"), t("passkey.existsHint"), "Work (alice)", "Personal");
    expect(c.host.querySelector("ul button")).toBeNull();
    await click(c.host, t("action.continue"));
    await click(c.host, t("passkey.another"));
    await click(c.host, t("action.cancel"));
    expect(c.onAcknowledge).toHaveBeenCalledOnce();
    expect(c.onNative).toHaveBeenCalledOnce();
    expect(c.onCancel).toHaveBeenCalledOnce();
  });
  it("disables what agrees until armed, ignores a foreign click, and shows hostile text", () => {
    const get = showChoose(question(), { isArmed: false });
    states(get.host, ["Work (alice)"], true);
    states(get.host, [t("passkey.another"), t("action.cancel")], false);
    unmount();
    const busy = showChoose(question(), { isBusy: true });
    states(busy.host, ["Work (alice)", t("passkey.another"), t("action.cancel")], true);
    unmount();
    const exists = showChoose(question({ passkey: "exists" }), { isBusy: true });
    states(exists.host, [t("action.continue"), t("passkey.another"), t("action.cancel")], true);
    unmount();
    const create = showCreate(question({ passkey: "create" }), { isArmed: false });
    states(create.host, [t("action.save")], true);
    states(create.host, [t("passkey.another"), t("action.cancel")], false);
    unmount();
    const { host, onChoose } = showChoose(question());
    button(host, "Work (alice)").click();
    expect(onChoose).not.toHaveBeenCalled();
    unmount();
    const known = showChoose(question({ passkey: "exists" }));
    button(known.host, t("action.continue")).click();
    expect(known.onAcknowledge).not.toHaveBeenCalled();
    unmount();
    const made = showCreate(question({ passkey: "create" }));
    button(made.host, t("action.save")).click();
    expect(made.onChoose).not.toHaveBeenCalled();
    unmount();
    const hostile = '<img src=x onerror="alert(1)">';
    const bad = showChoose(
      question({ site: hostile, options: OPTIONS.map((it) => ({ ...it, name: hostile })) }),
    );
    expect(bad.host.textContent).toContain(hostile);
    expect(bad.host.querySelector("img")).toBeNull();
    expect(bad.host.querySelector("strong.site")?.children.length).toBe(0);
  });
  it("shows create, saves the selected option, and falls back without a suggestion", async () => {
    const c = showCreate(question({ passkey: "create", account: ACCOUNT, suggested: "o2" }));
    shows(c.host, t("passkey.create"), t("passkey.account"), "alice (Alice A.)");
    shows(c.host, t("passkey.saveIn"));
    expect(select(c.host).value).toBe("o2");
    shows(select(c.host), "Work (alice)", "Personal");
    await userEvent.selectOptions(select(c.host), "o1");
    expect(select(c.host).value).toBe("o1");
    await click(c.host, t("action.save"));
    expect(c.onChoose).toHaveBeenCalledWith("o1");
    await click(c.host, t("passkey.another"));
    await click(c.host, t("action.cancel"));
    expect(c.onNative).toHaveBeenCalledOnce();
    expect(c.onCancel).toHaveBeenCalledOnce();
    unmount();
    const same = showCreate(question({ passkey: "create", account: SAME }));
    expect(same.host.querySelector("dd")?.textContent).toBe("a");
    unmount();
    const options = OPTIONS.map((it) => ({ ...it, kind: "new-login" as const }));
    const fresh = showCreate(question({ passkey: "create", options, isVerified: false }));
    shows(fresh.host, t("passkey.newLogin"));
    expect(select(fresh.host).value).toBe("o1");
  });
  it("asks for the master password and passes the answer on", async () => {
    const onSubmit = vi.fn(async () => ({ isConfirmed: true, retryAt: null }));
    const onConfirmed = vi.fn();
    const onCancel = vi.fn();
    const host = mount(() => (
      <Verify onSubmit={onSubmit} onConfirmed={onConfirmed} onCancel={onCancel} />
    ));
    shows(host, t("item.confirm"), t("passkey.verifyHint"));
    await userEvent.fill(host.querySelector("input") as HTMLInputElement, "hunter2");
    await click(host, t("action.continue"));
    await expect.poll(() => onConfirmed.mock.calls.length).toBe(1);
    expect(onSubmit).toHaveBeenCalledWith("hunter2");
    await click(host, t("action.cancel"));
    expect(onCancel).toHaveBeenCalledOnce();
  });
  it("has no accessibility violations in any of the views", async () => {
    await expectAccessible(showChoose(question()).host);
    unmount();
    await expectAccessible(showChoose(question({ passkey: "exists" })).host);
    unmount();
    await expectAccessible(showCreate(question({ passkey: "create", account: ACCOUNT })).host);
    unmount();
    const onSubmit = async () => ({ isConfirmed: true, retryAt: null });
    await expectAccessible(
      mount(() => <Verify onSubmit={onSubmit} onConfirmed={() => {}} onCancel={() => {}} />),
    );
  });
});
