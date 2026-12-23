import { createSignal, type JSX, onMount, Show } from "solid-js";
import { type Client, codeOf } from "../client.ts";
import { IconButton, TextField } from "../controls.tsx";
import { errorText, t } from "../i18n.ts";
import { NewPassword, type NewPasswordFields } from "../NewPassword.tsx";

export interface CreateAccountProps {
  readonly client: Pick<Client, "send">;
  readonly server: string;
  readonly initialEmail: string;
  readonly onBack: () => void;
  readonly onDone: () => void;
}

export function CreateAccount(props: CreateAccountProps): JSX.Element {
  let emailField: HTMLInputElement | HTMLTextAreaElement | undefined;
  let fields: NewPasswordFields | undefined;
  const [email, setEmail] = createSignal(props.initialEmail);
  const [error, setError] = createSignal<string | null>(null);
  const [isBusy, setBusy] = createSignal(false);
  /** The account exists by then, but the previous one has changes that its server never got. */
  const [canDiscard, setCanDiscard] = createSignal(false);
  onMount(() => emailField?.focus());

  async function attempt(discardUnsaved: boolean): Promise<void> {
    if (isBusy()) return;
    const address = email().trim();
    if (!/^[^\s@]+@[^\s@]+$/.test(address)) {
      setError(t("account.emailNeeded"));
      emailField?.focus();
      return;
    }
    const password = fields?.read() ?? null;
    if (password === null) return;
    setBusy(true);
    setError(null);
    setCanDiscard(false);
    const account = { serverUrl: props.server, email: address, password };
    try {
      if (discardUnsaved) await props.client.send("auth/sign-in", { ...account, discardUnsaved });
      else await props.client.send("auth/register", account);
      props.onDone();
    } catch (failure) {
      const code = codeOf(failure);
      if (code === "WeakPassword") fields?.refuse();
      else setError(code === "UnsavedChanges" ? t("setup.unsaved") : errorText(code));
      setCanDiscard(code === "UnsavedChanges");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      class="form"
      noValidate
      onInput={() => {
        setError(null);
        setCanDiscard(false);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        void attempt(false);
      }}
    >
      <IconButton icon="action.back" label={t("item.back")} onClick={() => props.onBack()} />
      <h1 class="title">{t("account.create")}</h1>
      <p class="note-text">{props.server}</p>
      <TextField
        label={t("setup.email")}
        type="email"
        autocomplete="username"
        maxLength={320}
        value={email()}
        onInput={setEmail}
        ref={(it) => {
          emailField = it;
        }}
      />
      <NewPassword
        label={t("unlock.masterPassword")}
        repeatLabel={t("account.repeat")}
        ref={(it) => {
          fields = it;
        }}
      >
        <p class="note-text">{t("unlock.noRecovery")}</p>
      </NewPassword>
      <p class="error" role="alert">
        {error()}
      </p>
      <button type="submit" class="button primary" disabled={isBusy()}>
        {isBusy() ? t("account.working") : t("account.create")}
      </button>
      <Show when={canDiscard()}>
        <button type="button" class="button danger" onClick={() => void attempt(true)}>
          {t("setup.discard")}
        </button>
      </Show>
    </form>
  );
}
