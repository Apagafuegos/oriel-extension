import type { FieldKind } from "@/src/protocol/kinds.ts";

export interface TestItem {
  readonly purpose: "login" | "card";
  readonly kinds: readonly FieldKind[];
  readonly hosts?: readonly string[];
  readonly values: Partial<Record<FieldKind, string>>;
}

/** The vault of the end-to-end tests. */
export const ITEMS: Readonly<Record<string, TestItem>> = {
  login: {
    purpose: "login",
    kinds: ["username", "currentPassword"],
    hosts: ["shop.pk.test"],
    values: { username: "jane", currentPassword: "canary-password" },
  },
};
