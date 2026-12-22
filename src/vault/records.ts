import * as v from "valibot";
import { fromBase64 } from "./base64.ts";
import type { CachedFolder, CachedItem } from "./cache.ts";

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
