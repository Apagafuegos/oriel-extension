import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Quirk, resolveQuirks } from "../../src/engine/quirks.ts";
import { createBackground } from "./support/background.ts";

const quirk = (part: Partial<Quirk>): Quirk => ({
  ...{ id: "q", site: "shop.example", fixture: "en-basic-login-01", issue: "" },
  ...part,
});

describe("resolveQuirks", () => {
  it.each([
    ["shop.example", true],
    ["id.shop.example", true],
    ["evilshop.example", false],
    ["shop.example.evil.example", false],
    ["example", false],
  ])("on %s: %s", (host, applies) => {
    const { rules } = resolveQuirks([quirk({ ignore: ["#a"] })], host, "/");
    expect(rules.fields).toHaveLength(applies ? 1 : 0);
  });

  it.each([
    ["^/login", "/login/step", true],
    ["^/login$", "/login/step", false],
    ["(", "/login", false],
  ])("path %s on %s: %s", (path, at, applies) => {
    const { rules } = resolveQuirks([quirk({ path, submit: "#go" })], "shop.example", at);
    expect(rules.submit !== undefined).toBe(applies);
  });

  it("lets the more specific site win, then the earlier entry, and ignored fields first", () => {
    const all = [
      quirk({ submit: "#wide", step: "totp", fields: [{ selector: "#a", kind: "email" }] }),
      quirk({
        ...{ site: "id.shop.example", submit: "#narrow", ignore: ["#a"] },
        fields: [{ selector: "#b", kind: "username" }],
      }),
      quirk({ submit: "#late" }),
    ];
    expect(resolveQuirks(all, "id.shop.example", "/")).toEqual({
      rules: {
        fields: [
          { selector: "#a", kind: null },
          { selector: "#b", kind: "username" },
          { selector: "#a", kind: "email" },
        ],
        submit: "#narrow",
      },
      step: "totp",
    });
    expect(resolveQuirks(all, "shop.example", "/").rules.submit).toBe("#wide");
  });

  it("passes nothing on that it does not know", () => {
    const strange = { ...quirk({ submit: "#go" }), allowHidden: true, origins: ["*"] };
    expect(resolveQuirks([strange], "shop.example", "/")).toEqual({
      rules: { fields: [], submit: "#go" },
    });
  });
});

describe("quirks", () => {
  beforeEach(() => void vi.useFakeTimers({ now: 0 }));
  afterEach(() => void vi.useRealTimers());

  it("reach only pages that they are for", async () => {
    const background = createBackground({ quirks: [quirk({ ignore: ["#trap"] })] });
    const page = await background.page();
    expect(page.of("page/rules")).toEqual([{ fields: [{ selector: "#trap", kind: null }] }]);
    const other = await background.page({ tab: 2, origin: "https://other.test" });
    expect(other.of("page/rules")).toEqual([]);
  });

  it("narrow a step, and never add a part that the item does not have", async () => {
    const both = ["username", "currentPassword"] as const;
    for (const [step, expected] of [
      ["identifier", ["username"]],
      ["password", ["currentPassword"]],
      ["totp", []],
    ] as const) {
      const background = createBackground({ quirks: [quirk({ step })], kinds: both });
      const page = await background.page({ fields: [...both, "totp"] });
      await background.choose();
      expect([...page.values.keys()]).toEqual(expected);
    }
  });

  it("do not make another origin acceptable", async () => {
    const quirks = [
      quirk({ site: "evil.example", fields: [{ selector: "#a", kind: "username" }] }),
    ];
    const background = createBackground({ quirks });
    const page = await background.page({ origin: "https://evil.example", fields: ["username"] });
    expect(page.of("page/rules")).toHaveLength(1);
    expect(await background.choose()).toEqual({ status: "cancelled", code: "OriginMismatch" });
    expect(background.revealed).toEqual([]);
  });
});
