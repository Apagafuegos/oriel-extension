import { createSignal, For, type JSX, onMount, Show } from "solid-js";
import type { ReplyPayload } from "@/src/protocol/messages.ts";
import { type Client, codeOf } from "./client.ts";
import { Confirm, IconButton, ViewHeader } from "./controls.tsx";
import { errorText, t } from "./i18n.ts";

// The passwords that were generated and then copied or used, newest first.

type Entry = ReplyPayload<"generator/history">[number];

export interface GeneratorHistoryProps {
  readonly client: Pick<Client, "send">;
  readonly onBack: () => void;
}

/** The name that the user knows the password by. */
function hostOf(site: string): string {
  if (site === "") return t("generator.title");
  try {
    return new URL(site).host;
  } catch {
    // Somebody may have stored something that is not an address at all.
    return site;
  }
}

function dateOf(createdAt: number): string {
  return new Intl.DateTimeFormat(document.documentElement.lang, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(createdAt));
}

export function GeneratorHistory(props: GeneratorHistoryProps): JSX.Element {
  /** `null` until they are there. */
  const [entries, setEntries] = createSignal<readonly Entry[] | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [isAsking, setAsking] = createSignal(false);
  // The indexes of the entries whose password is on screen.
  const [shown, setShown] = createSignal<readonly number[]>([]);

  /** `VaultLocked` needs no text here: the lock view already explains it. */
  function errorMessage(failure: unknown): string | null {
    const code = codeOf(failure);
    return code === "VaultLocked" ? null : errorText(code);
  }

  onMount(() => {
    void (async () => {
      try {
        setEntries(await props.client.send("generator/history", {}));
      } catch (failure) {
        setError(errorMessage(failure));
      }
    })();
  });

  function toggle(index: number): void {
    setShown((previous) =>
      previous.includes(index) ? previous.filter((it) => it !== index) : [...previous, index],
    );
  }

  async function clear(): Promise<void> {
    setAsking(false);
    try {
      await props.client.send("generator/clear-history", {});
      setEntries([]);
      setShown([]);
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  return (
    <>
      <ViewHeader title={t("generator.history")} onBack={() => props.onBack()} />
      <p class="error message" role="alert">
        {error()}
      </p>
      <Show when={entries()?.length === 0}>
        <p class="empty">{t("generator.historyEmpty")}</p>
      </Show>
      <Show when={(entries()?.length ?? 0) > 0}>
        <ul class="history">
          <For each={entries()}>
            {(entry, index) => {
              const host = () => hostOf(entry.site);
              const date = () => dateOf(entry.createdAt);
              const isOpen = () => shown().includes(index());
              // The label names the entry, because every row has the same action.
              const label = () =>
                `${isOpen() ? t("action.conceal") : t("action.reveal")}: ${host()} ${date()}`;
              return (
                <li class="field">
                  <span class="note-text">
                    {host()} · {date()}
                  </span>
                  <span class="field-row">
                    <code class="value">{isOpen() ? entry.password : "••••••••"}</code>
                    <IconButton
                      icon={isOpen() ? "action.conceal" : "action.reveal"}
                      label={label()}
                      onClick={() => toggle(index())}
                    />
                  </span>
                </li>
              );
            }}
          </For>
        </ul>
        <div class="form">
          <Show
            when={isAsking()}
            fallback={
              <button type="button" class="button" onClick={() => setAsking(true)}>
                {t("generator.clearHistory")}
              </button>
            }
          >
            <Confirm
              question={t("generator.clearConfirm")}
              action={t("generator.clearHistory")}
              onConfirm={() => void clear()}
              onCancel={() => setAsking(false)}
            />
          </Show>
        </div>
      </Show>
    </>
  );
}
