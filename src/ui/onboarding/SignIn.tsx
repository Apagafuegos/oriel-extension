import { createSignal, type JSX, onMount, Show } from "solid-js";
import { type Client, codeOf } from "../client.ts";
import { IconButton, TextField } from "../controls.tsx";
import { errorText, t } from "../i18n.ts";

export interface SignInProps {
  readonly client: Pick<Client, "send">;
  readonly server: string;
  readonly initialEmail: string;
  readonly onBack: () => void;
  readonly onCreate: (email: string) => void;
  readonly onNext: (next: "second-factor" | "done") => void;
}

/** What to tell the user about a sign-in that failed. */
function signInText(failure: unknown): string {
  const code = codeOf(failure);
  if (code === "AuthenticationFailed") return t("setup.wrongPassword");
  if (code === "InvalidServer") return t("setup.invalidServer");
  if (code === "InsecureServer") return t("setup.insecureServer");
  if (code === "AccessNeeded") return t("setup.accessNeeded");
  if (code === "UnsavedChanges") return t("setup.unsaved");
  return errorText(code);
}

export function SignIn(props: SignInProps): JSX.Element {
  let emailField: HTMLInputElement | HTMLTextAreaElement | undefined;
  let passwordField: HTMLInputElement | undefined;
  const [email, setEmail] = createSignal(props.initialEmail);
  const [error, setError] = createSignal<string | null>(null);
  const [isBusy, setBusy] = createSignal(false);
  // The previous account has changes that its server never got. Only then is discarding offered.
  const [canDiscard, setCanDiscard] = createSignal(false);
  onMount(() => emailField?.focus());

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    void attempt(false);
  }

  async function attempt(discardUnsaved: boolean): Promise<void> {
    if (isBusy()) return;
    const address = email();
    const secret = passwordField?.value ?? "";
    if (address === "") {
      emailField?.focus();
      return;
    }
    if (secret === "") {
      passwordField?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    setCanDiscard(false);
    try {
      const reply = await props.client.send("auth/sign-in", {
        serverUrl: props.server,
        email: address,
        password: secret,
        ...(discardUnsaved ? { discardUnsaved: true } : {}),
      });
      if (passwordField !== undefined) passwordField.value = "";
      props.onNext(reply.next);
    } catch (failure) {
      const code = codeOf(failure);
      setError(signInText(failure));
      if (code === "AuthenticationFailed") passwordField?.select();
      if (code === "UnsavedChanges") setCanDiscard(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form class="form" noValidate onSubmit={(event) => submit(event)}>
      <IconButton icon="action.back" label={t("item.back")} onClick={() => props.onBack()} />
      <h1 class="title">{t("setup.signIn")}</h1>
      <p class="note-text">{props.server}</p>
      <TextField
        label={t("setup.email")}
        type="email"
        autocomplete="username"
        value={email()}
        onInput={(value) => {
          setEmail(value);
          setCanDiscard(false);
        }}
        ref={(it) => {
          emailField = it;
        }}
      />
      <div class="field">
        <label class="label" for="sign-in-password">
          {t("unlock.masterPassword")}
        </label>
        <input
          ref={passwordField}
          id="sign-in-password"
          type="password"
          class="input"
          autocomplete="current-password"
          maxLength={1024}
          onInput={() => setCanDiscard(false)}
        />
        <p class="note-text">{t("unlock.noRecovery")}</p>
      </div>
      <p class="error" role="alert">
        {error()}
      </p>
      <button type="submit" class="button primary" disabled={isBusy()}>
        {isBusy() ? t("setup.signingIn") : t("setup.signIn")}
      </button>
      <Show
        when={canDiscard()}
        fallback={
          <button
            type="button"
            class="button"
            disabled={isBusy()}
            onClick={() => props.onCreate(email())}
          >
            {t("account.create")}
          </button>
        }
      >
        <button type="button" class="button danger" onClick={() => void attempt(true)}>
          {t("setup.discard")}
        </button>
      </Show>
    </form>
  );
}
