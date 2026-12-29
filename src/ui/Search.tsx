import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  type JSX,
  on,
  onMount,
  Show,
} from "solid-js";
import type { ItemSummary, Payload, ReplyPayload } from "@/src/protocol/messages.ts";
import { type Client, codeOf } from "./client.ts";
import { ItemRow, rowId } from "./ItemRow.tsx";
import { errorText, t } from "./i18n.ts";
import { createListKeys } from "./list-keys.ts";
import { ShowAll } from "./ShowAll.tsx";
import { VirtualList } from "./VirtualList.tsx";

// The whole vault, filtered by what the user types. The background answers with pages of 100, and
// only the rows around the viewport are in the DOM.

const PAGE = 100;
/** The height of a row in `base.css`, so that the scrollbar matches the rendered rows. */
const ROW_HEIGHT = 56;
const LIST_HEIGHT = 420;
/** Below the last row, see `.list`. */
const LIST_PADDING = 8;
/** The protocol refuses longer queries, see "items/search" in `messages.ts`. */
const MAX_QUERY = 256;

export interface SearchProps {
  readonly client: Pick<Client, "send">;
  /** What the user looked for before they opened an item. */
  readonly initialQuery?: string;
  readonly onQuery?: (query: string) => void;
  readonly onChoose: (itemId: string) => void;
  /** Names of the items that are picked, by ID. `null` while nobody is picking. */
  readonly picks?: Picks | null;
  readonly onPicks?: (picks: Picks | null) => void;
  /** Changes what is picked. */
  readonly onChange?: () => void;
  readonly onOrganize?: () => void;
  /** Also finds what the tags of this browser leave out. */
  readonly isAll?: boolean;
  readonly onShowAll?: () => void;
  /** What the shown items are tagged with. */
  readonly tagNames?: string;
}
export type Picks = ReadonlyMap<string, string>;

export function Search(props: SearchProps): JSX.Element {
  const listId = createUniqueId();
  const [query, setQuery] = createSignal(props.initialQuery ?? "");
  const [total, setTotal] = createSignal(0);
  /** How many more there are without the tags of this browser. */
  const [hidden, setHidden] = createSignal(0);
  /** The query that the results on screen belong to. `null` before the first answer. */
  const [answered, setAnswered] = createSignal<string | null>(null);
  const [pages, setPages] = createSignal<ReadonlyMap<number, readonly ItemSummary[]>>(new Map());
  const [error, setError] = createSignal<string | null>(null);
  /** To find what still has to be sorted. Only while picking. */
  const [labels, setLabels] = createSignal<ReplyPayload<"labels/list">>({ folders: [], tags: [] });
  const [labelsOf, setLabelsOf] = createSignal<ReadonlyMap<string, string>>(new Map());
  const [within, setWithin] = createSignal<Payload<"labels/delete"> | null>(null);
  const filter = () => {
    const it = within();
    return { query: query(), ...(it === null ? {} : { within: it }) };
  };
  let field: HTMLInputElement | undefined;
  // The newest query. Answers of an older one are dropped, whatever order they arrive in.
  let version = 0;
  // The first answer of a query replaces the old results. Until then they stay on screen.
  let isPending = true;
  // The pages that are already on the way, so that every page is requested once per query.
  let requested = new Set<number>();

  const itemAt = (index: number): ItemSummary | undefined => {
    if (!Number.isInteger(index) || index < 0) return undefined;
    return pages().get(Math.floor(index / PAGE))?.[index % PAGE];
  };

  const isPicking = () => (props.picks ?? null) !== null;
  /** Whoever sorts items also needs those that have no tag yet. */
  const isAll = () => props.isAll === true || isPicking();
  function choose(itemId: string, name: string): void {
    if (!isPicking()) {
      props.onChoose(itemId);
      return;
    }
    const picks = new Map(props.picks);
    if (!picks.delete(itemId)) picks.set(itemId, name);
    props.onPicks?.(picks);
  }
  /** Of this search. What was picked before stays. */
  async function pickAll(): Promise<void> {
    const asked = version;
    try {
      const found = await props.client.send("items/labels", filter());
      if (asked !== version || !isPicking()) return;
      const added = found.map(({ itemId, name }) => [itemId, name] as const);
      props.onPicks?.(new Map([...(props.picks ?? []), ...added]));
    } catch (cause) {
      const code = codeOf(cause);
      if (code !== "VaultLocked") setError(errorText(code));
    }
  }

  const keys = createListKeys({
    // Only string indexes, because the rows that are not loaded have no item ID yet.
    ids: () => {
      const all: string[] = [];
      for (let index = 0; index < total(); index += 1) all.push(String(index));
      return all;
    },
    onChoose: (id) => {
      const item = itemAt(Number(id));
      if (item !== undefined) choose(item.itemId, item.name);
    },
  });

  const activeItem = createMemo(() => {
    const active = keys.active();
    return active === null ? undefined : itemAt(Number(active));
  });
  const activeIndex = () => {
    const active = keys.active();
    return active === null ? -1 : Number(active);
  };
  const activeDescendant = () => {
    const item = activeItem();
    return item === undefined ? undefined : rowId(item.itemId);
  };

  async function load(pageIndex: number): Promise<void> {
    const asked = version;
    requested.add(pageIndex);
    try {
      const answer = await props.client.send("items/search", {
        ...filter(),
        ...(isAll() ? { all: true } : {}),
        offset: pageIndex * PAGE,
        limit: PAGE,
      });
      if (asked !== version) return;
      const isFirst = isPending;
      isPending = false;
      batch(() => {
        setPages((previous) => new Map(isFirst ? [] : previous).set(pageIndex, answer.items));
        setTotal(answer.total);
        setHidden(answer.hidden ?? 0);
        setAnswered(query());
        setError(null);
      });
      // The best results are at the top, wherever the user was in the old ones.
      if (isFirst) document.getElementById(listId)?.scrollTo(0, 0);
    } catch (cause) {
      if (asked !== version) return;
      // Scrolling back to it asks again.
      requested.delete(pageIndex);
      const code = codeOf(cause);
      // The parent shows the unlock screen for a locked vault.
      if (code !== "VaultLocked") setError(errorText(code));
    }
  }

  function loadRange(from: number, to: number): void {
    const firstPage = Math.floor(from / PAGE);
    const lastPage = Math.floor(Math.max(from, to - 1) / PAGE);
    for (let page = firstPage; page <= lastPage; page += 1) {
      if (!requested.has(page)) void load(page);
    }
  }

  function updateQuery(value: string): void {
    setQuery(value);
    props.onQuery?.(value);
    restart();
  }
  function restart(): void {
    version += 1;
    requested = new Set();
    isPending = true;
    keys.setActive(null);
    void load(0);
  }

  function narrow(value: string): void {
    const [kind, ...rest] = value.split(":");
    const isLabel = kind === "folder" || kind === "tag";
    setWithin(isLabel ? { kind, id: rest.join(":") } : null);
    restart();
  }
  async function loadLabels(): Promise<void> {
    try {
      const [all, sorted] = await Promise.all([
        props.client.send("labels/list", {}),
        props.client.send("items/labels", { query: "" }),
      ]);
      const folders = new Map(all.folders.map(({ id, name }) => [id, name]));
      const textOf = (it: (typeof sorted)[number]) => {
        const folder = it.folderId === null ? undefined : folders.get(it.folderId);
        return [folder, it.tags.join(", ")].filter(Boolean).join(" · ");
      };
      setLabels(all);
      setLabelsOf(new Map(sorted.map((it) => [it.itemId, textOf(it)])));
    } catch (cause) {
      const code = codeOf(cause);
      if (code !== "VaultLocked") setError(errorText(code));
    }
  }
  createEffect(
    on(isPicking, (is) => {
      if (is) void loadLabels();
      else if (within() !== null) narrow("");
    }),
  );
  createEffect(on(isAll, () => restart(), { defer: true }));
  function startPicking(is: boolean): void {
    props.onPicks?.(is ? new Map() : null);
    field?.focus();
  }

  const emptyText = () => {
    if (hidden() > 0) return t("tags.none", { names: props.tagNames ?? "" });
    return answered() === "" ? t("search.empty") : t("search.none");
  };

  onMount(() => {
    field?.focus();
    // So that typing starts a new search.
    field?.select();
    void load(0);
  });

  return (
    <div class="search">
      <div class="search-row">
        <input
          ref={(element) => {
            field = element;
          }}
          type="search"
          class="input"
          role="combobox"
          aria-label={t("search.label")}
          placeholder={t("search.label")}
          aria-expanded={total() > 0}
          aria-controls={total() > 0 ? listId : undefined}
          aria-activedescendant={activeDescendant()}
          autocomplete="off"
          maxLength={MAX_QUERY}
          value={query()}
          onInput={(event) => updateQuery(event.currentTarget.value)}
          onKeyDown={keys.onKeyDown}
        />
      </div>
      <Show when={props.onPicks !== undefined}>
        <div class="search-tools">
          <Show
            when={isPicking()}
            fallback={
              <>
                <button type="button" class="button" onClick={() => startPicking(true)}>
                  {t("pick.several")}
                </button>
                <button type="button" class="button" onClick={() => props.onOrganize?.()}>
                  {t("organize.title")}
                </button>
              </>
            }
          >
            <select
              class="input"
              aria-label={t("organize.title")}
              onChange={(event) => narrow(event.currentTarget.value)}
            >
              <option value="">{t("organize.all")}</option>
              <Show when={labels().folders.length > 0}>
                <optgroup label={t("organize.folders")}>
                  <option value="folder:none">{t("edit.noFolder")}</option>
                  <For each={labels().folders}>
                    {({ id, name }) => <option value={`folder:${id}`}>{name}</option>}
                  </For>
                </optgroup>
              </Show>
              <Show when={labels().tags.length > 0}>
                <optgroup label={t("organize.tags")}>
                  <For each={labels().tags}>
                    {({ id, name }) => <option value={`tag:${id}`}>{name}</option>}
                  </For>
                </optgroup>
              </Show>
            </select>
            <button type="button" class="button" onClick={() => startPicking(false)}>
              {t("action.cancel")}
            </button>
          </Show>
        </div>
      </Show>
      <div role="status" class="visually-hidden">
        {answered() === null ? "" : t("search.results", { count: total() })}
      </div>
      <Show when={error()}>{(text) => <p class="error message">{text()}</p>}</Show>
      <Show when={answered() !== null && total() === 0}>
        <p class="empty">{emptyText()}</p>
      </Show>
      <Show when={total() > 0}>
        <VirtualList
          id={listId}
          label={t("search.label")}
          count={total()}
          rowHeight={ROW_HEIGHT}
          height={Math.min(LIST_HEIGHT, total() * ROW_HEIGHT + LIST_PADDING)}
          activeIndex={activeIndex()}
          onRange={loadRange}
        >
          {(index) => {
            const item = itemAt(index);
            // A row that is not loaded yet keeps the place, so the scrollbar does not jump.
            if (item === undefined) return <div class="row" aria-hidden="true" />;
            return (
              <ItemRow
                item={item}
                isActive={index === activeIndex()}
                position={index + 1}
                count={total()}
                labels={isPicking() ? labelsOf().get(item.itemId) : undefined}
                isPicked={isPicking() ? props.picks?.has(item.itemId) : undefined}
                onChoose={() => choose(item.itemId, item.name)}
                onHover={() => keys.setActive(String(index))}
              />
            );
          }}
        </VirtualList>
      </Show>
      <Show when={hidden() > 0}>
        <ShowAll
          hidden={hidden()}
          onShowAll={() => {
            props.onShowAll?.();
            field?.focus();
          }}
        />
      </Show>
      <Show when={props.picks}>
        {(picks) => (
          <div class="pick-bar">
            <span class="pick-count" role="status">
              {t("pick.count", { count: picks().size })}
            </span>
            <button type="button" class="button quiet" onClick={() => void pickAll()}>
              {t("pick.all")}
            </button>
            <button
              type="button"
              class="button primary"
              disabled={picks().size === 0}
              onClick={() => props.onChange?.()}
            >
              {t("pick.change")}
            </button>
          </div>
        )}
      </Show>
    </div>
  );
}
