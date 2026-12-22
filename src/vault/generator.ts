import { generatePassword } from "@/src/engine/generate.ts";
import { ProtocolError } from "@/src/protocol/errors.ts";
import type { Payload, ReplyPayload } from "@/src/protocol/messages.ts";
import type { Core } from "./core.ts";

// Passwords and passphrases with the options that the user has chosen in the generator.

type Options = Payload<"generator/generate">["options"];
type Generated = ReplyPayload<"generator/generate">;

/** Name in the rules for passwords, and how many characters it has. */
const CLASSES = {
  uppercase: ["upper", 26],
  lowercase: ["lower", 26],
  digits: ["digit", 10],
  symbols: ["[!#$%&*+-=?@_]", 12],
} as const;
/** The EFF list without the few words that have a hyphen, which look like two. */
const WORDS = 7772;
const SEPARATOR = "-";

export function generate(core: Pick<Core, "generate_passphrase">, options: Options): Generated {
  if (options.style === "password") {
    const { length } = options;
    const chosen = (Object.keys(CLASSES) as (keyof typeof CLASSES)[])
      .filter((name) => options[name])
      .map((name) => CLASSES[name]);
    // Without any rule, the engine would choose the characters itself.
    if (chosen.length === 0) throw new ProtocolError("Malformed");
    const rules = chosen.map(([name]) => `required: ${name}`).join("; ");
    const value = generatePassword({ rules, minlength: length, maxlength: length });
    if (value === null) throw new ProtocolError("Internal");
    const characters = chosen.reduce((sum, [, count]) => sum + count, 0);
    return { value, bits: Math.floor(length * Math.log2(characters)) };
  }
  const { words: count, separator, capitalize } = options;
  let words: string[];
  do words = core.generate_passphrase(count).split(SEPARATOR);
  while (words.length !== count);
  const shown = words.map((it) => (capitalize ? it.charAt(0).toUpperCase() + it.slice(1) : it));
  return { value: shown.join(separator), bits: Math.floor(count * Math.log2(WORDS)) };
}
