import * as v from "valibot";
import { fromBase64 } from "./base64.ts";
import type { Cache, CachedFolder, CachedItem } from "./cache.ts";
import type { Core } from "./core.ts";

// Encrypted records as the server sends them.

const revision = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const time = v.pipe(v.number(), v.safeInteger());
const id = v.pipe(v.string(), v.uuid(), v.toLowerCase());
export const envelope = v.pipe(v.string(), v.base64(), v.transform(fromBase64));

const common = {
  ...{ id, envelope, revision_id: revision, schema_version: v.number() },
  ...{ deleted_at: v.nullable(time), updated_at: time },
};

export const itemSchema = v.pipe(
  v.object({
    ...{ ...common, created_at: time },
    ...{ folder_id: v.nullable(id), collection_id: v.nullable(id) },
  }),
  v.transform(
    (it): CachedItem => ({
      ...{ id: it.id, folderId: it.folder_id, collectionId: it.collection_id },
      ...{ revision: it.revision_id, schemaVersion: it.schema_version, envelope: it.envelope },
      ...{ deletedAt: it.deleted_at, createdAt: it.created_at, updatedAt: it.updated_at },
    }),
  ),
);
export const folderSchema = v.pipe(
  v.object(common),
  v.transform(
    (it): CachedFolder => ({
      ...{ id: it.id, revision: it.revision_id, schemaVersion: it.schema_version },
      ...{ envelope: it.envelope, deletedAt: it.deleted_at, updatedAt: it.updated_at },
    }),
  ),
);

/** Names that the ciphertext is bound to. Every client has to use them, see docs/contracts.md. */
export const itemRecord = (userId: string, itemId: string) => [userId, itemId, "item"] as const;
export const folderRecord = (userId: string, folderId: string) =>
  [userId, folderId, "folder"] as const;

/** What is in a folder's envelope. Everything but the name is kept as it is. */
export interface FolderJson {
  readonly name: string;
  readonly item_version?: number;
  readonly [key: string]: unknown;
}
export interface LocalFolder {
  readonly id: string;
  readonly revision: number;
  readonly envelope: Uint8Array;
}
/** All folders as they are now, with the changes that the server does not have yet. */
export async function localFolders(
  cache: Pick<Cache, "folders" | "folderQueue">,
): Promise<LocalFolder[]> {
  const [stored, queue] = await Promise.all([cache.folders(), cache.folderQueue()]);
  const folders = new Map<string, LocalFolder>();
  for (const { id, revision, envelope, deletedAt } of stored) {
    if (deletedAt === null) folders.set(id, { id, revision, envelope });
  }
  for (const { id, expectedRevision: revision, envelope } of queue) {
    folders.set(id, { id, revision, envelope });
  }
  return [...folders.values()];
}
/** `null` for one that is deleted or damaged. */
export function openFolder(
  core: Core,
  handle: number,
  userId: string,
  { id, envelope }: LocalFolder,
): FolderJson | null {
  try {
    const text = core.decrypt_text(handle, envelope, ...folderRecord(userId, id));
    const folder = JSON.parse(text) as Partial<FolderJson> | null;
    return typeof folder?.name === "string" ? (folder as FolderJson) : null;
  } catch {
    return null;
  }
}
