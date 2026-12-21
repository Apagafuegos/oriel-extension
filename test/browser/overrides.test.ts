import { afterEach, describe, expect, it } from "vitest";
import { defaultClassifier } from "@/src/engine/classify.ts";
import { matchCustom } from "@/src/engine/custom-fields.ts";
import type { FieldElement } from "@/src/engine/dom.ts";
import { readForm } from "@/src/engine/form.ts";
import { selectorOf, setSiteRules } from "@/src/engine/overrides.ts";
import { planFill } from "@/src/engine/target.ts";
import { checkGate } from "@/src/engine/visibility.ts";
import { $, render } from "./support/page.ts";

const read = (selector: string) => readForm($(selector) as FieldElement, defaultClassifier());
const kindOf = (selector: string) =>
  read(selector).entries.find(({ element }) => element === $(selector))?.kind;
const shown = async () => true;

afterEach(() => setSiteRules({ fields: [] }));

describe("overrides", () => {
  it("name a field that was not recognized, and empty one that was", () => {
    render(`<form><input id="odd"><input id="user" autocomplete="username">
      <input id="pass" type="password"></form>`);
    expect(kindOf("#odd")).toBeNull();
    setSiteRules({
      fields: [
        { selector: "#odd", kind: "totp" },
        { selector: "#user", kind: null },
      ],
    });
    expect(kindOf("#odd")).toBe("totp");
    expect(kindOf("#user")).toBeNull();
    expect(
      planFill(read("#pass"), ["username", "currentPassword", "totp"]).map((it) => it.kind),
    ).toEqual(["totp", "currentPassword"]);
  });

  it.each([
    ["hidden", `style="display:none"`],
    ["transparent", `style="opacity:0"`],
    ["outside the page", `style="position:absolute;left:-9999px"`],
    ["disabled", "disabled"],
    ["read-only", "readonly"],
  ])("never make a %s field fillable", async (_, attribute) => {
    render(`<form><input id="user" autocomplete="username">
      <input id="trap" type="password" ${attribute}></form>`);
    setSiteRules({ fields: [{ selector: "#trap", kind: "currentPassword" }] });
    expect(kindOf("#trap")).toBeNull();
    expect(planFill(read("#user"), ["username", "currentPassword"]).map((it) => it.kind)).toEqual([
      "username",
    ]);
    expect(await checkGate($("#trap") as FieldElement, shown)).not.toBeNull();
  });

  it("do not replace the check of what lies on top of a field", async () => {
    render(`<form><input id="odd"></form>
      <div style="position:fixed;inset:0;background:#fff">Cover</div>`);
    setSiteRules({ fields: [{ selector: "#odd", kind: "currentPassword" }] });
    expect(kindOf("#odd")).toBe("currentPassword");
    expect(await checkGate($("#odd") as FieldElement, shown)).toBe("NotVisible");
  });

  it("find a field again by a selector that fits nothing else", () => {
    render(`<input name="a" id="x"><input name="a" placeholder='He said "hi"'><input>`);
    const [first, second, third] = document.querySelectorAll("input");
    for (const field of [first, second]) {
      const selector = selectorOf(field as FieldElement) ?? "";
      expect([...document.querySelectorAll(selector)]).toEqual([field]);
    }
    expect(selectorOf(third as FieldElement)).toBeUndefined();
  });
});

describe("custom fields", () => {
  it("go to the one field with the same name, id or label", () => {
    render(`<form><label>Customer number <input id="nr"></label><input id="tenant">
      <input name="twice"><input id="twice"></form>`);
    const { entries } = read("#nr");
    expect(matchCustom(entries, "custom:customer number")?.element).toBe($("#nr"));
    expect(matchCustom(entries, "custom:tenant")?.element).toBe($("#tenant"));
    expect(matchCustom(entries, "custom:twice")).toBeUndefined();
  });
  it("never go to a field that the user cannot see", () => {
    render(`<form><input id="user"><input id="tenant" style="display:none"></form>`);
    expect(matchCustom(read("#user").entries, "custom:tenant")).toBeUndefined();
  });
});

describe("forms", () => {
  it("read the second new password as its repetition, whatever its token says", () => {
    render(`<form><input id="a" type="password" autocomplete="new-password">
      <label>Repeat password <input id="b" type="password" autocomplete="new-password"></label>
      </form>`);
    const form = read("#a");
    expect(form.entries.map(({ kind }) => kind)).toEqual(["newPassword", "confirmPassword"]);
    // Also without a click into the second field.
    expect(
      planFill(form, ["newPassword", "confirmPassword"], $("#a") as FieldElement),
    ).toHaveLength(2);
  });
  it("know the frame of a payment provider, which holds a single field", () => {
    for (const [token, expected] of [
      ["cc-csc", "payment"],
      ["cc-exp", "payment"],
      ["cc-name", null],
    ]) {
      render(`<input id="only" autocomplete="${token}">`);
      expect(read("#only").intent).toBe(expected);
    }
  });
});
