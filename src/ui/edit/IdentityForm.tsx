import { createSignal, For, type JSX } from "solid-js";
import { SecretInput, TextField } from "../controls.tsx";
import { t } from "../i18n.ts";
import { type PartProps, textOf, toValue } from "./draft.ts";

// The identity part: a person's name, contact details and papers. Most of it is plain text.

export function IdentityForm(props: PartProps): JSX.Element {
  const [shown, setShown] = createSignal<ReadonlySet<string>>(new Set());
  const toggle = (key: string): void => {
    const next = new Set(shown());
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setShown(next);
  };

  const fields: readonly (readonly [string, string])[] = [
    ["title", t("field.title")],
    ["first_name", t("field.first_name")],
    ["middle_name", t("field.middle_name")],
    ["last_name", t("field.last_name")],
    ["username", t("field.username")],
    ["company", t("field.company")],
    ["email", t("field.email")],
    ["phone", t("field.phone")],
    ["address1", t("field.address1")],
    ["address2", t("field.address2")],
    ["address3", t("field.address3")],
    ["city", t("field.city")],
    ["state", t("field.state")],
    ["postal_code", t("field.postal_code")],
    ["country", t("field.country")],
  ];
  const secrets: readonly (readonly [string, string])[] = [
    ["ssn", t("field.ssn")],
    ["passport_number", t("field.passport_number")],
    ["license_number", t("field.license_number")],
  ];

  return (
    <>
      <For each={fields}>
        {([key, label]) => (
          <TextField
            label={label}
            value={textOf(props.data, key)}
            onInput={(value) => props.onChange({ [key]: toValue(value) })}
          />
        )}
      </For>
      <For each={secrets}>
        {([key, label]) => (
          <SecretInput
            label={label}
            value={textOf(props.data, key)}
            onInput={(value) => props.onChange({ [key]: toValue(value) })}
            isShown={shown().has(key)}
            onToggle={() => toggle(key)}
          />
        )}
      </For>
    </>
  );
}
