import { createSignal, createUniqueId, type JSX, onCleanup, onMount, Show } from "solid-js";
import type { Proof } from "@/src/protocol/messages.ts";
import { codeOf } from "./client.ts";
import { errorText, t } from "./i18n.ts";

export interface ConfirmPasswordProps {
  /** What it is for. */
  readonly hint: string;
  readonly onSubmit: (password: string) => Promise<Proof>;
  readonly onConfirmed: () => void;
  /** Without it, there is nothing to cancel. */
  readonly onCancel?: () => void;
}

/** Asks for the master password again, although the vault is open. */
export function ConfirmPassword(props: ConfirmPasswordProps): JSX.Element {
  const id = createUniqueId();
  let field: HTMLInputElement | undefined;
  const [isBusy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [retryAt, setRetryAt] = createSignal(0);
  const [now, setNow] = createSignal(Date.now());
  const timer = setInterval(() => setNow(Date.now()), 500);
  onCleanup(() => clearInterval(timer));
  onMount(() => field?.focus());
  const seconds = () => Math.max(0, Math.ceil((retryAt() - now()) / 1000));

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (field === undefined || field.value === "" || isBusy() || seconds() > 0) return;
    setBusy(true);
    setError(null);
    try {
      const proof = await props.onSubmit(field.value);
      setNow(Date.now());
      setRetryAt(proof.retryAt ?? 0);
      if (proof.isConfirmed) {
        field.value = "";
        props.onConfirmed();
      } else {
        setError(t("unlock.wrongPassword"));
        field.select();
      }
    } catch (failure) {
      setError(errorText(codeOf(failure)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form class="form" noValidate onSubmit={(event) => void submit(event)}>
      <p>{props.hint}</p>
      <div class="field">
        <label class="label" for={id}>
          {t("unlock.masterPassword")}
        </label>
        <input
          ref={field}
          id={id}
          type="password"
          class="input"
          autocomplete="current-password"
          maxLength={1024}
        />
      </div>
      <p class="error" role="alert">
        {seconds() > 0 ? t("unlock.retryIn", { seconds: seconds() }) : error()}
      </p>
      <div class="actions">
        <Show when={props.onCancel}>
          {(cancel) => (
            <button type="button" class="button" onClick={() => cancel()()}>
              {t("action.cancel")}
            </button>
          )}
        </Show>
        <button type="submit" class="button primary" disabled={isBusy() || seconds() > 0}>
          {t("action.continue")}
        </button>
      </div>
    </form>
  );
}
