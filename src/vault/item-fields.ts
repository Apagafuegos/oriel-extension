import { customPart } from "@/src/engine/custom-fields.ts";
import type { Part } from "@/src/protocol/kinds.ts";
import type { ItemField } from "@/src/protocol/messages.ts";

// Reads decrypted items: which of their values go into forms, and what the item view shows. Only
// the background sees these objects.

type Text = string | null | undefined;
type Group<K extends string> = { readonly [Name in K]?: Text };

/** The parts of a `VaultItem` of `oriel-domain` that matter here. Everything else is kept as it is. */
export interface VaultItem {
  readonly item_version: number;
  readonly name: string;
  readonly notes?: Text;
  readonly folder_id?: Text;
  readonly tags?: readonly string[];
  readonly reprompt?: boolean;
  readonly fields?: readonly {
    readonly name?: Text;
    readonly kind: string;
    readonly value?: Text;
  }[];
  readonly password_history?: readonly object[];
  readonly data: {
    readonly login?: Group<"username" | "password" | "totp"> & {
      readonly uris?: readonly LoginUri[];
      readonly passkeys?: readonly { readonly credential_id: string }[];
    };
    readonly api_key?: Group<"service" | "key" | "secret" | "endpoint"> & {
      readonly bound_domains?: readonly string[];
    };
    readonly payment_card?: Group<
      "cardholder_name" | "brand" | "number" | "exp_month" | "exp_year" | "security_code"
    >;
    readonly identity?: Group<(typeof IDENTITY)[number]>;
    readonly ssh_key?: Group<"public_key" | "fingerprint" | "private_key" | "passphrase">;
  };
}
export interface LoginUri {
  readonly uri: string;
  readonly match_rule?: string;
}

const IDENTITY = [
  ...(["title", "first_name", "middle_name", "last_name", "username", "company"] as const),
  ...(["email", "phone", "address1", "address2", "address3", "city", "state"] as const),
  ...(["postal_code", "country", "ssn", "passport_number", "license_number"] as const),
] as const;
/** The order in which an item is shown. */
const SHOWN: Readonly<Record<string, readonly string[]>> = {
  login: ["username", "password", "totp"],
  api_key: ["service", "key", "secret", "endpoint"],
  payment_card: [
    ...["cardholder_name", "brand", "number", "exp_month", "exp_year", "security_code"],
  ],
  identity: IDENTITY,
  ssh_key: ["fingerprint", "public_key", "private_key", "passphrase"],
};
/** What `oriel-domain` keeps as a secret. */
const SECRETS = new Set([
  ...["password", "totp", "key", "secret", "number", "security_code"],
  ...["ssn", "passport_number", "license_number", "private_key", "passphrase"],
]);

/** The field whose value is a code that changes, and not the saved seed. */
export const TOTP_FIELD = "/data/login/totp";

const joined = (...texts: Text[]) => texts.filter((it) => it).join(" ");
const twoDigits = (text: string) => text.trim().padStart(2, "0");
const fullYear = (text: string) => (text.trim().length === 2 ? `20${text.trim()}` : text.trim());

/** Every value of an item that can go into a form. The one-time code is an empty text here. */
export function partsOf({ data, fields = [] }: VaultItem): Map<Part, string> {
  const { login, api_key: key, payment_card: card, identity } = data;
  const month = card?.exp_month;
  const year = card?.exp_year;
  const values: readonly (readonly [Part, Text])[] = [
    ...([["username", login?.username || identity?.username] as const] as const),
    ["currentPassword", login?.password],
    ["apiKey", key?.key],
    ["apiSecret", key?.secret],
    ["cardholder", card?.cardholder_name],
    ["cardNumber", card?.number],
    ["cardExpMonth", month],
    ["cardExpYear", year],
    ["cardExpCombined", month && year ? `${fullYear(year)}-${twoDigits(month)}` : null],
    ["cardCvv", card?.security_code],
    ["givenName", identity?.first_name],
    ["familyName", identity?.last_name],
    ["fullName", joined(identity?.first_name, identity?.middle_name, identity?.last_name)],
    ["company", identity?.company],
    ["email", identity?.email],
    ["phone", identity?.phone],
    ["addressLine1", identity?.address1],
    ["addressLine2", joined(identity?.address2, identity?.address3)],
    ["city", identity?.city],
    ["region", identity?.state],
    ["postalCode", identity?.postal_code],
    ["country", identity?.country],
    ["nationalId", identity?.ssn],
  ];
  const parts = new Map<Part, string>();
  for (const [part, value] of values) if (value) parts.set(part, value);
  if (login?.totp) parts.set("totp", "");
  for (const { name, kind, value } of fields) {
    const part = name && (kind === "text" || kind === "hidden") ? customPart(name) : null;
    // With two fields of the same name, nobody knows which one a page means. The first one wins.
    if (part !== null && value && !parts.has(part)) parts.set(part, value);
  }
  return parts;
}

const SECRET_PARTS: readonly Part[] = [
  ...(["currentPassword", "totp", "apiKey", "apiSecret", "cardNumber"] as const),
  ...(["cardCvv", "nationalId"] as const),
];
/** The parts that need the user to confirm who they are, if the item asks for that. */
export function guardedParts(item: VaultItem): Part[] {
  if (item.reprompt !== true) return [];
  const hidden = (item.fields ?? []).flatMap(({ name, kind }) =>
    kind === "hidden" && name ? [customPart(name)] : [],
  );
  return [...partsOf(item).keys()].filter(
    (part) => SECRET_PARTS.includes(part) || hidden.includes(part),
  );
}

/** Everything that the item view shows, with the values of secrets, which stay in the background. */
export function fieldsOf(item: VaultItem): (ItemField & { readonly value: string })[] {
  const fields: (ItemField & { readonly value: string })[] = [];
  const add = (field: string, label: string, value: Text, secret: boolean) => {
    if (value) fields.push({ field, label, value, secret } as (typeof fields)[number]);
  };
  for (const [kind, names] of Object.entries(SHOWN)) {
    const values = (item.data as Readonly<Record<string, Group<string>>>)[kind];
    for (const name of names) {
      add(`/data/${kind}/${name}`, name, values?.[name], SECRETS.has(name));
    }
  }
  (item.data.login?.uris ?? []).forEach(({ uri }, at) => {
    add(`/data/login/uris/${at}/uri`, "uri", uri, false);
  });
  (item.fields ?? []).forEach(({ name, kind, value }, at) => {
    // A linked field has no value of its own.
    if (kind !== "linked")
      add(`/fields/${at}/value`, name ?? "", value, kind !== "text" && kind !== "boolean");
  });
  add("/notes", "notes", item.notes, true);
  return fields;
}
