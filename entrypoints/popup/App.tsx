import { createResource, createSignal, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import type { FillOutcome, SessionState } from "@/src/protocol/messages.ts";
import { CurrentSite } from "@/src/ui/CurrentSite.tsx";
import { type Client, codeOf } from "@/src/ui/client.ts";
import { FillResult } from "@/src/ui/FillResult.tsx";
import { Icon } from "@/src/ui/Icon.tsx";
import { errorText, t } from "@/src/ui/i18n.ts";
import { Unlock } from "@/src/ui/Unlock.tsx";

export interface AppProps {
  readonly client: Client;
  readonly state: SessionState;
  /** The page that the popup was opened for. */
  readonly tab: { readonly id: number; readonly host: string | null } | null;
  readonly onClose: () => void;
  readonly onOpenSettings: () => void;
}

/** Everything went in, so there is nothing to tell. */
const isComplete = (outcome: FillOutcome) =>
  outcome.status === "done" &&
  outcome.filled.length > 0 &&
  outcome.skipped.length + outcome.failed.length === 0;

export function App(props: AppProps) {
  const { client } = props;
  const [state, setState] = createSignal(props.state);
  const [outcome, setOutcome] = createSignal<FillOutcome | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [isBusy, setBusy] = createSignal(false);
  onMount(() => onCleanup(client.onSessionChanged(setState)));

  const [items] = createResource(
    () => state().status === "unlocked" && { tabId: props.tab?.id ?? null },
    async ({ tabId }) => {
      if (tabId === null) return [];
      return client.send("items/suggest", { tabId }).catch((failure) => {
        // Then the screen for unlocking is about to come.
        if (codeOf(failure) !== "VaultLocked") setError(errorText(codeOf(failure)));
        return [];
      });
    },
  );

  async function fill(itemId: string): Promise<void> {
    if (props.tab === null || isBusy()) return;
    setBusy(true);
    setError(null);
    setOutcome(null);
    try {
      const result = await client.send("fill/request", { tabId: props.tab.id, itemId });
      if (isComplete(result)) props.onClose();
      else setOutcome(result);
    } catch (failure) {
      setError(errorText(codeOf(failure)));
    } finally {
      setBusy(false);
    }
  }
  const lock = () =>
    client.send("session/lock", {}).catch((failure) => setError(errorText(codeOf(failure))));

  return (
    <>
      <header class="bar">
        <span class="brand">Password Keeper</span>
        <Show when={state().status === "unlocked"}>
          <button
            type="button"
            class="icon-button"
            aria-label={t("action.lock")}
            title={t("action.lock")}
            onClick={() => void lock()}
          >
            <Icon name="action.lock" />
          </button>
        </Show>
        <button
          type="button"
          class="icon-button"
          aria-label={t("popup.settings")}
          title={t("popup.settings")}
          onClick={() => props.onOpenSettings()}
        >
          <Icon name="action.settings" />
        </button>
      </header>
      <main>
        <Switch>
          <Match when={state().status === "signed-out"}>
            <div class="welcome">
              <h1 class="title">Password Keeper</h1>
              <p class="hint">{t("popup.setUpHint")}</p>
              <button type="button" class="button primary" onClick={() => props.onOpenSettings()}>
                {t("popup.setUp")}
              </button>
            </div>
          </Match>
          <Match when={state().status === "locked"}>
            <Unlock client={client} retryAt={state().retryAt} onState={setState} />
          </Match>
          <Match when={items()}>
            {(found) => (
              <CurrentSite
                items={found()}
                host={props.tab?.host ?? null}
                isBusy={isBusy()}
                onFill={(itemId) => void fill(itemId)}
              />
            )}
          </Match>
        </Switch>
        <div role="status">
          <Show when={state().status === "unlocked" && outcome()}>
            {(result) => <FillResult outcome={result()} />}
          </Show>
          <Show when={error()}>
            <p class="error message">{error()}</p>
          </Show>
        </div>
      </main>
      <Show when={state().status === "unlocked" && (state().signInNeeded || state().offline)}>
        <footer class="note">
          <Icon name={state().signInNeeded ? "state.warning" : "state.offline"} />
          <span>{state().signInNeeded ? t("error.sessionExpired") : t("vault.offline")}</span>
        </footer>
      </Show>
    </>
  );
}
