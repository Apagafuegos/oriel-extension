import { createMemo, createSignal, For, type JSX, onMount, Show } from "solid-js";
import type { ItemLabels, Payload, ReplyPayload } from "@/src/protocol/messages.ts";
import { type Client, codeOf } from "./client.ts";
import { Chip, Confirm, IconButton, TextField, ViewHeader } from "./controls.tsx";
import { errorText, t } from "./i18n.ts";
import { markOf, nextWanted, type Share, shareOf } from "./marks.ts";
import type { Picks } from "./Search.tsx";

// The folder, the tags and the star of many items at once. Nothing changes before the user saves.

/** In the question before they go to the trash. */
const MOST_NAMES = 8;

export interface ArrangeProps {
  readonly client: Pick<Client, "send">;
  readonly picks: Picks;
  readonly onBack: () => void;
  /** With a text that says what was done. */
  readonly onDone: (text: string) => void;
}

export function Arrange(props: ArrangeProps): JSX.Element {
  const [items, setItems] = createSignal<readonly ItemLabels[] | null>(null);
  const [known, setKnown] = createSignal<ReplyPayload<"labels/list">>({ folders: [], tags: [] });
  const [folder, setFolder] = createSignal<string | null | undefined>(undefined);
  const [newFolder, setNewFolder] = createSignal("");
  /** Whether all or none will have it, by tag. */
  const [wanted, setWanted] = createSignal<ReadonlyMap<string, boolean>>(new Map());
  const [newTag, setNewTag] = createSignal("");
  const [favorite, setFavorite] = createSignal<boolean | undefined>(undefined);
  const [isDeleting, setDeleting] = createSignal(false);
  const [isBusy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  function fail(failure: unknown): void {
    const code = codeOf(failure);
    // Then the screen for unlocking is about to come.
    if (code !== "VaultLocked") setError(errorText(code));
  }
  onMount(async () => {
    try {
      const [all, labels] = await Promise.all([
        props.client.send("items/labels", { query: "" }),
        props.client.send("labels/list", {}),
      ]);
      setKnown(labels);
      setItems(all.filter(({ itemId }) => props.picks.has(itemId)));
    } catch (failure) {
      fail(failure);
    }
  });

  const share = (has: (it: ItemLabels) => boolean): Share => shareOf(items() ?? [], has);
  const part = (has: (it: ItemLabels) => boolean) => {
    const all = items() ?? [];
    return `${all.filter(has).length}/${all.length}`;
  };
  const tags = createMemo(() => {
    const names = known().tags.map((it) => it.name);
    // New ones come last, where the user has just typed.
    return [...names, ...[...wanted().keys()].filter((it) => !names.includes(it))];
  });
  const isChanged = () =>
    folder() !== undefined ||
    favorite() !== undefined ||
    wanted().size > 0 ||
    newFolder().trim() !== "" ||
    newTag().trim() !== "";

  const folderShare = (id: string | null) => share((it) => it.folderId === id);
  const folderMark = (id: string | null) => {
    if (newFolder().trim() !== "") return "none";
    if (folder() === undefined) return folderShare(id);
    return folder() === id ? "added" : "none";
  };
  function chooseFolder(id: string | null): void {
    setNewFolder("");
    // Choosing it again takes the choice back. Where all are already, there is nothing to choose.
    setFolder(folder() === id || folderShare(id) === "all" ? undefined : id);
  }

  const tagShare = (tag: string) => share((it) => it.tags.includes(tag));
  function setTag(tag: string, to: boolean | undefined): void {
    const next = new Map(wanted());
    if (to === undefined) next.delete(tag);
    else next.set(tag, to);
    setWanted(next);
  }
  /** Returns what is chosen then. Another spelling of a tag is that tag. */
  function addTag(): ReadonlyMap<string, boolean> {
    const typed = newTag().trim();
    if (typed === "") return wanted();
    const tag = tags().find((it) => it.toLowerCase() === typed.toLowerCase()) ?? typed;
    setNewTag("");
    setTag(tag, tagShare(tag) === "all" ? undefined : true);
    return wanted();
  }

  async function run(work: () => Promise<string>): Promise<void> {
    if (isBusy()) return;
    setBusy(true);
    setError(null);
    try {
      props.onDone(await work());
    } catch (failure) {
      fail(failure);
    } finally {
      setBusy(false);
    }
  }
  const itemIds = () => [...props.picks.keys()];
  function save(event: SubmitEvent): void {
    event.preventDefault();
    if (!isChanged()) return;
    const chosen = [...addTag()];
    const only = (to: boolean) => chosen.filter((it) => it[1] === to).map((it) => it[0]);
    const [place, star, name] = [folder(), favorite(), newFolder().trim()];
    const change: Payload<"items/arrange"> = {
      ...{ itemIds: itemIds(), addTags: only(true), removeTags: only(false) },
      ...(place === undefined ? {} : { folderId: place ?? ("none" as const) }),
      ...(name === "" ? {} : { newFolder: name }),
      ...(star === undefined ? {} : { favorite: star }),
    };
    void run(async () =>
      t("pick.done", { count: await props.client.send("items/arrange", change) }),
    );
  }
  const moveToTrash = () =>
    run(async () => {
      const count = await props.client.send("items/delete-many", { itemIds: itemIds() });
      return t("pick.trashed", { count });
    });
  const names = () => {
    const all = [...props.picks.values()];
    const more = all.length - MOST_NAMES;
    return all.slice(0, MOST_NAMES).join(", ") + (more > 0 ? ` +${more}` : "");
  };

  return (
    <>
      <ViewHeader title={t("pick.count", { count: props.picks.size })} onBack={props.onBack} />
      <p class="error message" role="alert">
        {error()}
      </p>
      <Show
        when={!isDeleting()}
        fallback={
          <div class="form">
            <Confirm
              question={t("pick.trashConfirm")}
              detail={names()}
              action={t("pick.toTrash")}
              onConfirm={() => void moveToTrash()}
              onCancel={() => setDeleting(false)}
            />
          </div>
        }
      >
        <Show when={items()}>
          <form class="form" noValidate onSubmit={save}>
            <fieldset class="chips">
              <legend class="label">{t("edit.folder")}</legend>
              <Chip
                isRound
                label={t("edit.noFolder")}
                mark={folderMark(null)}
                share={part((it) => it.folderId === null)}
                onClick={() => chooseFolder(null)}
              />
              <For each={known().folders}>
                {({ id, name }) => (
                  <Chip
                    isRound
                    label={name}
                    mark={folderMark(id)}
                    share={part((it) => it.folderId === id)}
                    onClick={() => chooseFolder(id)}
                  />
                )}
              </For>
            </fieldset>
            <TextField
              label={t("organize.newFolder")}
              value={newFolder()}
              onInput={(value) => {
                setNewFolder(value);
                setFolder(undefined);
              }}
            />
            <Show when={tags().length > 0}>
              <fieldset class="chips">
                <legend class="label">{t("organize.tags")}</legend>
                <For each={tags()}>
                  {(tag) => (
                    <Chip
                      label={tag}
                      mark={markOf(tagShare(tag), wanted().get(tag))}
                      share={part((it) => it.tags.includes(tag))}
                      onClick={() => setTag(tag, nextWanted(tagShare(tag), wanted().get(tag)))}
                    />
                  )}
                </For>
              </fieldset>
            </Show>
            <TextField
              label={t("edit.newTag")}
              value={newTag()}
              onInput={setNewTag}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.isComposing || newTag().trim() === "") return;
                // It would save as well.
                event.preventDefault();
                addTag();
              }}
            >
              <IconButton icon="action.add" label={t("edit.addTag")} onClick={() => addTag()} />
            </TextField>
            <div class="chips">
              <Chip
                label={t("edit.favorite")}
                share={part((it) => it.favorite)}
                mark={markOf(
                  share((it) => it.favorite),
                  favorite(),
                )}
                onClick={() =>
                  setFavorite(
                    nextWanted(
                      share((it) => it.favorite),
                      favorite(),
                    ),
                  )
                }
              />
            </div>
            <div class="form-foot two">
              <button type="button" class="button" onClick={() => setDeleting(true)}>
                {t("pick.toTrash")}
              </button>
              <button type="submit" class="button primary" disabled={isBusy() || !isChanged()}>
                {t("action.save")}
              </button>
            </div>
          </form>
        </Show>
      </Show>
    </>
  );
}
