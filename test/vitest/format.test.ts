import { describe, expect, it } from "vitest";
import {
  cardValues,
  formatExpiry,
  formatMonth,
  formatYear,
  parseExpiry,
} from "../../src/engine/format/card.ts";
import {
  formatCountry,
  formatPhone,
  identityValues,
  joinName,
  splitName,
} from "../../src/engine/format/identity.ts";
import { formatValue } from "../../src/engine/format/index.ts";

describe("format of cards", () => {
  it.each(["12/30", "12/2030", "12 / 30", "12-2030", "2030-12", "1230", "122030", " 12.30 "])(
    "reads %j",
    (text) => expect(parseExpiry(text)).toEqual({ month: 12, year: 2030 }),
  );
  it.each(["", "13/30", "0/30", "12", "12/203", "abc", "12/30/2030"])("refuses %j", (text) =>
    expect(parseExpiry(text)).toBeNull(),
  );

  it.each([
    ["", undefined, "03/30"],
    ["text MM/YY", undefined, "03/30"],
    ["text MM / YY", 7, "03 / 30"],
    ["text MM / YY", 5, "03/30"],
    ["text MM/YYYY", undefined, "03/2030"],
    ["text MM-YYYY", 7, "03-2030"],
    ["text YYYY-MM", undefined, "2030-03"],
    ["text MMYY", 4, "0330"],
    // año, Jahr, rok, год, year in Turkish
    ["text MM/AA", undefined, "03/30"],
    ["text MM/AAAA", undefined, "03/2030"],
    ["text MM/JJ", undefined, "03/30"],
    ["text MM/JJJJ", undefined, "03/2030"],
    ["text MM/RR", undefined, "03/30"],
    ["text ММ/ГГ", undefined, "03/30"],
    ["text AA/YY", undefined, "03/30"],
    ["text \\d{2}/\\d{4}", undefined, "03/2030"],
    ["text \\d{2}/20[0-9]{2}", undefined, "03/2030"],
    ["month", undefined, "2030-03"],
    ["month MM/YY", undefined, "2030-03"],
    // Words are no templates.
    ["text Summary", undefined, "03/30"],
    ["", 7, "03/2030"],
    ["", 6, "032030"],
    ["", 5, "03/30"],
    ["", 4, "0330"],
  ])("writes an expiry date for %j with at most %s characters", (hint, maxlength, expected) => {
    const format = { hint, ...(maxlength === undefined ? {} : { maxlength }) };
    expect(formatExpiry({ month: 3, year: 2030 }, format)).toBe(expected);
  });

  it("writes single parts", () => {
    expect(formatMonth(3, {})).toBe("03");
    expect(formatMonth(3, { hint: "text M" })).toBe("3");
    expect(formatMonth(12, { maxlength: 2 })).toBe("12");
    expect(formatYear(2030, {})).toBe("2030");
    expect(formatYear(2030, { maxlength: 2 })).toBe("30");
    expect(formatYear(2030, { maxlength: 4, hint: "YY" })).toBe("2030");
    expect(formatYear(2005, { hint: "text YY" })).toBe("05");
  });

  it("takes a card apart without empty parts", () => {
    expect([
      ...cardValues({ number: "4111 1111-1111 1111", expiry: { month: 3, year: 2030 }, cvv: "" }),
    ]).toEqual([
      ...[
        ["cardNumber", "4111111111111111"],
        ["cardExpMonth", "3"],
        ["cardExpYear", "2030"],
      ],
      ["cardExpCombined", "3/2030"],
    ]);
  });
});

describe("format of identities", () => {
  it.each([
    ["Jane Doe", "Jane", "Doe"],
    ["Jane Ann Doe", "Jane Ann", "Doe"],
    ["Vincent van der Berg", "Vincent", "van der Berg"],
    ["María de la Cruz", "María", "de la Cruz"],
    ["Doe, Jane Ann", "Jane Ann", "Doe"],
    ["Van Morrison", "Van", "Morrison"],
    ["김민수", "민수", "김"],
    ["  Jane   Doe ", "Jane", "Doe"],
    ["Cher", "Cher", ""],
    ["", "", ""],
  ])("splits %j", (name, givenName, familyName) =>
    expect(splitName(name)).toEqual({ givenName, familyName }),
  );

  it("joins names in the order of their script", () => {
    expect(joinName({ givenName: "Jane", familyName: "Doe" })).toBe("Jane Doe");
    expect(joinName({ givenName: "민수", familyName: "김" })).toBe("김민수");
    expect(joinName({ givenName: "Cher", familyName: "" })).toBe("Cher");
  });

  it("completes the names that an identity does not have", () => {
    expect(Object.fromEntries(identityValues({ fullName: "Jane Doe", city: "" }))).toEqual({
      ...{ fullName: "Jane Doe", givenName: "Jane", familyName: "Doe" },
    });
    // Two names that the user has typed in are never divided anew.
    expect(
      Object.fromEntries(identityValues({ givenName: "Jane Ann", familyName: "van Dyk" })),
    ).toEqual({ fullName: "Jane Ann van Dyk", givenName: "Jane Ann", familyName: "van Dyk" });
  });

  it("writes countries and phone numbers", () => {
    expect(formatCountry("de", {})).toBe("Germany");
    expect(formatCountry("DE", { hint: "select-one Country" })).toBe("DE");
    expect(formatCountry("DE", { maxlength: 2 })).toBe("DE");
    expect(formatCountry("Deutschland", {})).toBe("Deutschland");
    expect(formatPhone("+1 (555) 010-0123", {})).toBe("+1 (555) 010-0123");
    expect(formatPhone("+1 (555) 010-0123", { maxlength: 12 })).toBe("+15550100123");
    expect(formatPhone("+1 (555) 010-0123", { maxlength: 11 })).toBe("15550100123");
  });
});

it("never changes a credential", () => {
  for (const kind of ["username", "currentPassword", "newPassword", "totp", "apiKey"] as const) {
    for (const value of [" 12/30 ", "4111-1111", "DE", "+1 555"]) {
      expect(formatValue(value, { kind, maxlength: 4, hint: "MM/YY" })).toBe(value);
    }
  }
  expect(formatValue("4111 1111", { kind: "cardNumber" })).toBe("41111111");
  expect(formatValue("not a date", { kind: "cardExpCombined" })).toBe("not a date");
  expect(formatValue("30", { kind: "cardExpYear", maxlength: 4 })).toBe("2030");
});
