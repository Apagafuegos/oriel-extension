import { createEffect, createResource, createSignal, For, type JSX, on, Show } from "solid-js";
import type { SessionState } from "@/src/protocol/messages.ts";
import { type Client, codeOf } from "../client.ts";
import { Chip } from "../controls.tsx";
import { errorText, t } from "../i18n.ts";
import { MissingTags } from "../MissingTags.tsx";

export interface TagsProps {
  readonly client: Pick<Client, "send">;
  /** A new one may mean that the tags are different too. */
  readonly state: SessionState;
  readonly onStart: () => void;
  readonly onSaved: () => void;
}

/** The tags whose items this browser suggests. Not shown in a vault without tags. */
export function Tags(props: TagsProps): JSX.Element {
  const [error, setError] = createSignal<string | null>(null);
  const fail = (failure: unknown) => {
    const code = codeOf(failure);
    if (code !== "VaultLocked") setError(errorText(code));
  };
  const [filter, { mutate, refetch }] = createResource(() =>
    props.client.send("tag-filter/get", {}).catch((failure) => {
      fail(failure);
      return null;
    }),
  );
  createEffect(
    on(
      () => props.state,
      () => void refetch(),
      { defer: true },
    ),
  );

  function toggle(tag: string): void {
    const { chosen = [] } = filter() ?? {};
    const isOn = chosen.includes(tag);
    void choose(isOn ? chosen.filter((it) => it !== tag) : [...chosen, tag]);
  }
  async function choose(chosen: readonly string[]): Promise<void> {
    const before = filter();
    if (!before) return;
    props.onStart();
    setError(null);
    // Shown at once. If it fails, what is stored comes back.
    mutate({ ...before, chosen, missing: [] });
    try {
      await props.client.send("tag-filter/set", { tags: [...chosen] });
      props.onSaved();
    } catch (failure) {
      await refetch();
      fail(failure);
    }
  }

  return (
    <>
      <Show when={filter.latest}>
        {(it) => (
          <Show when={it().known.length + it().missing.length > 0}>
            <section class="form" aria-labelledby="tags-title">
              <h2 class="title" id="tags-title">
                {t("organize.tags")}
              </h2>
              <Show when={it().known.length > 0}>
                <fieldset class="chips">
                  <legend class="label">{t("tags.only")}</legend>
                  <For each={it().known}>
                    {(tag) => (
                      <Chip
                        label={tag}
                        mark={it().chosen.includes(tag) ? "all" : "none"}
                        share=""
                        onClick={() => toggle(tag)}
                      />
                    )}
                  </For>
                </fieldset>
              </Show>
              <Show when={it().chosen[0]}>
                {(first) => <p>{t("tags.new", { name: first() })}</p>}
              </Show>
              <Show when={it().chosen.length === 0 && it().missing.length > 0}>
                <MissingTags tags={it().missing} onDismiss={() => void choose([])} />
              </Show>
            </section>
          </Show>
        )}
      </Show>
      <Show when={error()}>
        <p class="error message" role="alert">
          {error()}
        </p>
      </Show>
    </>
  );
}
