import { createSignal, type JSX, onMount, Show } from "solid-js";
import { parseServerUrl } from "@/src/vault/server-url.ts";
import { codeOf } from "../client.ts";
import { IconButton, TextField } from "../controls.tsx";
import { errorText, t } from "../i18n.ts";

export interface ServerProps {
  readonly initial: string;
  /** Asks the browser for access to the origin. Has to run directly in the click, before anything is awaited. */
  readonly requestAccess: (origin: string) => Promise<boolean>;
  readonly onNext: (origin: string) => void;
  /** Missing the first time, when there is nothing to go back to. */
  readonly onBack?: (() => void) | undefined;
}

/** What to tell the user about an address that was refused. */
function refuseText(failure: unknown): string {
  const code = codeOf(failure);
  if (code === "InvalidServer") return t("setup.invalidServer");
  if (code === "InsecureServer") return t("setup.insecureServer");
  return errorText(code);
}

export function Server(props: ServerProps): JSX.Element {
  let field: HTMLInputElement | HTMLTextAreaElement | undefined;
  const [value, setValue] = createSignal(props.initial);
  const [error, setError] = createSignal<string | null>(null);
  const [isBusy, setBusy] = createSignal(false);
  onMount(() => field?.focus());

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    if (isBusy()) return;
    setError(null);
    let origin: string;
    try {
      origin = parseServerUrl(value());
    } catch (failure) {
      setError(refuseText(failure));
      return;
    }
    setBusy(true);
    // The browser only shows its prompt during the click, so this call must not wait for anything.
    void props.requestAccess(origin).then(
      (granted) => {
        setBusy(false);
        if (granted) props.onNext(origin);
        else setError(t("setup.accessNeeded"));
      },
      () => {
        setBusy(false);
        setError(t("setup.accessNeeded"));
      },
    );
  }

  return (
    <form class="form" noValidate onSubmit={(event) => void submit(event)}>
      <Show when={props.onBack}>
        {(back) => (
          <IconButton icon="action.back" label={t("item.back")} onClick={() => back()()} />
        )}
      </Show>
      <h1 class="title">{t("popup.setUp")}</h1>
      <TextField
        label={t("setup.server")}
        hint={t("setup.serverHint")}
        type="url"
        value={value()}
        onInput={setValue}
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
    </form>
  );
}
