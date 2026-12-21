import { customPart } from "@/src/engine/custom-fields.ts";
import type { Part } from "@/src/protocol/kinds.ts";

export interface TestItem {
  readonly name: string;
  readonly purpose: "login" | "card" | "identity";
  readonly hosts?: readonly string[];
  readonly values: Partial<Record<Part, string>>;
  readonly guarded?: readonly Part[];
  /** Has one-time codes. */
  readonly hasCode?: boolean;
}

/** A custom field that the user has called "Customer number". */
const CUSTOMER = customPart("Customer number") as Part;

/** The vault of the end-to-end tests. Tests can add to it. */
export const createItems = (): Record<string, TestItem> => ({
  login: {
    ...{ name: "Shop", purpose: "login", hosts: ["shop.pk.test"] },
    values: { username: "jane", currentPassword: "canary-password" },
  },
  steps: {
    ...{ name: "Steps", purpose: "login", hosts: ["steps.pk.test", "id.pk.test"] },
    values: { username: "jane", currentPassword: "canary-password", [CUSTOMER]: "4711" },
    hasCode: true,
  },
  first: {
    ...{ name: "First", purpose: "login", hosts: ["two.pk.test"] },
    values: { username: "first", currentPassword: "canary-first" },
  },
  second: {
    ...{ name: "Second", purpose: "login", hosts: ["two.pk.test"] },
    values: { username: "second", currentPassword: "canary-second" },
  },
  guarded: {
    ...{ name: "Guarded", purpose: "login", hosts: ["guarded.pk.test"] },
    values: { username: "jane", currentPassword: "canary-guarded" },
    guarded: ["currentPassword"],
  },
  card: {
    ...{ name: "Visa", purpose: "card" },
    values: {
      ...{ cardholder: "Jane Doe", cardNumber: "4111111111111111" },
      ...{ cardExpMonth: "12", cardExpYear: "2030", cardExpCombined: "2030-12", cardCvv: "123" },
    },
  },
});
