import {
  createEffect,
  createResource,
  createSignal,
  For,
  type JSX,
  Match,
  on,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js";
import type { FillOutcome, ItemSummary, SessionState } from "@/src/protocol/messages.ts";
import { Arrange } from "./Arrange.tsx";
import { CurrentSite } from "./CurrentSite.tsx";
import { type Client, codeOf } from "./client.ts";
import { IconButton } from "./controls.tsx";
import { ItemForm, type ItemFormProps, type ItemType } from "./edit/ItemForm.tsx";
import { FillResult } from "./FillResult.tsx";
import { Generator } from "./Generator.tsx";
import { GeneratorHistory } from "./GeneratorHistory.tsx";
import { Icon, type IconName } from "./Icon.tsx";
import { ItemDetail } from "./ItemDetail.tsx";
import { errorText, t } from "./i18n.ts";
import { Mark } from "./Mark.tsx";
import { MissingTags } from "./MissingTags.tsx";
import { Organize } from "./Organize.tsx";
import { type Picks, Search } from "./Search.tsx";
import { Unlock } from "./Unlock.tsx";

// The vault in the popup and in the side panel. The popup is for one page and closes when it is
// done. The panel stays open, and follows the user from tab to tab.

/** A page that something can be filled into. */
export interface Tab {
  readonly id: number;
  /** `null` for pages of the browser, and where the extension has no access. */
  readonly origin: string | null;
}
export interface AppProps {
  readonly client: Client;
  readonly state: SessionState;
  readonly tab: Tab | null;
  /** Then the browser may keep the address of the page to itself, see `accessMinimal`. */
  readonly isPanel?: boolean;
  /** Everything went into the page. */
  readonly onFilled: () => void;
  readonly onOpenSettings: () => void;
}

type View =
  | { readonly name: "site" | "search" | "new" | "generator" | "history" }
  | { readonly name: "arrange" | "organize" }
  | { readonly name: "item"; readonly itemId: string }
  | { readonly name: "form"; readonly itemId: string | null; readonly itemType: ItemType };

const SITE: View = { name: "site" };
const NAVIGATION: readonly (readonly [
  name: "site" | "search" | "new" | "generator",
  icon: IconName,
  label: () => string,
])[] = [
  ["site", "item.login", () => t("popup.thisSite")],
  ["search", "action.search", () => t("search.label")],
  ["new", "action.add", () => t("item.new")],
  ["generator", "action.generate", () => t("generator.title")],
];
const TYPES: readonly ItemType[] = [
  ...(["login", "paymentCard", "identity", "secureNote", "apiKey", "sshKey"] as const),
];

/** Everything went in, so there is nothing to tell. */
const isComplete = (outcome: FillOutcome) =>
  outcome.status === "done" &&
  outcome.filled.length > 0 &&
  outcome.skipped.length + outcome.failed.length === 0;

export function App(props: AppProps): JSX.Element {
  const { client } = props;
  let main: HTMLElement | undefined;
  const [state, setState] = createSignal(props.state);
  const [view, setView] = createSignal<View>(SITE);
  const [query, setQuery] = createSignal("");
  const [picks, setPicks] = createSignal<Picks | null>(null);
  /** What has just been done to several items. */
  const [done, setDone] = createSignal<string | null>(null);
  const [outcome, setOutcome] = createSignal<FillOutcome | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [isBusy, setBusy] = createSignal(false);
  /** The user has asked for what the tags of this browser leave out. */
  const [isAll, setAll] = createSignal(false);
  onMount(() => onCleanup(client.onSessionChanged(setState)));

  const isUnlocked = () => state().status === "unlocked";
  const origin = () => props.tab?.origin ?? null;
  const host = () => {
    const it = origin();
    return it === null ? null : new URL(it).hostname;
  };
  const pageKey = () => `${props.tab?.id} ${origin()}`;

  function show(next: View): void {
    setError(null);
    setOutcome(null);
    setDone(null);
    setView(next);
  }
  // Whoever unlocks the vault next starts from the beginning.
  createEffect(() => {
    if (isUnlocked()) return;
    setQuery("");
    setPicks(null);
    setAll(false);
    show(SITE);
  });
  // What was said about the previous page does not concern this one.
  createEffect(
    on(
      pageKey,
      () => {
        setOutcome(null);
        setAll(false);
      },
      { defer: true },
    ),
  );
  // A view without a field to start with leaves the focus on what is gone.
  createEffect(
    on(
      view,
      () =>
        queueMicrotask(() => {
          if (document.activeElement === document.body) main?.focus();
        }),
      { defer: true },
    ),
  );

  const [found] = createResource(
    () => isUnlocked() && view().name === "site" && { tabId: props.tab?.id, key: pageKey() },
    async ({ tabId, key }): Promise<{ key: string; items: readonly ItemSummary[] }> => {
      if (tabId === undefined) return { key, items: [] };
      const items = await client.send("items/suggest", { tabId }).catch((failure) => {
        // Then the screen for unlocking is about to come.
        if (codeOf(failure) !== "VaultLocked") setError(errorText(codeOf(failure)));
        return [];
      });
      return { key, items };
    },
  );
  // Without them, the lists still work.
  const [filter, { mutate: setFilter }] = createResource(
    () => isUnlocked() && state(),
    () => client.send("tag-filter/get", {}).catch(() => null),
  );
  /** Names the tags of this browser if they leave something out. */
  const tagNames = () => (filter()?.chosen ?? []).join(", ");
  const missingTags = () => {
    const it = filter();
    return it && it.chosen.length === 0 && it.missing.length > 0 ? it.missing : null;
  };
  async function forgetTags(): Promise<void> {
    try {
      await client.send("tag-filter/set", { tags: [] });
      setFilter(null);
    } catch (failure) {
      setError(errorText(codeOf(failure)));
    }
  }
  /** Never those of the page that the user has just left. */
  const items = () => {
    const it = found();
    return it?.key === pageKey() ? it.items : undefined;
  };

  async function fill(itemId: string): Promise<void> {
    if (props.tab === null || isBusy()) return;
    setBusy(true);
    setError(null);
    setOutcome(null);
    try {
      const result = await client.send("fill/request", { tabId: props.tab.id, itemId });
      if (isComplete(result)) props.onFilled();
      else setOutcome(result);
    } catch (failure) {
      setError(errorText(codeOf(failure)));
    } finally {
      setBusy(false);
    }
  }
  /** Where the user is in the navigation. An opened item was found by searching. */
  const place = () => {
    const { name } = view();
    return ["item", "arrange", "organize"].includes(name)
      ? "search"
      : name === "history"
        ? "generator"
        : name;
  };
  const lock = () =>
    client.send("session/lock", {}).catch((failure) => setError(errorText(codeOf(failure))));

  /** Most new logins are for the page in front. */
  const initial = (itemType: ItemType): Pick<ItemFormProps, "initial"> => {
    const [uri, name] = [origin(), host()];
    if (itemType !== "login" || uri === null || name === null) return {};
    return { initial: { name, data: { uris: [{ uri }] } } };
  };
  const openItem = (itemId: string) => show({ name: "item", itemId });

  function currentView(): JSX.Element {
    const it = view();
    switch (it.name) {
      case "site":
        return (
          <CurrentSite
            items={items() ?? null}
            host={host()}
            noPageText={
              props.isPanel && state().mode === "minimal"
                ? t("settings.accessMinimal")
                : t("popup.noPage")
            }
            isBusy={isBusy()}
            onFill={(itemId) => void fill(itemId)}
            isAll={isAll()}
            onShowAll={() => setAll(true)}
            tagNames={tagNames()}
          />
        );
      case "search":
        return (
          <Search
            client={client}
            initialQuery={query()}
            isAll={isAll()}
            onShowAll={() => setAll(true)}
            tagNames={tagNames()}
            onQuery={setQuery}
            onChoose={openItem}
            picks={picks()}
            onPicks={(next) => {
              setDone(null);
              setPicks(next);
            }}
            onChange={() => show({ name: "arrange" })}
            onOrganize={() => show({ name: "organize" })}
          />
        );
      case "arrange":
        return (
          <Arrange
            client={client}
            picks={picks() ?? new Map()}
            onBack={() => show({ name: "search" })}
            onDone={(text) => {
              setPicks(null);
              show({ name: "search" });
              setDone(text);
            }}
          />
        );
      case "organize":
        return <Organize client={client} onBack={() => show({ name: "search" })} />;
      case "new":
        return <NewItem onChoose={(itemType) => show({ name: "form", itemId: null, itemType })} />;
      case "item":
        return (
          <ItemDetail
            client={client}
            itemId={it.itemId}
            onBack={() => show({ name: "search" })}
            // The form finds out by itself what kind an existing item is.
            onEdit={(itemId) => show({ name: "form", itemId, itemType: "login" })}
            onDeleted={() => show({ name: "search" })}
            onFill={origin() === null ? undefined : (itemId) => void fill(itemId)}
          />
        );
      case "form":
        return (
          <ItemForm
            client={client}
            itemId={it.itemId}
            itemType={it.itemType}
            {...initial(it.itemType)}
            onBack={() => (it.itemId === null ? show({ name: "new" }) : openItem(it.itemId))}
            onSaved={openItem}
          />
        );
      case "generator":
        return <Generator client={client} onOpenHistory={() => show({ name: "history" })} />;
      case "history":
        return <GeneratorHistory client={client} onBack={() => show({ name: "generator" })} />;
    }
  }

  return (
    <div class="shell">
      <header class="rail">
        <div class="rail-inner">
          <Mark />
          {/* The form has its own way out, which asks before it throws changes away. */}
          <Show when={isUnlocked() && view().name !== "form"}>
            <nav class="nav" aria-label="Oriel">
              <For each={NAVIGATION}>
                {([name, icon, label]) => (
                  <button
                    type="button"
                    class="icon-button"
                    aria-label={label()}
                    title={label()}
                    aria-current={place() === name ? "page" : undefined}
                    onClick={() => show({ name })}
                  >
                    <Icon name={icon} />
                  </button>
                )}
              </For>
            </nav>
          </Show>
          <span class="rail-space" />
          <Show when={isUnlocked()}>
            <IconButton icon="action.lock" label={t("action.lock")} onClick={() => void lock()} />
          </Show>
          <IconButton
            icon="action.settings"
            label={t("popup.settings")}
            onClick={() => props.onOpenSettings()}
          />
        </div>
      </header>
      <div class="stage">
        <main class="view" tabindex={-1} ref={main}>
          <Switch>
            <Match when={state().status === "signed-out"}>
              <div class="welcome">
                <h1 class="title">Oriel</h1>
                <p class="hint">{t("popup.setUpHint")}</p>
                <button type="button" class="button primary" onClick={() => props.onOpenSettings()}>
                  {t("popup.setUp")}
                </button>
              </div>
            </Match>
            <Match when={state().status === "locked"}>
              <Unlock client={client} retryAt={state().retryAt} onState={setState} />
            </Match>
            <Match when={isUnlocked()}>{currentView()}</Match>
          </Switch>
          <div role="status">
            <Show when={isUnlocked() && view().name === "site" && missingTags()}>
              {(tags) => <MissingTags tags={tags()} onDismiss={() => void forgetTags()} />}
            </Show>
            <Show when={isUnlocked() && outcome()}>
              {(result) => <FillResult outcome={result()} />}
            </Show>
            <Show when={error()}>
              <p class="error message">{error()}</p>
            </Show>
            <Show when={isUnlocked() && done()}>
              <p class="message done">{done()}</p>
            </Show>
          </div>
        </main>
        <Show when={isUnlocked() && (state().signInNeeded || state().offline)}>
          <footer class="note">
            <Icon name={state().signInNeeded ? "state.warning" : "state.offline"} />
            <span>{state().signInNeeded ? t("error.sessionExpired") : t("vault.offline")}</span>
          </footer>
        </Show>
      </div>
    </div>
  );
}

/** Asks what kind of item it will be, because each kind has other fields. */
function NewItem(props: { readonly onChoose: (itemType: ItemType) => void }): JSX.Element {
  return (
    <section aria-labelledby="new-title">
      <h1 id="new-title" class="section-title">
        {t("item.new")}
      </h1>
      <ul class="choices">
        <For each={TYPES}>
          {(itemType) => (
            <li>
              <button type="button" class="choice" onClick={() => props.onChoose(itemType)}>
                <Icon name={`item.${itemType}`} />
                {t(`item.type.${itemType}`)}
              </button>
            </li>
          )}
        </For>
      </ul>
    </section>
  );
}
