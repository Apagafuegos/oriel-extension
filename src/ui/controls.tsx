import { createUniqueId, For, type JSX, Show } from "solid-js";
import { Icon, type IconName } from "./Icon.tsx";
import { t } from "./i18n.ts";

// The controls of all forms. Each one belongs to its label, and reports a change with the value.

export interface TextFieldProps {
  readonly label: string;
  readonly value: string;
  readonly onInput: (value: string) => void;
  readonly type?: "text" | "password" | "email" | "url" | "number" | "tel";
  readonly maxLength?: number;
  readonly min?: number;
  readonly max?: number;
  /** Browsers and other extensions must not fill or save the vault's own forms. */
  readonly autocomplete?: string;
  /** What is wrong with the value. */
  readonly error?: string | null | undefined;
  readonly hint?: string;
  /** Several lines. */
  readonly multiline?: boolean;
  readonly ref?: (field: HTMLInputElement | HTMLTextAreaElement) => void;
  /** Buttons at the end of the field. */
  readonly children?: JSX.Element;
}
export function TextField(props: TextFieldProps) {
  const id = createUniqueId();
  const common = () => ({
    id,
    class: "input",
    value: props.value,
    maxLength: props.maxLength ?? (props.multiline ? 100_000 : 10_000),
    autocomplete: props.autocomplete ?? "off",
    spellcheck: false,
    "aria-invalid": props.error ? true : undefined,
    "aria-describedby": props.error || props.hint ? `${id}-note` : undefined,
  });
  return (
    <div class="field">
      <label class="label" for={id}>
        {props.label}
      </label>
      <div class="field-row">
        <Show
          when={props.multiline}
          fallback={
            <input
              {...common()}
              ref={(it) => props.ref?.(it)}
              type={props.type ?? "text"}
              min={props.min}
              max={props.max}
              onInput={(event) => props.onInput(event.currentTarget.value)}
            />
          }
        >
          <textarea
            {...common()}
            ref={(it) => props.ref?.(it)}
            rows={4}
            onInput={(event) => props.onInput(event.currentTarget.value)}
          />
        </Show>
        {props.children}
      </div>
      <Show when={props.error || props.hint}>
        {(note) => (
          <p id={`${id}-note`} class={props.error ? "error note-text" : "note-text"}>
            {note()}
          </p>
        )}
      </Show>
    </div>
  );
}

/** For passwords and other secrets: hidden until the user wants to see it. */
export function SecretInput(
  props: Omit<TextFieldProps, "type" | "multiline"> & {
    readonly isShown: boolean;
    readonly onToggle: () => void;
  },
) {
  return (
    <TextField
      {...props}
      type={props.isShown ? "text" : "password"}
      autocomplete={props.autocomplete ?? "new-password"}
    >
      <IconButton
        icon={props.isShown ? "action.conceal" : "action.reveal"}
        label={`${props.isShown ? t("action.conceal") : t("action.reveal")}: ${props.label}`}
        onClick={() => props.onToggle()}
      />
      {props.children}
    </TextField>
  );
}

export interface SelectProps<T extends string> {
  readonly label: string;
  readonly value: T;
  readonly options: readonly (readonly [value: T, text: string])[];
  readonly onChange: (value: T) => void;
}
export function Select<T extends string>(props: SelectProps<T>) {
  const id = createUniqueId();
  return (
    <div class="field">
      <label class="label" for={id}>
        {props.label}
      </label>
      <select
        id={id}
        class="input"
        onChange={(event) => props.onChange(event.currentTarget.value as T)}
      >
        <For each={props.options}>
          {([value, text]) => (
            <option value={value} selected={value === props.value}>
              {text}
            </option>
          )}
        </For>
      </select>
    </div>
  );
}

export interface CheckboxProps {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled?: boolean;
}
export function Checkbox(props: CheckboxProps) {
  return (
    <label class="check">
      <input
        type="checkbox"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.currentTarget.checked)}
      />
      <span>{props.label}</span>
    </label>
  );
}

export function IconButton(props: {
  readonly icon: IconName;
  readonly label: string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
}) {
  return (
    <button
      type="button"
      class="icon-button"
      aria-label={props.label}
      title={props.label}
      disabled={props.disabled}
      onClick={() => props.onClick()}
    >
      <Icon name={props.icon} />
    </button>
  );
}

/** Title of a view that was opened from another one. */
export function ViewHeader(props: {
  readonly title: string;
  readonly onBack: () => void;
  /** Buttons at the end. */
  readonly children?: JSX.Element;
}) {
  return (
    <div class="view-header">
      <IconButton icon="action.back" label={t("item.back")} onClick={() => props.onBack()} />
      <h1 class="view-title">{props.title}</h1>
      {props.children}
    </div>
  );
}

/** Asks in place, before something that cannot be taken back. */
export function Confirm(props: {
  readonly question: string;
  readonly action: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  return (
    <div class="confirm" role="alertdialog" aria-label={props.question}>
      <p>{props.question}</p>
      <div class="actions">
        <button
          type="button"
          class="button"
          ref={(it) => queueMicrotask(() => it.focus())}
          onClick={() => props.onCancel()}
        >
          {t("action.cancel")}
        </button>
        <button type="button" class="button danger" onClick={() => props.onConfirm()}>
          {props.action}
        </button>
      </div>
    </div>
  );
}
