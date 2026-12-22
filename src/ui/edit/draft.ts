// The JSON of an item in the form. Keys that a form does not know have to survive, so it only ever
// copies and changes.

export type Data = Readonly<Record<string, unknown>>;
export interface Draft extends Data {
  readonly name: string;
  readonly notes?: string | null;
  readonly folder_id?: string | null;
  readonly reprompt?: boolean;
  /** Exactly one key: `login`, `payment_card`, `identity` and so on. */
  readonly data: Readonly<Record<string, Data>>;
}
/** What the form of one item type gets. */
export interface PartProps {
  readonly data: Data;
  /** Gets only the changed keys. */
  readonly onChange: (change: Data) => void;
}

export const isObject = (value: unknown): value is Data =>
  typeof value === "object" && value !== null && !Array.isArray(value);
/** A list of objects in an item. */
export function listOf(data: Data, key: string): readonly Data[] {
  const value = data[key];
  return Array.isArray(value) ? value.filter(isObject) : [];
}
/** For a field. Empty when the value is missing. */
export function textOf(data: Data, key: string): string {
  const value = data[key];
  return typeof value === "string" ? value : "";
}
/** For the item. Empty means that it is not set. */
export const toValue = (text: string): string | null => (text === "" ? null : text);
