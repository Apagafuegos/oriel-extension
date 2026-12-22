import { createEffect, createSignal, For, type JSX, on, onCleanup, Show } from "solid-js";
import { t } from "../i18n.ts";

// Shows the words that both applications display, and lets the user say whether they match.

export interface PairingProps {
  /** Five words, joined with hyphens. */
  readonly words: string;
  /** The user has confirmed here, and the desktop app is still missing. */
  readonly isConfirmed: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

/** The time the user has to read the words before confirming them. */
const READ_MILLISECONDS = 1500;

export function Pairing(props: PairingProps): JSX.Element {
  const [isReady, setReady] = createSignal(false);

  // New words have to be read again, so the delay starts over.
  createEffect(
    on(
      () => props.words,
      () => {
        setReady(false);
        const timer = setTimeout(() => setReady(true), READ_MILLISECONDS);
        onCleanup(() => clearTimeout(timer));
      },
    ),
  );

  // Only a real click may confirm: a script must not pair the desktop app on its own.
  const confirm = (event: MouseEvent): void => {
    if (event.isTrusted) props.onConfirm();
  };

  return (
    <>
      <h3>{t("desktop.compare")}</h3>
      <ol class="words">
        <For each={props.words.split("-")}>{(word) => <li>{word}</li>}</For>
      </ol>
      <Show
        when={props.isConfirmed}
        fallback={
          <>
            <p>{t("desktop.compareHint")}</p>
            <div>
              {/* "Different" comes first, so that nobody confirms out of habit. */}
              <button type="button" class="button" onClick={props.onCancel}>
                {t("desktop.different")}
              </button>
              <button type="button" class="button" disabled={!isReady()} onClick={confirm}>
                {t("desktop.same")}
              </button>
            </div>
          </>
        }
      >
        <p role="status">{t("desktop.waiting")}</p>
        <button type="button" class="button" onClick={props.onCancel}>
          {t("action.cancel")}
        </button>
      </Show>
    </>
  );
}
