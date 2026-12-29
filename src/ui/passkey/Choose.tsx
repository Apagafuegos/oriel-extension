import { createSignal, For, type JSX, Show } from "solid-js";
import type { PasskeyOption, PasskeyQuestion } from "@/src/protocol/messages.ts";
import { t } from "../i18n.ts";
import { ShowAll } from "../ShowAll.tsx";

export interface ChooseProps {
  readonly question: PasskeyQuestion;
  readonly isArmed: boolean;
  readonly isBusy: boolean;
  readonly error: string | null;
  readonly onChoose: (optionId: string) => void;
  readonly onAcknowledge: () => void;
  readonly onNative: () => void;
  readonly onCancel: () => void;
}

const optionText = (option: PasskeyOption): string =>
  option.username === "" ? option.name : `${option.name} (${option.username})`;

/** What a site asks before it gets a passkey, or is told that the vault has one. */
export function Choose(props: ChooseProps): JSX.Element {
  const [isAll, setAll] = createSignal(false);
  const options = () => props.question.options.filter((it) => isAll() || !it.hidden);
  const hidden = () => props.question.options.length - options().length;
  const exists = () => props.question.passkey === "exists";
  const isBlocked = () => !props.isArmed || props.isBusy;
  const pick = (optionId: string) => (event: MouseEvent) => {
    // The second click of a double click may have been meant for what was here before.
    if (event.isTrusted && event.detail < 2) props.onChoose(optionId);
  };
  const ack = (event: MouseEvent) => {
    if (event.isTrusted) props.onAcknowledge();
  };
  return (
    <>
      <h1>{exists() ? t("passkey.exists") : t("passkey.get")}</h1>
      <strong class="site">{props.question.site}</strong>
      <Show when={props.question.topOrigin}>
        {(origin) => <p>{t("passkey.within", { site: new URL(origin()).host })}</p>}
      </Show>
      <Show when={exists()}>
        <p>{t("passkey.existsHint")}</p>
        <ul>
          <For each={props.question.options}>{(option) => <li>{optionText(option)}</li>}</For>
        </ul>
      </Show>
      <Show when={!exists()}>
        <For each={options()}>
          {(option) => (
            <button
              type="button"
              class="button"
              disabled={isBlocked()}
              onClick={pick(option.optionId)}
            >
              {optionText(option)}
            </button>
          )}
        </For>
        <Show when={hidden() > 0}>
          <ShowAll hidden={hidden()} onShowAll={() => setAll(true)} />
        </Show>
      </Show>
      <p class="error" role="alert">
        {props.error}
      </p>
      <div class="actions">
        <Show when={exists()}>
          <button type="button" class="button" disabled={isBlocked()} onClick={ack}>
            {t("action.continue")}
          </button>
        </Show>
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
