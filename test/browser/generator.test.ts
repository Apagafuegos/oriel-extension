import { beforeAll, describe, expect, it } from "vitest";
import { type Core, loadCore } from "../../src/vault/core.ts";
import { generate } from "../../src/vault/generator.ts";

let core: Core;
beforeAll(async () => {
  core = await loadCore();
});
const ALL = { style: "password", uppercase: true, lowercase: true, digits: true, symbols: true };
const NONE = { ...ALL, uppercase: false, lowercase: false, digits: false, symbols: false };
type Options = Parameters<typeof generate>[1];
const make = (options: object) => generate(core, options as Options);

describe("the generator view", () => {
  it.each([5, 20, 128])("makes passwords of %i characters with every kind", (length) => {
    const { value } = make({ ...ALL, length });
    expect(value).toHaveLength(length);
    for (const kind of [/[A-Z]/, /[a-z]/, /[0-9]/, /[!#$%&*+\-=?@_]/]) expect(value).toMatch(kind);
  });

  it("uses only what was chosen, and all of it", () => {
    const { value, bits } = make({ ...NONE, digits: true, length: 20 });
    expect(value).toMatch(/^\d{20}$/);
    expect(bits).toBe(66);
    const seen = (options: object) =>
      new Set(Array.from({ length: 60 }, () => make({ ...options, length: 128 }).value).join(""));
    // The number of characters is what `bits` is computed from.
    expect(seen({ ...NONE, symbols: true }).size).toBe(12);
    expect(seen(ALL).size).toBe(74);
    expect(() => make({ ...NONE, length: 20 })).toThrow("Malformed");
  });

  it("makes passphrases", () => {
    const options = { style: "passphrase", words: 6, separator: ". ", capitalize: true };
    const { value, bits } = make(options);
    expect(value).toMatch(/^[A-Z][a-z]+(\. [A-Z][a-z]+){5}$/);
    expect(bits).toBe(77);
    expect(make({ ...options, separator: "", capitalize: false }).value).toMatch(/^[a-z]+$/);
    expect(make({ ...options, separator: "-" }).value.split("-")).toHaveLength(6);
  });
});
