import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  combineLimits,
  generatePassword,
  type PasswordLimits,
  parseRules,
  satisfies,
} from "../../src/engine/generate.ts";
import { createGeneratorHistory } from "../../src/vault/generator-history.ts";
import { createBackground, memoryArea, sealer, settle } from "./support/background.ts";
import { createRandom } from "./support/fuzz.ts";

const DIGITS = "0123456789";
const LOWER = "abcdefghijklmnopqrstuvwxyz";

describe("parseRules", () => {
  it.each([
    ["minlength: 12; maxlength: 20;", { minlength: 12, maxlength: 20 }],
    ["MinLength:12", { minlength: 12 }],
    ["minlength: 8; minlength: 12; maxlength: 30; maxlength: 20", { minlength: 12, maxlength: 20 }],
    ["max-consecutive: 2; max-consecutive: 3", { maxConsecutive: 2 }],
    ["required: digit; allowed: lower", { required: [DIGITS], allowed: DIGITS + LOWER }],
    ["required: digit, lower", { required: [DIGITS, LOWER] }],
    ["required: [-;]; allowed: digit", { required: ["-;"], allowed: `-;${DIGITS}` }],
    ["allowed: [a]]", { allowed: "a]" }],
    ["required: [ä]; allowed: digit", { required: [], allowed: DIGITS }],
  ])("reads %j", (text, expected) => expect(parseRules(text)).toMatchObject(expected));

  it.each(["", "nonsense", "allowed: emoji", "minlength: -1", "minlength: x; ;;: :", "required:"])(
    "ignores %j",
    (text) => expect(parseRules(text)).toEqual(parseRules("")),
  );

  it("takes no long time for hostile text", () => {
    const start = performance.now();
    for (const it of [
      "[".repeat(512),
      "allowed: [".repeat(51),
      "a,".repeat(256),
      " ".repeat(512),
    ]) {
      parseRules(it);
    }
    expect(performance.now() - start).toBeLessThan(100);
  });
});

describe("generatePassword", () => {
  it.each<[string, PasswordLimits, RegExp]>([
    ["no rules", {}, /^.{20}$/],
    ["a short maximum", { maxlength: 8 }, /^.{8}$/],
    ["a long minimum", { minlength: 40 }, /^.{40}$/],
    ["the stricter of two", { rules: "minlength: 10; maxlength: 30", maxlength: 12 }, /^.{12}$/],
    ["few characters", { rules: "allowed: digit" }, /^\d{25}$/],
    ["a PIN", { rules: "allowed: digit", maxlength: 4 }, /^\d{4}$/],
    ["no limit", { maxlength: 0 }, /^.{20}$/],
    ["an endless maximum", { minlength: 100, maxlength: 9999 }, /^.{100}$/],
  ])("respects %s", (_, limits, expected) => {
    for (let run = 0; run < 50; run++) {
      const password = generatePassword(limits) ?? "";
      expect(password).toMatch(expected);
      expect(satisfies(password, combineLimits(limits))).toBe(true);
    }
  });

  it("puts every required class in", () => {
    const rules =
      "required: upper; required: digit; required: [!]; maxlength: 6; max-consecutive: 1";
    for (let run = 0; run < 200; run++) {
      const password = generatePassword({ rules }) ?? "";
      expect(password).toMatch(/^(?=.*[A-Z])(?=.*\d)(?=.*!)(?!.*(.)\1).{6}$/);
    }
  });

  it.each<[string, PasswordLimits]>([
    ["a minimum above the maximum", { minlength: 9, maxlength: 8 }],
    ["more classes than places", { rules: "required: lower; required: digit", maxlength: 1 }],
    ["a run that cannot be avoided", { rules: "allowed: [a]; max-consecutive: 1" }],
  ])("gives nothing for %s", (_, limits) => expect(generatePassword(limits)).toBeNull());

  it("draws every character equally often, without the bias of a remainder", () => {
    // 2^32 is no multiple of 10. The numbers above the last multiple have to be thrown away.
    const numbers = [2 ** 32 - 1, 2 ** 32 - 6, 7];
    const password = generatePassword({ rules: "allowed: digit", maxlength: 1 }, (array) =>
      array.fill(numbers.shift() ?? 0),
    );
    expect(password).toBe("7");

    const random = createRandom(1);
    const counts = new Map<string, number>();
    for (let run = 0; run < 1_000; run++) {
      const text = generatePassword({ rules: "allowed: digit", minlength: 20 }, (array) =>
        array.forEach((_, index) => {
          array[index] = random.below(2 ** 32);
        }),
      );
      for (const it of text ?? "") counts.set(it, (counts.get(it) ?? 0) + 1);
    }
    const all = [...counts.values()];
    expect(all).toHaveLength(10);
    expect(Math.max(...all) / Math.min(...all)).toBeLessThan(1.15);
  });
});

describe("generator history", () => {
  it("keeps the latest hundred, sealed", async () => {
    const area = memoryArea();
    let time = 0;
    const history = createGeneratorHistory({ ...sealer, area, now: () => ++time });
    await Promise.all(
      Array.from({ length: 105 }, (_, it) => history.add(`secret-${it}`, "https://shop.example")),
    );
    const list = await history.list();
    expect(list).toHaveLength(100);
    expect(list[0]).toEqual({
      ...{ password: "secret-104", site: "https://shop.example", createdAt: 105 },
    });
    expect(area.text()).not.toContain("secret-");
    await history.clear();
    expect(await history.list()).toEqual([]);
  });
});

describe("filling a new password", () => {
  beforeEach(() => void vi.useFakeTimers({ now: 0 }));
  afterEach(() => void vi.useRealTimers());

  const NEW = ["newPassword", "confirmPassword"] as const;
  const begun = async (limits: object = {}) => {
    const background = createBackground({});
    const page = await background.page({ fields: NEW });
    await page.focus("newPassword", "sign-up", limits);
    return { background, page };
  };
  const generate = async ({ autofill }: ReturnType<typeof createBackground>) => {
    const done = autofill.contextMenu("generate", 1, 0).then(
      () => "done",
      () => "failed",
    );
    await settle(20_000);
    return done;
  };

  it("stores it first, and fills both fields with the same", async () => {
    const { background, page } = await begun({ rules: "allowed: digit", maxlength: 12 });
    expect(await generate(background)).toBe("done");
    expect(background.events).toEqual(["stored", "filled"]);
    const [entry] = await background.history.list();
    expect(entry).toMatchObject({ site: "https://shop.example" });
    expect(entry?.password).toMatch(/^\d{12}$/);
    expect([...page.values.values()]).toEqual([entry?.password, entry?.password]);
  });

  it("fills nothing when it cannot be stored", async () => {
    const { background, page } = await begun();
    background.local.broken = true;
    expect(await generate(background)).toBe("failed");
    expect(background.events).toEqual([]);
    expect(page.of("fill/values")).toEqual([]);
  });

  it("still knows the password when everything ends between storing and filling", async () => {
    const { background, page } = await begun();
    const { add } = background.history;
    vi.spyOn(background.history, "add").mockImplementation(async (...entry) => {
      await add(...entry);
      void page.leave();
      await Promise.resolve();
    });
    await generate(background);
    expect(background.events).toEqual(["stored"]);
    expect(page.values.size).toBe(0);
    // What a new background finds.
    const history = createGeneratorHistory({ ...sealer, area: background.local, now: Date.now });
    expect(await history.list()).toHaveLength(1);
  });

  it("offers nothing for rules that no password can satisfy", async () => {
    const { page } = await begun({ minlength: 9, maxlength: 8 });
    expect(page.of("menu/open")).toHaveLength(1);
    expect(JSON.stringify(page.received)).not.toContain("Generate");
  });
});
