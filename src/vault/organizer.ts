import { ProtocolError } from "@/src/protocol/errors.ts";
import type { Payload, ReplyPayload } from "@/src/protocol/messages.ts";
import type { Items } from "./items.ts";
import type { Labels, Mutations } from "./mutations.ts";
import type { FolderJson } from "./records.ts";

// Folders and tags, and changes to many items at once. None of this shows a secret, so it needs no
// confirmation. It does the same as `organize.rs` of `oriel-core`, which the other apps use.

export interface OrganizerOptions {
  readonly items: Pick<Items, "sorting">;
  readonly mutations: Pick<Mutations, "rearrange">;
  readonly now: () => number;
}
type Kind = Payload<"labels/delete">["kind"];

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
const isSame = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const without = (tags: readonly string[], tag: string) => tags.filter((it) => it !== tag);

export function createOrganizer({ items, mutations, now }: OrganizerOptions) {
  const created = (name: string): FolderJson => ({
    ...{ schema_version: 1, item_version: 1, created_at: now(), updated_at: now(), name },
  });

  /** The folder with this name, and what to store if it is new. */
  async function folderNamed(text: string) {
    const name = text.trim();
    const { folders } = await items.sorting();
    const known = folders.find((it) => isSame(it.name, name));
    if (known !== undefined) return { id: known.id, folders: [] };
    const id: string = crypto.randomUUID();
    return { id, folders: [{ id, edit: () => created(name) }] };
  }

  async function renameFolder(id: string, name: string): Promise<void> {
    const { folders } = await items.sorting();
    if (!folders.some((it) => it.id === id)) throw new ProtocolError("NotFound");
    const twin = folders.find((it) => it.id !== id && isSame(it.name, name));
    if (twin !== undefined) return emptyFolder(id, twin.id);
    const edit = (before: FolderJson | null): FolderJson => ({
      ...(before ?? created(name)),
      ...{ name, item_version: (before?.item_version ?? 0) + 1, updated_at: now() },
    });
    await mutations.rearrange({ itemIds: [], edit: (it) => it, folders: [{ id, edit }] });
  }

  /** Deletes a folder. Its items go to another one, or stay without. */
  async function emptyFolder(id: string, to: string | null): Promise<void> {
    const { items: all } = await items.sorting();
    await mutations.rearrange({
      itemIds: all.filter((it) => it.folderId === id).map((it) => it.itemId),
      edit: (it) => (it.folderId === id ? { ...it, folderId: to } : it),
      folders: [{ id, edit: () => null }],
    });
  }

  async function editTag(
    tag: string,
    change: (tags: readonly string[]) => readonly string[],
  ): Promise<void> {
    const { items: all } = await items.sorting();
    await mutations.rearrange({
      itemIds: all.filter((it) => it.tags.includes(tag)).map((it) => it.itemId),
      edit: (it) => (it.tags.includes(tag) ? { ...it, tags: change(it.tags) } : it),
    });
  }

  async function renameTag(tag: string, wanted: string): Promise<string> {
    const { items: all } = await items.sorting();
    // Another spelling of the tag itself is what the user wants to change.
    const twin = all.flatMap((it) => it.tags).find((it) => it !== tag && isSame(it, wanted));
    const name = twin ?? wanted;
    if (name === tag) return name;
    await editTag(tag, (tags) =>
      tags.includes(name) ? without(tags, tag) : tags.map((it) => (it === tag ? name : it)),
    );
    return name;
  }

  return {
    async list(): Promise<ReplyPayload<"labels/list">> {
      const { items: all, folders } = await items.sorting();
      const [inFolder, tagged] = [new Map<string, number>(), new Map<string, number>()];
      const add = (counts: Map<string, number>, key: string) =>
        counts.set(key, (counts.get(key) ?? 0) + 1);
      for (const { folderId, tags } of all) {
        if (folderId !== null) add(inFolder, folderId);
        for (const tag of new Set(tags)) add(tagged, tag);
      }
      const tags = [...tagged].map(([name, count]) => ({ id: name, name, count }));
      return {
        folders: folders.map((it) => ({ ...it, count: inFolder.get(it.id) ?? 0 })),
        tags: tags.sort((a, b) => collator.compare(a.name, b.name)),
      };
    },

    async arrange(change: Payload<"items/arrange">): Promise<number> {
      const { itemIds, addTags, removeTags, newFolder, favorite } = change;
      const place = newFolder === undefined ? null : await folderNamed(newFolder);
      const wanted = change.folderId === "none" ? null : change.folderId;
      const folderId = place?.id ?? wanted;
      return mutations.rearrange({
        itemIds,
        edit(before): Labels {
          const kept = before.tags.filter((it) => !removeTags.includes(it));
          return {
            folderId: folderId === undefined ? before.folderId : folderId,
            tags: [...new Set([...kept, ...addTags.map((it) => it.trim())])],
            favorite: favorite ?? before.favorite,
          };
        },
        folders: place?.folders ?? [],
      });
    },

    /** One that is called so already is used. */
    async addFolder(name: string): Promise<void> {
      const { folders } = await folderNamed(name);
      if (folders.length > 0) await mutations.rearrange({ itemIds: [], edit: (it) => it, folders });
    },
    /** Resolves to the name that it has now, which may be that of a twin. */
    async rename(kind: Kind, id: string, text: string): Promise<string> {
      const name = text.trim();
      if (kind === "tag") return renameTag(id, name);
      await renameFolder(id, name);
      return name;
    },
    /** The items stay. */
    remove: (kind: Kind, id: string): Promise<void> =>
      kind === "folder" ? emptyFolder(id, null) : editTag(id, (tags) => without(tags, id)),
  };
}
export type Organizer = ReturnType<typeof createOrganizer>;
