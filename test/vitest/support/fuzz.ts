/** Small seeded generator (mulberry32), so a failure can be repeated. */
export function createRandom(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const below = (limit: number) => Math.floor(next() * limit);
  const pick = <T>(values: readonly T[]): T => values[below(values.length)] as T;
  return { below, pick };
}
type Random = ReturnType<typeof createRandom>;

/** Placed in fuzzed data. It must never come back in a reply or a log entry. */
export const CANARY = "canary s3cr3t";

type Slot = { readonly holder: Record<string, unknown>; readonly key: string };

/** Every place below `root` that holds a value. */
function slots(root: unknown): Slot[] {
  if (typeof root !== "object" || root === null) return [];
  const holder = root as Record<string, unknown>;
  return Object.keys(holder).flatMap((key) => [{ holder, key }, ...slots(holder[key])]);
}
const typeOf = (value: unknown) => (Array.isArray(value) ? "array" : typeof value);

const cyclic = () => {
  const value: Record<string, unknown> = { secret: CANARY };
  value["self"] = value;
  return value;
};
const deep = () => {
  let value: unknown = CANARY;
  for (let depth = 0; depth < 5000; depth++) value = [value];
  return value;
};
const HUGE_TEXT = "x".repeat(300_000);

/** Structured cloning, which Firefox uses for messages, delivers more than JSON. */
const junk = (random: Random): unknown =>
  random.pick([
    ...[() => null, () => undefined, () => Number.NaN, () => -1, () => 1.5, () => 2 ** 60],
    ...[() => true, () => CANARY, () => "", () => [], () => [CANARY], () => ({ [CANARY]: 1 })],
    ...[() => new Map([[CANARY, 1]]), () => new Date(0), () => 1n, () => new Uint8Array(8)],
    () => /x/,
  ])();
const junkOfOtherType = (random: Random, original: unknown): unknown => {
  for (;;) {
    const value = junk(random);
    // An empty object could still be valid where all properties are optional.
    if (typeOf(value) !== typeOf(original)) return value;
  }
};

const EXTRA_KEYS = ["origin", "topOrigin", "tabId", "sender", "__proto__", "constructor", "x"];
const addProperty = (random: Random, target: Record<string, unknown>) => {
  const key = random.pick(EXTRA_KEYS.filter((name) => !Object.hasOwn(target, name)));
  Object.defineProperty(target, key, {
    ...{ value: random.pick([CANARY, "https://bank.example", 1, null]) },
    ...{ enumerable: true, configurable: true, writable: true },
  });
};

/**
 * Breaks one valid message in one way. Each branch gives a message that is certainly invalid, so
 * a test may demand that all of them are refused. `full` has every optional property, `minimal`
 * none, so removing anything from `minimal` is an error too.
 */
export function malform(
  random: Random,
  type: string,
  { minimal, full }: { readonly minimal: object; readonly full: object },
): unknown {
  const envelope = (payload: unknown): Record<string, unknown> => ({
    ...{ v: 1, id: "r1", type, payload },
  });
  switch (random.below(8)) {
    case 0: // extra property in the payload or in an object below it
    case 1: {
      const payload = structuredClone(full) as Record<string, unknown>;
      const objects = slots(payload)
        // Unknown WebAuthn extensions are ignored, as the standard asks.
        .filter(({ key }) => key !== "extensions")
        .map(({ holder, key }) => holder[key])
        .filter((value) => typeOf(value) === "object");
      addProperty(random, random.pick([payload, ...objects]) as Record<string, unknown>);
      return envelope(payload);
    }
    case 2: // value of another type
    case 3: {
      const message = envelope(structuredClone(full));
      const { holder, key } = random.pick(slots(message));
      holder[key] = junkOfOtherType(random, holder[key]);
      return message;
    }
    case 4: {
      const message = envelope(structuredClone(minimal));
      const { holder, key } = random.pick(slots(message).filter((s) => !Array.isArray(s.holder)));
      delete holder[key];
      return message;
    }
    case 5: {
      const message = envelope(structuredClone(full));
      const field = random.pick(["v", "id", "type", "extra"]);
      if (field === "v") message["v"] = random.pick([0, 2, "1", 1.5]);
      if (field === "id") message["id"] = random.pick(["", CANARY, "a".repeat(65), "é"]);
      if (field === "type") {
        message["type"] = random.pick([
          ...["", CANARY, "toString", "__proto__", "constructor", "vault/export"],
          ...[`${type} `, type.toUpperCase(), type.repeat(20)],
        ]);
      }
      if (field === "extra") addProperty(random, message);
      return message;
    }
    case 6: {
      // Too large as a string, as a list, in depth or without end. Mostly the cheap one.
      const large =
        random.below(20) === 0
          ? random.pick([() => Array(5000).fill(0), deep, cyclic])()
          : HUGE_TEXT;
      return random.below(2) === 0 ? envelope(large) : { ...envelope(full), large };
    }
    default:
      return junk(random);
  }
}
