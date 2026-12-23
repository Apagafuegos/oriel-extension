import { createResource, createSignal, onCleanup, onMount, Show } from "solid-js";
import type { SessionState } from "@/src/protocol/messages.ts";
import { type Client, codeOf } from "./client.ts";
import { Icon } from "./Icon.tsx";
import { errorText, t } from "./i18n.ts";

export interface UnlockProps {
  readonly client: Pick<Client, "send">;
  /** After several wrong passwords, the next one is accepted from this time on. */
  readonly retryAt: number | null;
  readonly onState: (state: SessionState) => void;
}

const DESKTOP_ERRORS = {
  denied: "desktop.unlockDenied",
  "other-account": "desktop.otherAccount",
  failed: "desktop.failed",
  unavailable: "desktop.notRunning",
} as const;

export function Unlock(props: UnlockProps) {
  let field: HTMLInputElement | undefined;
  const [isBusy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [now, setNow] = createSignal(Date.now());
  const timer = setInterval(() => setNow(Date.now()), 500);
  onCleanup(() => clearInterval(timer));
  onMount(() => field?.focus());
  const seconds = () => Math.max(0, Math.ceil(((props.retryAt ?? 0) - now()) / 1000));

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (field === undefined || field.value === "" || isBusy() || seconds() > 0) return;
    const password = field.value;
    setBusy(true);
    setError(null);
    try {
      const state = await props.client.send("session/unlock", { password });
      field.value = "";
      props.onState(state);
    } catch (failure) {
      setError(errorText(codeOf(failure)));
      field.select();
      // Tells how long to wait before the next attempt.
      const state = await props.client.send("session/state", {}).catch(() => null);
      setNow(Date.now());
      if (state !== null) props.onState(state);
    } finally {
      setBusy(false);
    }
  }

  const [isPaired] = createResource(async () => {
    const view = await props.client.send("desktop/state", {}).catch(() => null);
    return view?.isPaired ?? false;
  });
  async function unlockWithDesktop(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const outcome = await props.client.send("desktop/unlock", {});
      if (outcome === "unlocked") props.onState(await props.client.send("session/state", {}));
      else setError(t(DESKTOP_ERRORS[outcome]));
    } catch (failure) {
      setError(errorText(codeOf(failure)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form class="unlock" onSubmit={(event) => void submit(event)}>
      <span class="badge">
        <Icon name="state.locked" />
      </span>
      <h1 class="title">{t("unlock.title")}</h1>
      <label class="label" for="password">
        {t("unlock.masterPassword")}
      </label>
      <input
        ref={field}
        id="password"
        type="password"
        class="input"
        autocomplete="current-password"
        maxLength={1024}
        aria-invalid={error() !== null}
        aria-describedby="unlock-error"
      />
      <p id="unlock-error" class="error" role="alert">
        <Show when={seconds() > 0} fallback={error()}>
          {t("unlock.retryIn", { seconds: seconds() })}
        </Show>
      </p>
      <button type="submit" class="button primary" disabled={isBusy() || seconds() > 0}>
        {isBusy() ? t("popup.unlocking") : t("unlock.action")}
      </button>
      <Show when={isPaired()}>
        <button
          type="button"
          class="button"
          disabled={isBusy()}
          onClick={() => void unlockWithDesktop()}
        >
          {t("desktop.unlock")}
        </button>
      </Show>
    </form>
  );
}
