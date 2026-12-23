import { createEffect, For, Show } from "solid-js";
import type { ItemSummary } from "@/src/protocol/messages.ts";
import { ItemRow, rowId } from "./ItemRow.tsx";
import { t } from "./i18n.ts";
import { createListKeys } from "./list-keys.ts";

export interface CurrentSiteProps {
  /** `null` while they are looked up. The rest is there at once, so that the popup is not empty. */
  readonly items: readonly ItemSummary[] | null;
  /** Host of the page. `null` for pages that nothing can be filled into. */
  readonly host: string | null;
  /** What to tell when there is no host. */
  readonly noPageText: string;
  readonly isBusy: boolean;
  readonly onFill: (itemId: string) => void;
}

/** What fits the current page. Enter fills the first item, so one key is enough in most cases. */
export function CurrentSite(props: CurrentSiteProps) {
  let list: HTMLDivElement | undefined;
  const items = () => props.items ?? [];
  const choose = (itemId: string) => {
    if (!props.isBusy) props.onFill(itemId);
  };
  const keys = createListKeys({
    ids: () => items().map(({ itemId }) => itemId),
    onChoose: choose,
  });
  createEffect(() => {
    if (items().length > 0) list?.focus();
  });
  createEffect(() => {
    const active = keys.active();
    if (active !== null) {
      document.getElementById(rowId(active))?.scrollIntoView({ block: "nearest" });
    }
  });

  return (
    <section class="site" aria-labelledby="site-title">
      <h1 id="site-title" class="section-title">
        <span class={props.host === null ? undefined : "visually-hidden"}>
          {t("popup.thisSite")}
        </span>
        <Show when={props.host}>
          <span class="host">{props.host}</span>
        </Show>
      </h1>
      <Show
        when={items().length > 0}
        fallback={
          <Show when={props.items !== null}>
            <p class="empty">{props.host === null ? props.noPageText : t("fill.noMatch")}</p>
          </Show>
        }
      >
        <div
          ref={list}
          role="listbox"
          tabindex={0}
          class="list"
          aria-labelledby="site-title"
          aria-busy={props.isBusy}
          aria-activedescendant={rowId(keys.active() ?? "")}
          onKeyDown={keys.onKeyDown}
        >
          <For each={items()}>
            {(item, index) => (
              <ItemRow
                item={item}
                isActive={item.itemId === keys.active()}
                position={index() + 1}
                count={items().length}
                action={t("action.fill")}
                onChoose={choose}
                onHover={keys.setActive}
              />
            )}
          </For>
        </div>
      </Show>
    </section>
  );
}
