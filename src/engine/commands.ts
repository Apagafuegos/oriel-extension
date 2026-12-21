import type { FieldKind, Part } from "@/src/protocol/kinds.ts";

// What the user can ask for without the inline menu: a shortcut, the context menu and the popup.
// Only decisions and names here. `src/vault/autofill.ts` carries them out in the background.

export const FILL_COMMAND = "fill";

/** An item that may be filled into the current page. */
export interface Match {
  readonly itemId: string;
  /** Saved for exactly this host, and not only for another host of the same site. */
  readonly exactHost: boolean;
}
export type Choice =
  | { readonly choice: "fill"; readonly itemId: string }
  /** Several fit equally well, so the user has to decide. */
  | { readonly choice: "ask" }
  | { readonly choice: "nothing" };

/** The one clear best match. How recently an item was used says nothing about what is meant now. */
export function chooseBest(matches: readonly Match[]): Choice {
  const exact = matches.filter(({ exactHost }) => exactHost);
  const [best, ...others] = exact.length > 0 ? exact : matches;
  if (best === undefined) return { choice: "nothing" };
  return others.length === 0 ? { choice: "fill", itemId: best.itemId } : { choice: "ask" };
}

/** Kinds that the user can give a field that was not recognized. */
const CORRECTIONS = [
  ...([["username", "Username"] as const, ["email", "Email address"] as const] as const),
  ["currentPassword", "Password"] as const,
  ["newPassword", "New password"] as const,
  ["totp", "One-time code"] as const,
  ["cardNumber", "Card number"] as const,
] as const satisfies readonly (readonly [FieldKind, string])[];

export type MenuCommand =
  | { readonly command: "fill" | "generate" | "toggle-site" }
  /** `null` keeps the field empty, and nothing at all forgets the correction. */
  | { readonly command: "correct"; readonly kind?: FieldKind | null };

export interface ContextMenuEntry {
  readonly id: string;
  readonly title: string;
  readonly parentId?: string;
}
/** Shown on editable fields. */
export const CONTEXT_MENU: readonly ContextMenuEntry[] = [
  { id: "fill", title: "Fill from Password Keeper" },
  { id: "generate", title: "Generate and fill a password" },
  { id: "field", title: "This field is…" },
  ...CORRECTIONS.map(([kind, title]) => ({ id: `field:${kind}`, title, parentId: "field" })),
  { id: "field:none", title: "Nothing to fill", parentId: "field" },
  { id: "field:reset", title: "Detect it automatically", parentId: "field" },
  { id: "toggle-site", title: "Turn suggestions on this site on or off" },
];

/** What an entry of the context menu stands for. Entries of other menus mean nothing. */
export function readMenuCommand(id: string | number): MenuCommand | null {
  if (!CONTEXT_MENU.some((entry) => entry.id === id)) return null;
  if (id === "fill" || id === "generate" || id === "toggle-site") return { command: id };
  if (id === "field:none") return { command: "correct", kind: null };
  if (id === "field:reset") return { command: "correct" };
  const correction = CORRECTIONS.find(([kind]) => id === `field:${kind}`);
  return correction === undefined ? null : { command: "correct", kind: correction[0] };
}

/** Whether a result needs the user's attention. Everything that was asked for went in otherwise. */
export const isPartial = ({
  skipped,
  failed,
}: {
  skipped: readonly object[];
  failed: readonly object[];
}) => skipped.length + failed.length > 0;

const LABELS: Readonly<Record<FieldKind, string>> = {
  ...{ username: "username", email: "email address", phone: "phone number" },
  ...{ currentPassword: "password", newPassword: "new password", totp: "one-time code" },
  ...{ confirmPassword: "repeated password", cardholder: "name on card" },
  ...{ cardNumber: "card number", cardExpMonth: "expiry month", cardExpYear: "expiry year" },
  ...{ cardExpCombined: "expiry date", cardCvv: "security code", givenName: "first name" },
  ...{ familyName: "last name", fullName: "name", company: "company" },
  ...{ addressLine1: "address", addressLine2: "second address line", city: "city" },
  ...{ region: "region", postalCode: "postal code", country: "country" },
  ...{ nationalId: "national ID", apiKey: "API key", apiSecret: "API secret" },
};
/** How to call a part of an item in a sentence. */
export const partLabel = (part: Part): string =>
  part.startsWith("custom:") ? `“${part.slice("custom:".length)}”` : LABELS[part as FieldKind];
