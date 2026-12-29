import { createSignal, createUniqueId, For, type JSX, Show } from "solid-js";
import type { PasskeyOption, PasskeyQuestion } from "@/src/protocol/messages.ts";
import { t } from "../i18n.ts";

export interface CreateProps {
  readonly question: PasskeyQuestion;
  readonly isArmed: boolean;
  readonly isBusy: boolean;
  readonly error: string | null;
  readonly onChoose: (optionId: string) => void;
  readonly onNative: () => void;
  readonly onCancel: () => void;
}

const optionText = (option: PasskeyOption): string => {
  if (option.kind === "new-login") return t("passkey.newLogin");
  return option.username === "" ? option.name : `${option.name} (${option.username})`;
};

const accountText = (it: { readonly name: string; readonly displayName: string }): string =>
  it.displayName !== "" && it.displayName !== it.name ? `${it.name} (${it.displayName})` : it.name;

/** Where a new passkey is stored. The user picks one of the site's options. */
export function Create(props: CreateProps): JSX.Element {
  const id = createUniqueId();
  const [selected, setSelected] = createSignal(
    props.question.suggested ?? props.question.options[0]?.optionId ?? "",
  );
  const options = () => props.question.options.filter((it) => !it.hidden);
  /** Without the tags of this browser. */
  const others = () => props.question.options.filter((it) => it.hidden);
  const isBlocked = () => !props.isArmed || props.isBusy;
  const save = (event: MouseEvent) => {
    if (event.isTrusted) props.onChoose(selected());
  };
  const onChange = (event: Event) => setSelected((event.target as HTMLSelectElement).value);
  return (
    <>
      <h1>{t("passkey.create")}</h1>
      <strong class="site">{props.question.site}</strong>
      <Show when={props.question.topOrigin}>
        {(origin) => <p>{t("passkey.within", { site: new URL(origin()).host })}</p>}
      </Show>
      <Show when={props.question.account}>
        {(it) => (
          <dl>
            <dt>{t("passkey.account")}</dt>
            <dd>{accountText(it())}</dd>
          </dl>
        )}
      </Show>
      <label class="label" for={id}>
        {t("passkey.saveIn")}
      </label>
      <select class="input" id={id} value={selected()} onChange={onChange}>
        <For each={options()}>
          {(option) => <option value={option.optionId}>{optionText(option)}</option>}
        </For>
        <Show when={others().length > 0}>
          <optgroup label={t("tags.other")}>
            <For each={others()}>
              {(option) => <option value={option.optionId}>{optionText(option)}</option>}
            </For>
          </optgroup>
        </Show>
      </select>
      <p class="error" role="alert">
        {props.error}
      </p>
      <div class="actions">
        <button type="button" class="button primary" disabled={isBlocked()} onClick={save}>
          {t("action.save")}
        </button>
        <button type="button" class="button" disabled={props.isBusy} onClick={props.onNative}>
          {t("passkey.another")}
        </button>
        <button type="button" class="button" disabled={props.isBusy} onClick={props.onCancel}>
          {t("action.cancel")}
        </button>
      </div>
    </>
  );
}
