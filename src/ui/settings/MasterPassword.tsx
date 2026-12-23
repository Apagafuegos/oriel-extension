import { createSignal, createUniqueId, type JSX, onMount, Show } from "solid-js";
import { type Client, codeOf } from "../client.ts";
import { errorText, t } from "../i18n.ts";
import { NewPassword, type NewPasswordFields } from "../NewPassword.tsx";

export interface MasterPasswordProps {
  readonly client: Pick<Client, "send">;
  /** The user has begun something. */
  readonly onStart: () => void;
}

export function MasterPassword(props: MasterPasswordProps): JSX.Element {
  const headingId = createUniqueId();
  const [isOpen, setOpen] = createSignal(false);
  const [isChanged, setChanged] = createSignal(false);
  let heading: HTMLHeadingElement | undefined;
  const close = (changed: boolean): void => {
    setChanged(changed);
    setOpen(false);
    heading?.focus();
  };
  return (
    <section class="form" aria-labelledby={headingId}>
      <h2 class="title" id={headingId} ref={heading} tabIndex={-1}>
        {t("unlock.masterPassword")}
      </h2>
      <p class="status" role="status">
        {isChanged() ? t("account.changed") : null}
      </p>
      <Show
        when={isOpen()}
        fallback={
          <div>
            <button
              type="button"
              class="button"
              onClick={() => {
                setChanged(false);
                setOpen(true);
                props.onStart();
              }}
            >
              {t("account.change")}
            </button>
          </div>
        }
      >
        <ChangeForm {...props} onDone={() => close(true)} onCancel={() => close(false)} />
      </Show>
    </section>
  );
}

function ChangeForm(
  props: MasterPasswordProps & { readonly onDone: () => void; readonly onCancel: () => void },
): JSX.Element {
  const id = createUniqueId();
  let current: HTMLInputElement | undefined;
  let fields: NewPasswordFields | undefined;
  const [error, setError] = createSignal<string | null>(null);
  const [isBusy, setBusy] = createSignal(false);
  onMount(() => current?.focus());

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (isBusy() || current === undefined) return;
    const password = current.value;
    if (password === "") return current.focus();
    const next = fields?.read() ?? null;
    if (next === null) return;
    setBusy(true);
    setError(null);
    try {
      await props.client.send("account/change-password", { password, next });
      props.onDone();
    } catch (failure) {
      const code = codeOf(failure);
      if (code === "WeakPassword") fields?.refuse();
      else setError(errorText(code));
      if (code === "AuthenticationFailed") current.select();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form class="fields" noValidate onSubmit={(event) => void submit(event)}>
      <div class="field">
        <label class="label" for={id}>
          {t("account.current")}
        </label>
        <input
          ref={current}
          id={id}
          type="password"
          class="input"
          autocomplete="current-password"
          maxLength={1024}
        />
      </div>
      <NewPassword
        label={t("account.new")}
        repeatLabel={t("account.repeatNew")}
        ref={(it) => {
          fields = it;
        }}
      >
        <p class="note-text">{t("unlock.noRecovery")}</p>
      </NewPassword>
      <p>{t("account.changeHint")}</p>
      <p class="error" role="alert">
        {error()}
      </p>
      <div class="actions">
        <button type="button" class="button" disabled={isBusy()} onClick={() => props.onCancel()}>
          {t("action.cancel")}
        </button>
        <button type="submit" class="button primary" disabled={isBusy()}>
          {isBusy() ? t("account.working") : t("account.change")}
        </button>
      </div>
    </form>
  );
}
