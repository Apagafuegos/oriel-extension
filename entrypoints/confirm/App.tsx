import { createSignal, onCleanup, Show } from "solid-js";
import type { ConfirmQuestion, ItemQuestion, Proof } from "@/src/protocol/messages.ts";
import { ConfirmPassword } from "@/src/ui/ConfirmPassword.tsx";
import { t } from "@/src/ui/i18n.ts";

/** A click or key that was meant for the page must not answer. */
export const ARM_MS = 500;

export interface AppProps {
  /** `null` when the question is no longer open. */
  readonly question: ConfirmQuestion | ItemQuestion | null;
  readonly onAnswer: (allow: boolean) => void;
  readonly onPassword: (password: string) => Promise<Proof>;
}

const hostOf = (origin: string) => {
  const { protocol, host } = new URL(origin);
  return protocol === "https:" ? host : `${protocol}//${host}`;
};

export function App(props: AppProps) {
  const site = () => (props.question && "reasons" in props.question ? props.question : null);
  const item = () => (props.question && "item" in props.question ? props.question : null);
  return (
    <main class="question">
      <Show when={props.question === null}>
        <h1>Nothing to decide</h1>
        <p>This question is no longer open. You can close this window.</p>
      </Show>
      <Show when={site()}>
        {(question) => <SiteQuestion question={question()} onAnswer={props.onAnswer} />}
      </Show>
      <Show when={item()}>
        {(question) => (
          <>
            <h1>{t("item.confirm")}</h1>
            <strong class="site">{question().item}</strong>
            <ConfirmPassword
              hint={t("item.protected")}
              onSubmit={props.onPassword}
              // The background closes this window.
              onConfirmed={() => {}}
              onCancel={() => props.onAnswer(false)}
            />
          </>
        )}
      </Show>
    </main>
  );
}

/** Asks before a value goes somewhere unusual. No is the easier answer. */
function SiteQuestion(props: {
  readonly question: ConfirmQuestion;
  readonly onAnswer: (allow: boolean) => void;
}) {
  const [isArmed, setArmed] = createSignal(false);
  const timer = setTimeout(() => setArmed(true), ARM_MS);
  onCleanup(() => clearTimeout(timer));
  return (
    <>
      <Show
        when={props.question.reasons.includes("cross-site")}
        fallback={<h1>Fill on a page that is not secure?</h1>}
      >
        <h1>Fill a form of another site?</h1>
        <p>
          You are on <strong class="site">{hostOf(props.question.topOrigin)}</strong>
        </p>
        <p>
          The form in it belongs to <strong class="site">{hostOf(props.question.origin)}</strong>
        </p>
        <p>Only continue if you expect to give your data to both.</p>
      </Show>
      <Show when={props.question.reasons.includes("insecure")}>
        <p>
          <strong class="site">{hostOf(props.question.origin)}</strong> does not encrypt what you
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
  );
}
