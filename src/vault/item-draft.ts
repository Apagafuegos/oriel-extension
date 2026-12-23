import { ProtocolError } from "@/src/protocol/errors.ts";
import type { VaultItem } from "./item-fields.ts";

// What the pages of the extension may edit. Passkeys, the keys of attachments and earlier passwords
// stay in the background, which puts them back when the item is saved.

type Json = Readonly<Record<string, unknown>>;
type Login = Json & { readonly password?: string | null; readonly passkeys?: unknown };
interface Whole extends Json {
  readonly item_version: number;
  readonly created_at: number;
  readonly reprompt?: boolean;
  readonly password_history?: readonly Json[];
  readonly attachments?: readonly Json[];
  readonly data: Json & { readonly login?: Login };
}

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
/** Leaves out what is not set, because `oriel-domain` tells an empty list from a missing one. */
const present = (values: Json): Json =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));

export function toDraft(item: VaultItem): string {
  const whole = item as unknown as Whole;
  const { password_history: _, attachments: __, ...rest } = whole;
  if (whole.data.login === undefined) return JSON.stringify(rest);
  const { passkeys: ___, ...login } = whole.data.login;
  return JSON.stringify({ ...rest, data: { login } });
}

function parse(draft: string): Json & { readonly data: Json } {
  let value: unknown;
  try {
    value = JSON.parse(draft);
  } catch {
    // The error may quote the item.
  }
  if (!isObject(value) || !isObject(value["data"])) throw new ProtocolError("Malformed");
  return value as Json & { readonly data: Json };
}

/**
 * The item to store: the draft with everything that it does not decide. `isConfirmed` tells whether
 * the user has confirmed who they are, which an item with `reprompt` needs.
 */
export function fromDraft(
  draft: string,
  before: string | null,
  now: number,
  isConfirmed: boolean,
): string {
  const edited = parse(draft);
  const previous = before === null ? null : (JSON.parse(before) as Whole);
  // Or anybody could turn the protection off.
  if (previous?.reprompt === true && !isConfirmed) throw new ProtocolError("ConfirmationNeeded");
  const kinds = Object.keys(edited.data);
  if (previous !== null && kinds.join() !== Object.keys(previous.data).join()) {
    throw new ProtocolError("Malformed");
  }
  const old = previous?.data.login;
  const login = edited.data["login"] as Login | undefined;
  const isChanged = login !== undefined && (login.password ?? "") !== (old?.password ?? "");
  const replaced = isChanged && old?.password ? [{ password: old.password, replaced_at: now }] : [];
  const history = [...replaced, ...(previous?.password_history ?? [])];
  return JSON.stringify({
    ...edited,
    ...{ schema_version: previous?.["schema_version"] ?? 1, updated_at: now },
    item_version: (previous?.item_version ?? 0) + 1,
    created_at: previous?.created_at ?? now,
    password_history: history,
    attachments: previous?.attachments ?? [],
    data:
      login === undefined
        ? edited.data
        : {
            login: {
              ...login,
              ...present({ passkeys: old?.passkeys }),
              ...(isChanged ? { password_changed_at: now } : {}),
            },
          },
  });
}
