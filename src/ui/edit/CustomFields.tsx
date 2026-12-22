import { createSignal, Index, type JSX, Show } from "solid-js";
import { Checkbox, IconButton, SecretInput, Select, TextField } from "../controls.tsx";
import { t } from "../i18n.ts";
import { type Data, textOf } from "./draft.ts";

// The custom fields of an item. The list is the item's own `fields`, next to `data`.

export interface CustomFieldsProps {
  readonly fields: readonly Data[];
  readonly onChange: (fields: readonly Data[]) => void;
}

// Built when the form is shown, because the texts are loaded after the module.
const kindOptions = (): readonly (readonly [string, string])[] => [
  ["text", t("edit.kind.text")],
  ["hidden", t("edit.kind.hidden")],
  ["boolean", t("edit.kind.boolean")],
];

const kindOf = (field: Data): string => {
  const kind = field["kind"];
  return typeof kind === "string" ? kind : "";
};

/** The three kinds that the form can edit. A linked or newer kind is only kept. */
const isKnown = (kind: string): boolean =>
  kind === "text" || kind === "hidden" || kind === "boolean";
/** Nothing was entered. Of other kinds, the form cannot tell. */
export const isEmptyField = (field: Data): boolean =>
  isKnown(kindOf(field)) && `${textOf(field, "name")}${textOf(field, "value")}`.trim() === "";

export function CustomFields(props: CustomFieldsProps): JSX.Element {
  // Which hidden values are shown, by their place in the list.
  const [shown, setShown] = createSignal<ReadonlySet<number>>(new Set());

  /** A change of one field; every other key of it is copied along. */
  function changeField(index: number, patch: Data): void {
    const list = [...props.fields];
    const field = list[index];
    if (field === undefined) return;
    list[index] = { ...field, ...patch };
    props.onChange(list);
  }

  function changeKind(index: number, kind: string): void {
    const field = props.fields[index];
    if (field === undefined) return;
    // A yes-or-no field has no text, and a text field has no yes or no.
    const value = kind === "boolean" ? "false" : kindOf(field) === "boolean" ? "" : field["value"];
    changeField(index, { kind, value });
  }

  function removeField(index: number): void {
    // The places move up, and the next hidden value must not be shown for that.
    setShown(new Set<number>());
    props.onChange(props.fields.filter((_, at) => at !== index));
  }

  function toggleShown(index: number): void {
    const next = new Set(shown());
    if (next.has(index)) next.delete(index);
    else next.add(index);
    setShown(next);
  }

  return (
    <>
      <h2 class="label">{t("edit.customFields")}</h2>
      <Index each={props.fields}>
        {(field, index) => (
          <div class="website">
            <TextField
              label={t("edit.fieldName")}
              value={textOf(field(), "name")}
              onInput={(value) => changeField(index, { name: value })}
            />
            <Show when={isKnown(kindOf(field()))}>
              <Select
                label={t("edit.fieldKind")}
                value={kindOf(field())}
                options={kindOptions()}
                onChange={(value) => changeKind(index, value)}
              />
              <Show when={kindOf(field()) === "text"}>
                <TextField
                  label={t("edit.fieldValue")}
                  value={textOf(field(), "value")}
                  onInput={(value) => changeField(index, { value })}
                />
              </Show>
              <Show when={kindOf(field()) === "hidden"}>
                <SecretInput
                  label={t("edit.fieldValue")}
                  value={textOf(field(), "value")}
                  onInput={(value) => changeField(index, { value })}
                  isShown={shown().has(index)}
                  onToggle={() => toggleShown(index)}
                />
              </Show>
              <Show when={kindOf(field()) === "boolean"}>
                <Checkbox
                  label={t("edit.fieldValue")}
                  checked={textOf(field(), "value") === "true"}
                  onChange={(checked) => changeField(index, { value: checked ? "true" : "false" })}
                />
              </Show>
            </Show>
            <IconButton
              icon="action.close"
              label={t("edit.remove", {
                name: textOf(field(), "name") || t("item.type.customField"),
              })}
              onClick={() => removeField(index)}
            />
          </div>
        )}
      </Index>
      <button
        type="button"
        class="button"
        onClick={() => props.onChange([...props.fields, { name: "", kind: "text", value: "" }])}
      >
        {t("edit.addField")}
      </button>
    </>
  );
}
