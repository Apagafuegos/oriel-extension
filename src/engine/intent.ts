import type { FieldKind, FormIntent } from "@/src/protocol/kinds.ts";
import type { ActionName } from "./classify.ts";

const NEW_PASSWORDS: readonly FieldKind[] = ["newPassword", "confirmPassword"];
export const IDENTIFIERS: readonly FieldKind[] = ["username", "email", "phone"];
const CARD: readonly FieldKind[] = [
  ...(["cardholder", "cardNumber", "cardExpMonth", "cardExpYear"] as const),
  ...(["cardExpCombined", "cardCvv"] as const),
];
/** Never asked for on their own, except in the frame of a payment provider. */
const CARD_DETAILS: readonly FieldKind[] = CARD.filter((kind) => kind !== "cardholder");
const IDENTITY: readonly FieldKind[] = [
  ...(["email", "phone", "givenName", "familyName", "fullName", "company"] as const),
  ...(["addressLine1", "addressLine2", "city", "region", "postalCode", "country"] as const),
  "nationalId",
];

/**
 * What a form is for, from the kinds of its usable fields and the action that its button or heading
 * names. `null` means that there is no reason to offer anything.
 */
export function intentOf(
  kinds: readonly FieldKind[],
  action: ActionName | undefined,
): FormIntent | null {
  const has = (...wanted: FieldKind[]) => wanted.some((kind) => kinds.includes(kind));
  const count = (group: readonly FieldKind[]) =>
    new Set(kinds.filter((kind) => group.includes(kind))).size;
  const hasNewPassword = has(...NEW_PASSWORDS);

  // A sign-in form may ask for the code as well. Its password then says more.
  if (has("totp") && !has("currentPassword") && !hasNewPassword) return "one-time-code";
  if (has("currentPassword") && hasNewPassword) return "change-password";
  if (hasNewPassword) return "sign-up";
  if (has("currentPassword")) return "sign-in";
  if (has("apiKey", "apiSecret")) return "api-key";
  if (has("cardNumber") || count(CARD) >= 2) return "payment";
  if (kinds.length > 0 && kinds.every((kind) => CARD_DETAILS.includes(kind))) return "payment";
  if (kinds.length > 0 && kinds.every((kind) => IDENTIFIERS.includes(kind))) {
    if (action === "signUp") return "sign-up";
    if (action === "signIn" || action === "next" || has("username")) return "sign-in";
  }
  return count(IDENTITY) >= 3 ? "identity" : null;
}
