// Plain constants without Valibot, because the content script imports this file.

/** Same names and order as `common.schema.json` in oriel-design. */
export const FIELD_KINDS = [
  ...(["username", "email", "phone"] as const),
  ...(["currentPassword", "newPassword", "confirmPassword", "totp"] as const),
  ...(["cardholder", "cardNumber", "cardExpMonth", "cardExpYear", "cardExpCombined"] as const),
  ...(["cardCvv", "givenName", "familyName", "fullName", "company"] as const),
  ...(["addressLine1", "addressLine2", "city", "region", "postalCode", "country"] as const),
  ...(["nationalId", "apiKey", "apiSecret"] as const),
] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

/** One part of an item. Custom fields are named by the user, see `src/engine/custom-fields.ts`. */
export type Part = FieldKind | `custom:${string}`;

export const FORM_INTENTS = [
  ...(["sign-in", "sign-up", "change-password", "one-time-code"] as const),
  ...(["payment", "identity", "api-key"] as const),
] as const;
export type FormIntent = (typeof FORM_INTENTS)[number];

/** Why a field got no value. Never contains the value or its length. */
export const SKIP_REASONS = [
  ...(["Vetoed", "NotVisible", "Disabled", "ReadOnly", "TooLong"] as const),
  ...(["NoUniqueOption", "FieldGone", "TargetChanged", "ValueRejected"] as const),
  /** The user did not confirm who they are, which the item asks for. */
  "NotVerified",
] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];
