import type { FieldKind } from "@/src/protocol/kinds.ts";
import type { Payload } from "@/src/protocol/messages.ts";
import type { Form } from "./form.ts";
import { IDENTIFIERS } from "./intent.ts";

const INTENTS = ["sign-in", "sign-up", "change-password"] as const;

/**
 * What the user is about to send, to offer to save it. Reads only fields that are recognized as a
 * user name or password. Codes, cards, hidden and vetoed fields never have such a kind.
 */
export function submittedLogin({ intent, entries }: Form): Payload<"save/candidate"> | null {
  const formIntent = INTENTS.find((it) => it === intent);
  if (formIntent === undefined) return null;
  const typedIn = (...kinds: readonly FieldKind[]) =>
    kinds
      .flatMap((wanted) => entries.filter(({ kind }) => kind === wanted))
      .map(({ element }) => (element as Partial<HTMLInputElement>).value)
      .find(Boolean);
  const current = typedIn("currentPassword");
  const password = formIntent === "sign-in" ? current : typedIn("newPassword");
  const username = typedIn(...IDENTIFIERS);
  // The page will refuse a new password that was repeated wrongly.
  if (password !== (typedIn("confirmPassword") ?? password)) return null;
  if (password === undefined && username === undefined) return null;
  return {
    formIntent,
    ...(username === undefined ? {} : { username }),
    ...(password === undefined ? {} : { password }),
    ...(formIntent !== "change-password" || current === undefined
      ? {}
      : { previousPassword: current }),
  };
}
