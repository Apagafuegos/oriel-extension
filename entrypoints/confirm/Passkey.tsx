import { createSignal, Match, onCleanup, Switch } from "solid-js";
import type { PasskeyQuestion } from "@/src/protocol/messages.ts";
import type { Client } from "@/src/ui/client.ts";
import { t } from "@/src/ui/i18n.ts";
import { Choose } from "@/src/ui/passkey/Choose.tsx";
import { Create } from "@/src/ui/passkey/Create.tsx";
import { Verify } from "@/src/ui/passkey/Verify.tsx";

/** A click or key that was meant for the page must not answer. */
export const ARM_MS = 500;

export interface PasskeyProps {
  readonly id: string;
  readonly question: PasskeyQuestion;
  readonly send: Client["send"];
  /** The question is no longer open. */
  readonly onGone: () => void;
}

/** Asks before a site gets a passkey. The background closes the window when it has an answer. */
export function Passkey(props: PasskeyProps) {
  const [isArmed, setArmed] = createSignal(false);
  const [isBusy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  /** What the user has chosen, while they still have to verify. */
  const [chosen, setChosen] = createSignal<string | null>(null);
  const [isVerified, setVerified] = createSignal(props.question.isVerified);
  const timer = setTimeout(() => setArmed(true), ARM_MS);
  onCleanup(() => clearTimeout(timer));

  const { send, id } = props;
  const gone = () => props.onGone();
  async function choose(optionId: string): Promise<void> {
    const option = props.question.options.find((it) => it.optionId === optionId);
    if (option?.needsVerification === true && !isVerified()) {
      setChosen(optionId);
      return;
    }
    setChosen(null);
    setBusy(true);
    setError(null);
    try {
      await send("passkey/choose", { id, optionId });
    } catch {
      setError(t(props.question.passkey === "create" ? "passkey.notSaved" : "passkey.notUsed"));
    } finally {
      setBusy(false);
    }
  }
  const common = {
    onChoose: (optionId: string) => void choose(optionId),
    onNative: () => void send("passkey/native", { id }).catch(gone),
    onCancel: () => void send("confirm/answer", { id, allow: false }).catch(gone),
  };
  const state = () => ({ isArmed: isArmed(), isBusy: isBusy(), error: error() });
  return (
    <Switch
      fallback={
        <Choose
          {...{ ...common, ...state() }}
          question={props.question}
          onAcknowledge={() => void send("passkey/acknowledge", { id }).catch(gone)}
        />
      }
    >
      <Match when={chosen()}>
        {(optionId) => (
          <Verify
            onSubmit={(password) => send("passkey/verify", { id, password })}
            onConfirmed={() => {
              setVerified(true);
              void choose(optionId());
            }}
            onCancel={() => setChosen(null)}
          />
        )}
      </Match>
      <Match when={props.question.passkey === "create"}>
        <Create {...{ ...common, ...state() }} question={props.question} />
      </Match>
    </Switch>
  );
}
