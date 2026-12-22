import { createSignal, type JSX, onMount, Show } from "solid-js";
import { type Client, codeOf } from "../client.ts";
import { TextField } from "../controls.tsx";
import { errorText, t } from "../i18n.ts";

export interface SecondFactorProps {
  readonly client: Pick<Client, "send">;
  readonly onDone: () => void;
  /** The sign-in is no longer valid, or the user wants to start again. */
  readonly onRestart: () => void;
}

type Method = "totp" | "recovery-code";

export function SecondFactor(props: SecondFactorProps): JSX.Element {
  let field: HTMLInputElement | HTMLTextAreaElement | undefined;
  const [method, setMethod] = createSignal<Method>("totp");
  const [code, setCode] = createSignal("");
  const [error, setError] = createSignal<string | null>(null);
  const [isBusy, setBusy] = createSignal(false);
  // The sign-in is too old to finish. Only then is starting again offered.
  const [isExpired, setExpired] = createSignal(false);
  onMount(() => field?.focus());

  function switchMethod(): void {
    setMethod(method() === "totp" ? "recovery-code" : "totp");
    setCode("");
    setError(null);
    field?.focus();
  }

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (isBusy()) return;
    // The server compares the code without its spaces.
    const typed = code().replace(/\s+/g, "");
    if (typed === "") return;
    setBusy(true);
    setError(null);
    setExpired(false);
    try {
      await props.client.send("auth/second-factor", { method: method(), code: typed });
      props.onDone();
    } catch (failure) {
      const failureCode = codeOf(failure);
      if (failureCode === "AuthenticationFailed") setError(t("setup.wrongCode"));
      else if (failureCode === "SignInNeeded") {
        setError(t("setup.expired"));
        setExpired(true);
      } else setError(errorText(failureCode));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form class="form" noValidate onSubmit={(event) => void submit(event)}>
      <h1 class="title">{t("setup.secondFactor")}</h1>
      <TextField
        label={method() === "totp" ? t("setup.totp") : t("setup.recoveryCode")}
        autocomplete="one-time-code"
        maxLength={64}
        value={code()}
        onInput={setCode}
        ref={(it) => {
          field = it;
        }}
      />
      <p class="error" role="alert">
        {error()}
      </p>
      <button type="submit" class="button primary" disabled={isBusy()}>
        {t("action.continue")}
      </button>
      <button type="button" class="button" onClick={() => switchMethod()}>
        {method() === "totp" ? t("setup.useRecoveryCode") : t("setup.useTotp")}
      </button>
      <Show when={isExpired()}>
        <button type="button" class="button" onClick={() => props.onRestart()}>
          {t("setup.signIn")}
        </button>
      </Show>
    </form>
  );
}
