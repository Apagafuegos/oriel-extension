import type { Part } from "@/src/protocol/kinds.ts";
import { type FieldFormat, formatExpiry, formatMonth, formatYear, parseExpiry } from "./card.ts";
import { formatCountry, formatPhone } from "./identity.ts";

/** Turns a saved value into what one field takes. Credentials always stay exactly as saved. */
export function formatValue(value: string, field: FieldFormat & { readonly kind: Part }): string {
  switch (field.kind) {
    case "cardExpCombined": {
      const expiry = parseExpiry(value);
      return expiry === null ? value : formatExpiry(expiry, field);
    }
    case "cardExpMonth":
      return /^\d{1,2}$/.test(value) ? formatMonth(Number(value), field) : value;
    case "cardExpYear":
      return /^(?:\d{2}|\d{4})$/.test(value)
        ? formatYear(value.length === 2 ? 2000 + Number(value) : Number(value), field)
        : value;
    case "cardNumber":
      return value.replace(/[\s-]/g, "");
    case "country":
      return formatCountry(value, field);
    case "phone":
      return formatPhone(value, field);
    default:
      return value;
  }
}
