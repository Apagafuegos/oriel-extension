import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { customPart, normalizeName } from "../../src/engine/custom-fields.ts";
import type { FieldElement } from "../../src/engine/dom.ts";
import { ruleFor, setSiteRules } from "../../src/engine/overrides.ts";
import { createSiteSettings } from "../../src/vault/site-settings.ts";
import { createBackground, memoryArea, sealer, settle } from "./support/background.ts";

// What corrections do in a page is tested in `test/browser/overrides.test.ts`.

describe("names of custom fields", () => {
  it("compares letters and digits only", () => {
    expect(normalizeName("  Kunden-Nr. (Größe) ")).toBe("kunden nr große");
    expect(customPart("Numéro_client")).toBe("custom:numero client");
    expect(customPart("顧客番号")).toBe("custom:顧客番号");
    expect(customPart(" -- ")).toBeNull();
    expect(customPart("x".repeat(100))).toBe(`custom:${"x".repeat(64)}`);
  });
});

describe("ruleFor", () => {
  afterEach(() => setSiteRules({ fields: [] }));
  const field = (matching: string) =>
    ({
      matches(selector: string) {
        if (selector === "((") throw new SyntaxError("Not a selector");
        return selector === matching;
      },
    }) as unknown as FieldElement;
  it("takes the first rule that fits, and survives broken selectors", () => {
    setSiteRules({
      fields: [
        { selector: "((", kind: "totp" },
        { selector: "#a", kind: null },
        { selector: "#a", kind: "email" },
      ],
    });
    expect(ruleFor(field("#a"))).toBeNull();
    expect(ruleFor(field("#b"))).toBeUndefined();
  });
});

describe("site settings", () => {
  it("are sealed, and empty while the vault is locked", async () => {
    const area = memoryArea();
    let isLocked = false;
    const whileOpen = async (text: string) => {
      if (isLocked) throw new Error("Locked");
      return sealer.open(text);
    };
    const sites = createSiteSettings({ area, seal: sealer.seal, open: whileOpen });
    await sites.set("shop.example", { suggestionsOff: true });
    expect(area.text()).not.toContain("shop.example");
    expect(await sites.get("shop.example")).toEqual({ suggestionsOff: true });
    expect(await sites.get("constructor")).toEqual({});
    isLocked = true;
    expect(await sites.get("shop.example")).toEqual({});
    // Must not replace what it cannot read.
    await expect(sites.set("other.test", { neverSave: true })).rejects.toThrow("Locked");
    isLocked = false;
    expect(Object.keys(await sites.list())).toEqual(["shop.example"]);
  });

  it("replace, forget and limit corrections", async () => {
    const sites = createSiteSettings({ ...sealer, area: memoryArea() });
    await sites.correct("a.test", "#a", "email");
    await sites.correct("a.test", "#a", null);
    expect((await sites.get("a.test")).corrections).toEqual([{ selector: "#a", kind: null }]);
    await sites.correct("a.test", "#a", undefined);
    expect(await sites.list()).toEqual({});
    for (let count = 0; count < 60; count++) await sites.correct("a.test", `#f${count}`, "totp");
    expect((await sites.get("a.test")).corrections).toHaveLength(50);
  });
});

describe("overrides", () => {
  beforeEach(() => void vi.useFakeTimers({ now: 0 }));
  afterEach(() => void vi.useRealTimers());

  const correct = async (background: ReturnType<typeof createBackground>, id: string) => {
    void background.autofill.contextMenu(id, 1, 0);
    await settle();
  };

  it("are kept for the site, apply at once and can be taken back", async () => {
    const background = createBackground({});
    const page = await background.page();
    await correct(background, "field:username");
    expect(page.of("field/locate")).toHaveLength(1);
    await page.send("field/located", { selector: "input[name=odd]" });
    const rule = { selector: "input[name=odd]", kind: "username" };
    expect(page.of("page/rules")).toEqual([{ fields: [rule] }]);
    const later = await background.page({ tab: 2 });
    expect(later.of("page/rules")).toEqual([{ fields: [rule] }]);

    await correct(background, "field:reset");
    await page.send("field/located", { selector: "input[name=odd]" });
    expect(page.of("page/rules").at(-1)).toEqual({ fields: [] });
    expect(await background.sites.list()).toEqual({});
  });

  it("come only from the user, and never from a page that names a field unasked", async () => {
    const background = createBackground({});
    const page = await background.page();
    await page.send("field/located", { selector: "input" });
    await correct(background, "field:username");
    await page.send("field/located", { selector: "#a" });
    await page.send("field/located", { selector: "#b" });
    expect((await background.sites.get("shop.example")).corrections).toHaveLength(1);
  });

  it("do not change which origin gets a value", async () => {
    const background = createBackground({});
    await background.sites.correct("evil.example", "#a", "currentPassword");
    const evil = { origin: "https://evil.example", fields: ["currentPassword"] } as const;
    const page = await background.page(evil);
    expect(page.of("page/rules")).toHaveLength(1);
    expect(await background.choose()).toEqual({ status: "cancelled", code: "OriginMismatch" });
    // Nor does a frame of another site become a part of the page.
    const asked = vi.fn(async () => false);
    const other = createBackground({ confirm: asked });
    await other.sites.correct("shop.example", "#a", "currentPassword");
    await other.page({ frame: 2, topOrigin: "https://blog.test", fields: ["currentPassword"] });
    expect(await other.choose(1, 2)).toEqual({ status: "cancelled", code: "NotConfirmed" });
    expect(asked).toHaveBeenCalledOnce();
    expect([...background.revealed, ...other.revealed]).toEqual([]);
  });

  it("turn suggestions off, and not the commands", async () => {
    const background = createBackground({});
    const page = await background.page({ fields: ["username"] });
    await correct(background, "toggle-site");
    await page.focus("username");
    expect(page.of("menu/open")).toEqual([]);
    await background.choose();
    expect(page.values.size).toBe(1);
    await correct(background, "toggle-site");
    await page.focus("username");
    expect(page.of("menu/open")).toHaveLength(1);
  });
});
