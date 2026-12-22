import { createSignal, createUniqueId, For, type JSX, onMount, Show } from "solid-js";
import type { SiteEntry } from "@/src/protocol/messages.ts";
import { type Client, codeOf } from "../client.ts";
import { Checkbox } from "../controls.tsx";
import { errorText, kindText, t } from "../i18n.ts";

export interface SitesProps {
  readonly client: Pick<Client, "send">;
}

const byHost = (left: SiteEntry, right: SiteEntry): number =>
  left.host < right.host ? -1 : left.host > right.host ? 1 : 0;

export function Sites(props: SitesProps): JSX.Element {
  const headingId = createUniqueId();
  let heading: HTMLHeadingElement | undefined;
  const [entries, setEntries] = createSignal<readonly SiteEntry[]>([]);
  const [hosts, setHosts] = createSignal<readonly string[]>([]);
  const [failure, setFailure] = createSignal<unknown>(null);
  const [isLoaded, setLoaded] = createSignal(false);
  // A request that failed changed nothing, so the checkbox has to show the stored value again.
  // Reading this counter makes that binding run once more.
  const [sync, setSync] = createSignal(0);

  // The answer of a load that started earlier must not overwrite a newer one.
  let generation = 0;

  async function load(shouldKeepFocus: boolean): Promise<void> {
    const mine = ++generation;
    try {
      const list = await props.client.send("sites/list", {});
      if (mine !== generation) return;
      const sorted = [...list].sort(byHost);
      setEntries(sorted);
      // Only the hosts, so that a row that still exists keeps its DOM node and the focus.
      setHosts(sorted.map((it) => it.host));
      setLoaded(true);
      setFailure(null);
      // The button that was pressed may be gone together with its row.
      if (shouldKeepFocus && document.activeElement === document.body) heading?.focus();
    } catch (problem) {
      if (mine !== generation) return;
      setFailure(problem);
    }
  }

  onMount(() => void load(false));

  async function request(send: () => Promise<unknown>): Promise<void> {
    setFailure(null);
    try {
      await send();
      await load(true);
    } catch (problem) {
      setFailure(problem);
      setSync((it) => it + 1);
    }
  }

  /** The stored value of one checkbox of one site. */
  const flagOf = (host: string, key: "neverSave" | "suggestionsOff"): boolean => {
    sync();
    return entries().find((it) => it.host === host)?.[key] ?? false;
  };

  const correctionsOf = (host: string): SiteEntry["corrections"] =>
    entries().find((it) => it.host === host)?.corrections ?? [];

  return (
    <section class="form" aria-labelledby={headingId}>
      <h2 class="title" id={headingId} ref={heading} tabIndex={-1}>
        {t("settings.sites")}
      </h2>
      <Show when={failure()}>
        {(problem) => (
          <p class="error" role="alert">
            {errorText(codeOf(problem()))}
          </p>
        )}
      </Show>
      <Show when={isLoaded() && hosts().length === 0}>
        <p class="empty">{t("settings.noSites")}</p>
      </Show>
      <For each={hosts()}>
        {(host) => (
          <fieldset>
            <legend class="label">{host}</legend>
            <Checkbox
              label={t("settings.neverSave")}
              checked={flagOf(host, "neverSave")}
              onChange={(checked) =>
                void request(() => props.client.send("sites/set", { host, neverSave: checked }))
              }
            />
            <Checkbox
              label={t("settings.suggestionsOff")}
              checked={flagOf(host, "suggestionsOff")}
              onChange={(checked) =>
                void request(() =>
                  props.client.send("sites/set", { host, suggestionsOff: checked }),
                )
              }
            />
            <Show when={correctionsOf(host).length > 0}>
              <div class="field">
                <h3 class="label">{t("settings.corrections")}</h3>
                <ul>
                  <For each={correctionsOf(host)}>
                    {(correction) => (
                      <li>
                        {/* Hosts and selectors come from the page, so they are only ever text. */}
                        <code class="value">{correction.selector}</code>
                        <span>
                          {correction.kind === null
                            ? t("settings.ignoredField")
                            : kindText(correction.kind)}
                        </span>
                        <button
                          type="button"
                          class="button"
                          aria-label={`${t("settings.forgetField")}: ${correction.selector}`}
                          onClick={() =>
                            void request(() =>
                              props.client.send("sites/forget-field", {
                                host,
                                selector: correction.selector,
                              }),
                            )
                          }
                        >
                          {t("settings.forgetField")}
                        </button>
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            </Show>
            <button
              type="button"
              class="button"
              onClick={() => void request(() => props.client.send("sites/reset", { host }))}
            >
              {t("settings.resetSite", { host })}
            </button>
          </fieldset>
        )}
      </For>
    </section>
  );
}
