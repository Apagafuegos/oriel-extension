import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Form } from "../../src/engine/form.ts";
import { submittedLogin } from "../../src/engine/save-detect.ts";
import type { FieldKind, FormIntent } from "../../src/protocol/kinds.ts";
import { compareLogins, judge } from "../../src/vault/save.ts";
import { createBackground, settle } from "./support/background.ts";

beforeEach(() => void vi.useFakeTimers({ now: 0 }));
afterEach(() => void vi.useRealTimers());

const SIGN_IN = { formIntent: "sign-in", username: "jane", password: "typed-secret" } as const;
const KNOWN = { itemId: "a", name: "Shop", username: "Jane", password: "old" };
const submitted = async (options: Parameters<typeof createBackground>[0] = {}, sent = SIGN_IN) => {
  const background = createBackground(options);
  const page = await background.page();
  await page.send("save/candidate", sent);
  return { background, page };
};

describe("what a form is about to send", () => {
  const form = (
    intent: FormIntent | null,
    fields: readonly (readonly [FieldKind | null, string])[],
  ) =>
    ({
      intent,
      entries: fields.map(([kind, value]) => ({ kind, element: { value } })),
    }) as unknown as Form;
  it.each([
    [
      "sign-in",
      form("sign-in", [
        ["email", "jane"],
        ["currentPassword", "x"],
      ]),
      { formIntent: "sign-in", username: "jane", password: "x" },
    ],
    [
      "identifier step",
      form("sign-in", [["username", "jane"]]),
      { formIntent: "sign-in", username: "jane" },
    ],
    [
      "change",
      form("change-password", [
        ["currentPassword", "a"],
        ["newPassword", "b"],
        ["confirmPassword", "b"],
      ]),
      { formIntent: "change-password", password: "b", previousPassword: "a" },
    ],
    [
      "wrong repetition",
      form("sign-up", [
        ["newPassword", "b"],
        ["confirmPassword", "c"],
      ]),
      null,
    ],
    [
      "empty form",
      form("sign-in", [
        ["username", ""],
        ["currentPassword", ""],
      ]),
      null,
    ],
    ["code", form("one-time-code", [["totp", "123456"]]), null],
    ["card", form("payment", [["cardNumber", "4111"]]), null],
    ["form without a purpose", form(null, [["currentPassword", "x"]]), null],
    // Vetoed and hidden fields have no kind.
    [
      "hidden password",
      form("sign-in", [
        ["username", "jane"],
        [null, "secret"],
      ]),
      { formIntent: "sign-in", username: "jane" },
    ],
  ])("%s", (_, it, expected) => expect(submittedLogin(it)).toEqual(expected));
});

describe("judge", () => {
  it.each([
    ["sign-in", null, "waiting"],
    ["sign-in", [], "accepted"],
    ["sign-in", ["totp"], "accepted"],
    ["sign-in", ["username", "currentPassword"], "refused"],
    ["sign-up", ["newPassword"], "refused"],
    ["sign-up", ["currentPassword"], "unclear"],
    ["change-password", ["currentPassword", "newPassword"], "refused"],
    ["change-password", ["currentPassword"], "unclear"],
  ] as const)("%s, then %j is %s", (intent, kinds, expected) =>
    expect(judge(intent, kinds)).toBe(expected),
  );
});

describe("compareLogins", () => {
  const compare = (part: object, logins = [KNOWN]) =>
    compareLogins({ ...SIGN_IN, origin: "", frameId: 0, expiresAt: 0, ...part }, logins).result;
  it("ignores the case of user names, but not of passwords", () => {
    expect(compare({ password: "old" })).toBe("known");
    expect(compare({ password: "OLD" })).toBe("changed");
    expect(compare({ username: "joe" })).toBe("new");
  });
  it("does not guess which login a password without a user name belongs to", () => {
    const two = [KNOWN, { ...KNOWN, itemId: "b", username: "joe", password: "other" }];
    expect(compare({ username: undefined }, two)).toBe("new");
    const change = {
      username: undefined,
      formIntent: "change-password",
      previousPassword: "other",
    };
    expect(compare(change, two)).toBe("changed");
  });
});

describe("save", () => {
  it("offers after three seconds without a password field", async () => {
    const { background, page } = await submitted();
    await page.shows("username");
    await settle(2_900);
    expect(page.of("notice/open")).toEqual([]);
    await settle(200);
    const notice = await background.notice(page);
    expect(notice?.view).toMatchObject({ type: "save", mode: "save", username: "jane" });
    expect(JSON.stringify(notice?.received)).not.toContain("typed-secret");
    await notice?.send("notice/respond", { action: "save" });
    expect(background.written).toMatchObject([
      { name: "shop.example", username: "jane", password: "typed-secret" },
    ]);
    expect(background.session.text()).toBe("[]");
  });

  it("asks the next page also when it loads while the credentials are being stored", async () => {
    const wake = vi.fn(async () => true);
    const background = createBackground({ wake });
    const page = await background.page();
    // A fast page and a busy background, which finds all of this waiting at once.
    void page.send("save/candidate", SIGN_IN);
    void page.leave();
    void background.autofill.tabLoaded(1);
    await settle();
    expect(wake).toHaveBeenCalled();
    const next = await background.page();
    expect(next.of("form/expect")).toHaveLength(1);
  });

  it("keeps nothing for a site where the user never wants to save", async () => {
    const background = createBackground({});
    await background.sites.set("shop.example", { neverSave: true });
    const write = vi.spyOn(background.session, "set");
    const page = await background.page();
    await page.send("save/candidate", SIGN_IN);
    expect(write).not.toHaveBeenCalled();
    expect(page.of("form/expect")).toEqual([]);
  });

  it("waits longer when the password field comes back in the meantime", async () => {
    const { background, page } = await submitted();
    await page.shows();
    await settle(2_000);
    await page.leave();
    const next = await background.page();
    await next.shows("username", "currentPassword");
    await settle(10_000);
    expect(next.of("notice/open")).toEqual([]);
    expect(background.session.text()).toBe("[]");
  });

  it("offers an update, and hands over the old password for the history", async () => {
    const { background, page } = await submitted({ logins: [KNOWN] });
    await page.shows();
    await settle(3_000);
    const notice = await background.notice(page);
    expect(notice?.view).toMatchObject({ mode: "update", name: "Shop" });
    await notice?.send("notice/respond", { action: "update" });
    expect(background.written).toMatchObject([
      { itemId: "a", password: "typed-secret", previousPassword: "old" },
    ]);
  });

  it("does not ask about what is saved already or on a site that the user excluded", async () => {
    for (const isExcluded of [false, true]) {
      const logins = isExcluded ? [] : [{ ...KNOWN, password: "typed-secret" }];
      const background = createBackground({ logins });
      if (isExcluded) await background.sites.set("shop.example", { neverSave: true });
      const page = await background.page();
      await page.send("save/candidate", SIGN_IN);
      await page.shows();
      await settle(3_000);
      expect(page.of("notice/open")).toEqual([]);
      expect(background.session.text()).toBe("[]");
    }
  });

  it("keeps the user name of the step before, but not of another site", async () => {
    for (const [origin, username] of [
      ["https://id.shop.example", "jane"],
      ["https://other.test", undefined],
    ] as const) {
      const background = createBackground({});
      const first = await background.page();
      await first.send("save/candidate", { formIntent: "sign-in", username: "jane" });
      await first.leave();
      const second = await background.page({ origin });
      await second.send("save/candidate", { formIntent: "sign-in", password: "typed-secret" });
      const [[, candidates]] = JSON.parse(background.session.text());
      expect(candidates[1].username).toBe(username);
    }
  });

  const forgotten = async (background: ReturnType<typeof createBackground>) => {
    expect(background.session.text()).not.toContain("typed-secret");
    expect(background.local.text()).not.toContain("typed-secret");
  };
  it("deletes the credentials after two minutes", async () => {
    const { background, page } = await submitted();
    await page.shows();
    await settle(3_000);
    expect(background.session.text()).toContain("typed-secret");
    const notice = await background.notice(page);
    const [name = "", time] = [...background.alarms][0] ?? [];
    expect(time).toBe(120_000);
    vi.setSystemTime(120_000);
    await background.autofill.alarm(name);
    await forgotten(background);
    // The notice goes away as well, and an answer that is on its way saves nothing.
    expect(page.of("notice/close")).toHaveLength(1);
    await notice?.send("notice/respond", { action: "save" });
    expect(background.written).toEqual([]);
  });
  it.each([
    ["the vault is locked", (it: ReturnType<typeof createBackground>) => it.autofill.locked()],
    ["the tab is closed", (it: ReturnType<typeof createBackground>) => it.autofill.tabClosed(1)],
  ])("deletes the credentials when %s", async (_, act) => {
    const { background, page } = await submitted();
    await page.shows();
    await settle(3_000);
    await act(background);
    await forgotten(background);
  });
  it("deletes the credentials when the user dismisses the offer", async () => {
    const { background, page } = await submitted();
    await page.shows();
    await settle(3_000);
    await (await background.notice(page))?.send("notice/respond", { action: "dismiss" });
    await forgotten(background);
    expect(background.written).toEqual([]);
  });

  it("unlocks before it saves, and saves nothing if the user does not", async () => {
    for (const unlocks of [true, false]) {
      const background = createBackground({});
      Object.assign(background.state, { isLocked: true, unlocks });
      const page = await background.page();
      await page.send("save/candidate", SIGN_IN);
      await page.shows();
      await settle(3_000);
      const notice = await background.notice(page);
      expect(notice?.view).toMatchObject({ locked: true });
      await notice?.send("notice/respond", { action: "save" });
      expect(background.written).toHaveLength(unlocks ? 1 : 0);
    }
  });

  it("gives the notice to nobody without its token, and ends it when the token is used twice", async () => {
    const { background, page } = await submitted();
    await page.shows();
    await settle(3_000);
    const notice = await background.notice(page);
    expect(notice).not.toBeNull();
    expect(await background.notice(page)).toBeNull();
    expect(page.of("notice/close")).toHaveLength(1);
    await notice?.send("notice/respond", { action: "save" });
    expect(background.written).toEqual([]);
  });
});
