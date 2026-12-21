import { createSignal, onCleanup, Show } from "solid-js";
import type { ConfirmQuestion } from "@/src/protocol/messages.ts";

/** A click or key that was meant for the page must not answer. */
export const ARM_MS = 500;

export interface AppProps {
  /** `null` when the question is no longer open. */
  readonly question: ConfirmQuestion | null;
  readonly onAnswer: (allow: boolean) => void;
}

const hostOf = (origin: string) => {
  const { protocol, host } = new URL(origin);
  return protocol === "https:" ? host : `${protocol}//${host}`;
};

/** Asks before a value goes somewhere unusual. No is the easier answer. */
export function App(props: AppProps) {
  const [isArmed, setArmed] = createSignal(false);
  const timer = setTimeout(() => setArmed(true), ARM_MS);
  onCleanup(() => clearTimeout(timer));
  return (
    <main class="confirm">
      <Show
        when={props.question}
        fallback={
          <>
            <h1>Nothing to decide</h1>
            <p>This question is no longer open. You can close this window.</p>
          </>
        }
      >
        {(question) => (
          <>
            <Show
              when={question().reasons.includes("cross-site")}
              fallback={<h1>Fill on a page that is not secure?</h1>}
            >
              <h1>Fill a form of another site?</h1>
              <p>
                You are on <strong class="site">{hostOf(question().topOrigin)}</strong>
              </p>
              <p>
                The form in it belongs to <strong class="site">{hostOf(question().origin)}</strong>
              </p>
              <p>Only continue if you expect to give your data to both.</p>
            </Show>
            <Show when={question().reasons.includes("insecure")}>
              <p>
                <strong class="site">{hostOf(question().origin)}</strong> does not encrypt what you
                send. Others on the network can read it.
              </p>
            </Show>
            <div class="actions">
              <button
                type="button"
                class="button primary"
                autofocus
                onClick={() => props.onAnswer(false)}
              >
                Do not fill
              </button>
              <button
                type="button"
                class="button"
                disabled={!isArmed()}
                onClick={(event) => {
                  if (event.isTrusted) props.onAnswer(true);
                }}
              >
                Fill anyway
              </button>
            </div>
          </>
        )}
      </Show>
    </main>
  );
}
