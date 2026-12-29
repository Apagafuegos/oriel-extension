import { ProtocolError } from "@/src/protocol/errors.ts";
import type { Part } from "@/src/protocol/kinds.ts";
import type {
  Countdown,
  ItemSummary,
  Payload,
  ReplyPayload,
  TagFilter,
} from "@/src/protocol/messages.ts";
import type { AutofillVault, Suggestion } from "./autofill.ts";
import type { Cache } from "./cache.ts";
import type { Core } from "./core.ts";
import { fromDraft, toDraft } from "./item-draft.ts";
import {
  fieldsOf,
  guardedParts,
  type LoginUri,
  partsOf,
  TOTP_FIELD,
  type VaultItem,
} from "./item-fields.ts";
import type { Labels, Mutations } from "./mutations.ts";
import { itemRecord, localFolders, openFolder } from "./records.ts";
import type { Session } from "./session.ts";

// The unlocked vault, as the pages of the extension and autofill see it. Names, user names and
// addresses of all items stay in memory while the vault is open. Everything else is decrypted for
// one action and then forgotten.

/** Decrypted at once. Other work gets its turn in between. */
const CHUNK = 250;
/** Items whose addresses are compared with a page at once. */
const BLOCK = 128;
/** How many origins to remember the matching items of. */
const MAX_ORIGINS = 50;
const DEFAULT_RULE = JSON.stringify("base_domain");

const TYPES = {
  ...{ login: "login", api_key: "apiKey", payment_card: "paymentCard" },
  ...{ identity: "identity", secure_note: "secureNote", ssh_key: "sshKey" },
} as const satisfies Record<string, ItemSummary["itemType"]>;

/** What `decrypt_item_summaries` tells about an item. */
interface Row {
  readonly id: string;
  readonly kind: string;
  readonly name: string;
  readonly subtitle?: string;
  readonly uris: readonly LoginUri[];
  readonly folder_id?: string;
  readonly tags?: readonly string[];
  readonly favorite?: boolean;
  readonly deleted_at?: number;
}
interface Details {
  readonly kinds: readonly Part[];
  readonly guarded: readonly Part[];
  readonly uris: readonly LoginUri[];
}
/** A passkey in a login. Holds nothing secret. */
export interface SavedPasskey {
  readonly itemId: string;
  /** Of the item. */
  readonly name: string;
  readonly credentialId: string;
  readonly username: string;
  readonly isDiscoverable: boolean;
  readonly hidden?: true;
}
/** What `webauthn_list` tells about a passkey. */
interface ListedPasskey {
  readonly credential_id: string;
  readonly rp_id: string;
  readonly user_name: string | null;
  readonly user_display_name: string | null;
  readonly discoverable: boolean;
  /** Whether this version can sign with it. */
  readonly usable: boolean;
}
interface Entry {
  /** Changes with the ciphertext. */
  readonly version: string;
  readonly summary: ItemSummary;
  readonly uris: readonly LoginUri[];
  readonly labels: Labels;
  /** Names, user names and hosts in the form in which they are searched. */
  readonly text: string;
  details?: Promise<Details>;
  passkeys?: readonly ListedPasskey[];
}
interface Match {
  readonly schemeDowngrade: boolean;
  readonly exactHost: boolean;
  /** Host of the saved address. */
  readonly host: string;
}
interface Index {
  readonly entries: ReadonlyMap<string, Entry>;
  /** By name. */
  readonly sorted: readonly Entry[];
  readonly folders: readonly { readonly id: string; readonly name: string }[];
  readonly tags: ReadonlySet<string>;
  readonly matches: Map<string, Promise<ReadonlyMap<string, Match>>>;
}

const normalize = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const hostOf = (uri: string) => {
  const url = uri.includes("://") ? uri : `https://${uri}`;
  return URL.canParse(url) ? new URL(url).hostname : uri;
};
const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

export interface Sorting {
  readonly items: readonly (Labels & { readonly itemId: string; readonly name: string })[];
  readonly folders: readonly { readonly id: string; readonly name: string }[];
}

type Within = Payload<"labels/delete">;

export interface ItemsOptions {
  readonly session: Pick<Session, "run" | "isLocked">;
  readonly cache: Pick<Cache, "items" | "queue" | "folders" | "folderQueue">;
  readonly mutations: Pick<Mutations, "read" | "save">;
  readonly now: () => number;
  /** Whether the user has just confirmed who they are for an item with `reprompt`. */
  readonly isConfirmed: (itemId: string) => boolean;
  /** Lets the user unlock in the extension's own window. */
  readonly unlock: () => Promise<boolean>;
  /** The tags that the user has chosen for this browser, see `tag-filter.ts`. */
  readonly chosenTags?: () => Promise<readonly string[]>;
}

export function createItems(options: ItemsOptions) {
  const { session, cache, mutations, now, isConfirmed, unlock } = options;
  const { chosenTags = async () => [] } = options;
  let index: Promise<Index> | null = null;
  /** What was already decrypted, so that a change costs only the items that it concerns. */
  let known: ReadonlyMap<string, Entry> = new Map();
  /** Goes up when the vault is locked, so that work in progress cannot bring anything back. */
  let epoch = 0;

  const toEntry = (row: Row, version: string): Entry | null => {
    const itemType = Object.hasOwn(TYPES, row.kind) ? TYPES[row.kind as keyof typeof TYPES] : null;
    // Of a newer version, or in the trash.
    if (itemType === null || row.deleted_at !== undefined) return null;
    const { id: itemId, name, subtitle = "", uris, tags = [] } = row;
    const labels = { folderId: row.folder_id ?? null, tags, favorite: row.favorite ?? false };
    const text = normalize([name, subtitle, ...uris.map(({ uri }) => hostOf(uri))].join("\n"));
    return { version, uris, labels, text, summary: { itemId, itemType, name, subtitle } };
  };

  /** All items as they are now, with the changes that the server does not have yet. */
  async function readEnvelopes() {
    const [items, queue] = await Promise.all([cache.items(), cache.queue()]);
    const current = new Map<string, { version: string; envelope: Uint8Array }>();
    for (const { id, revision, envelope, deletedAt } of items) {
      if (deletedAt === null) current.set(id, { version: `r${revision}`, envelope });
    }
    for (const { id, writeId, envelope } of queue) {
      if (envelope === null) current.delete(id);
      else current.set(id, { version: `w${writeId}`, envelope });
    }
    return current;
  }

  async function build(): Promise<Index> {
    const started = epoch;
    const [current, folders] = await Promise.all([readEnvelopes(), localFolders(cache)]);
    const entries = new Map<string, Entry>();
    const missing: [string, { version: string; envelope: Uint8Array }][] = [];
    for (const [id, it] of current) {
      const entry = known.get(id);
      if (entry?.version === it.version) entries.set(id, entry);
      else missing.push([id, it]);
    }
    for (let at = 0; at < missing.length; at += CHUNK) {
      if (at > 0) await new Promise((resolve) => setTimeout(resolve));
      const chunk = missing.slice(at, at + CHUNK);
      const result = await session.run((core, handle, userId) => {
        const records = chunk.map(([id]) => {
          const [tenant_id, item_id, field_path] = itemRecord(userId, id);
          return { tenant_id, item_id, field_path };
        });
        const envelopes = chunk.map(([, { envelope }]) => envelope);
        return core.decrypt_item_summaries(handle, JSON.stringify(records), envelopes);
      });
      // Damaged items are left out. The rest of the vault stays usable.
      for (const row of (JSON.parse(result) as { items: Row[] }).items) {
        const entry = toEntry(row, current.get(row.id)?.version ?? "");
        if (entry !== null) entries.set(row.id, entry);
      }
    }
    const named = await session.run((core, handle, userId) =>
      folders.flatMap((folder) => {
        const it = openFolder(core, handle, userId, folder);
        return it === null ? [] : [{ id: folder.id, name: it.name }];
      }),
    );
    if (epoch !== started) throw new ProtocolError("VaultLocked");
    known = entries;
    const byName = (a: { name: string }, b: { name: string }) => collator.compare(a.name, b.name);
    return {
      ...{ entries, matches: new Map(), folders: named.sort(byName) },
      tags: new Set([...entries.values()].flatMap(({ labels }) => labels.tags)),
      sorted: [...entries.values()].sort((a, b) => byName(a.summary, b.summary)),
    };
  }

  /** Throws while the vault is locked, also if everything needed is in memory. */
  async function load(): Promise<Index> {
    await session.run(() => {});
    if (index === null) {
      const building = build();
      index = building;
      building.catch(() => {
        if (index === building) index = null;
      });
    }
    return index;
  }

  async function tagFilter({ tags }: Index): Promise<TagFilter> {
    const wanted = await chosenTags();
    return {
      known: [...tags].sort(collator.compare),
      chosen: wanted.filter((it) => tags.has(it)),
      missing: wanted.filter((it) => !tags.has(it)),
    };
  }
  /**
   * Marks what this browser does not suggest. Nothing is left out here, because some callers need
   * the whole vault. If no chosen tag is left, everything is suggested, or the vault would look
   * empty.
   */
  async function marker(it: Index): Promise<(entry: Entry) => { readonly hidden?: true }> {
    const { chosen } = await tagFilter(it);
    return ({ labels: { tags } }) =>
      chosen.length === 0 || tags.some((tag) => chosen.includes(tag)) ? {} : { hidden: true };
  }
  /** What a new item gets, so that this browser suggests it. */
  async function tagsForNew(own: readonly string[] = []): Promise<readonly string[]> {
    const { chosen } = await tagFilter(await load());
    const [first] = chosen;
    return first === undefined || own.some((it) => chosen.includes(it)) ? own : [...own, first];
  }
  /** Leaves out an empty list, like everything that is not set. */
  const tagged = (tags: readonly string[]) => (tags.length === 0 ? {} : { tags });

  /** The whole item. Only for the action at hand. */
  async function open(itemId: string): Promise<{ item: VaultItem; revision: number } | null> {
    const local = await mutations.read(itemId);
    if (local === undefined) {
      await session.run(() => {});
      return null;
    }
    const json = await session.run((core, handle, userId) =>
      core.decrypt_item(handle, local.envelope, ...itemRecord(userId, itemId)),
    );
    return { item: JSON.parse(json) as VaultItem, revision: local.revision };
  }
  async function openOrThrow(itemId: string) {
    const opened = await open(itemId);
    if (opened === null) throw new ProtocolError("NotFound");
    return opened;
  }

  const isClosed = (item: VaultItem, itemId: string) =>
    item.reprompt === true && !isConfirmed(itemId);

  /** What an item can fill. Holds the names of its parts and no values. */
  function detailsOf(entry: Entry): Promise<Details> {
    if (entry.details === undefined) {
      const details = openOrThrow(entry.summary.itemId).then(({ item }): Details => {
        const bound = item.data.api_key?.bound_domains ?? [];
        const uris = bound.map((domain) => ({ uri: `https://${domain}`, match_rule: "host" }));
        const kinds = [...partsOf(item).keys()];
        return { kinds, guarded: guardedParts(item), uris: [...entry.uris, ...uris] };
      });
      entry.details = details;
      details.catch(() => {
        delete entry.details;
      });
    }
    return entry.details;
  }

  /** Reads the passkeys of all logins. The first time after unlocking, that opens each of them. */
  async function listPasskeys(): Promise<readonly { entry: Entry; passkey: ListedPasskey }[]> {
    const started = epoch;
    const { sorted } = await load();
    const logins = sorted.filter(({ summary }) => summary.itemType === "login");
    const missing = logins.filter(({ passkeys }) => passkeys === undefined);
    const envelopes = missing.length > 0 ? await readEnvelopes() : new Map();
    for (let at = 0; at < missing.length; at += CHUNK) {
      if (at > 0) await new Promise((resolve) => setTimeout(resolve));
      await session.run((core, handle, userId) => {
        for (const entry of missing.slice(at, at + CHUNK)) {
          const { itemId } = entry.summary;
          const envelope = envelopes.get(itemId)?.envelope;
          if (envelope === undefined) continue;
          try {
            const list = core.webauthn_list(handle, envelope, ...itemRecord(userId, itemId));
            entry.passkeys = JSON.parse(list) as ListedPasskey[];
          } catch {
            // Damaged. The others stay usable.
            entry.passkeys = [];
          }
        }
      });
    }
    if (epoch !== started) throw new ProtocolError("VaultLocked");
    return logins.flatMap((entry) => (entry.passkeys ?? []).map((passkey) => ({ entry, passkey })));
  }

  /** Items whose addresses fit an origin. Cards and identities have none. */
  function matchesFor(it: Index, origin: string): Promise<ReadonlyMap<string, Match>> {
    const cached = it.matches.get(origin);
    if (cached !== undefined) return cached;
    const found = findMatches(it, origin);
    if (it.matches.size >= MAX_ORIGINS) it.matches.clear();
    it.matches.set(origin, found);
    found.catch(() => it.matches.delete(origin));
    return found;
  }
  async function findMatches(it: Index, origin: string): Promise<ReadonlyMap<string, Match>> {
    const items = await Promise.all(
      it.sorted
        .filter(({ summary, uris }) => uris.length > 0 || summary.itemType === "apiKey")
        .map(async (entry) => {
          const { itemId, itemType } = entry.summary;
          // The hosts of an API key are not part of the summary.
          const { uris } = itemType === "apiKey" ? await detailsOf(entry) : entry;
          return { itemId, uris };
        }),
    );
    const matches = new Map<string, Match>();
    // The module names only the best match of a list. So it gets many items at once, and only
    // blocks with a match are split.
    const block = (core: Core, start: number) => {
      const search = (from: number, to: number): undefined => {
        const part = items.slice(from, to);
        const uris = part.flatMap((item) => item.uris);
        if (uris.length === 0) return;
        const result = JSON.parse(
          core.match_uris(`${origin}/`, JSON.stringify(uris), DEFAULT_RULE),
        ) as {
          readonly matched: boolean;
          readonly best_index: number | null;
          readonly scheme_downgrade: boolean;
          readonly exact_host_match: boolean;
        };
        if (!result.matched) return;
        const [only] = part;
        if (part.length > 1 || only === undefined) {
          const middle = (from + to) >> 1;
          search(from, middle);
          search(middle, to);
          return;
        }
        matches.set(only.itemId, {
          ...{ schemeDowngrade: result.scheme_downgrade, exactHost: result.exact_host_match },
          host: hostOf(uris[result.best_index ?? 0]?.uri ?? ""),
        });
      };
      search(start, Math.min(start + BLOCK, items.length));
    };
    for (let start = 0; start < items.length; start += BLOCK) {
      if (start > 0 && start % (8 * BLOCK) === 0)
        await new Promise((resolve) => setTimeout(resolve));
      await session.run((core) => block(core, start));
    }
    return matches;
  }

  /** Exact hosts first, and then by name. */
  async function loginsAt(origin: string) {
    const it = await load();
    const [matches, mark] = await Promise.all([matchesFor(it, origin), marker(it)]);
    const found = it.sorted.flatMap((entry) => {
      const match = matches.get(entry.summary.itemId);
      return match === undefined ? [] : [{ entry, match, mark: mark(entry) }];
    });
    return found.sort((a, b) => Number(b.match.exactHost) - Number(a.match.exactHost));
  }
  const savedHost = ({ exactHost, host }: Match) => (exactHost ? {} : { savedHost: host });

  async function codeOf(item: VaultItem, time: number) {
    const seed = item.data.login?.totp;
    if (!seed) throw new ProtocolError("NotFound");
    const seconds = Math.floor(time / 1000);
    const { code, period, remaining_secs } = await session.run((core: Core) => {
      try {
        return JSON.parse(core.totp_now(seed, BigInt(seconds))) as {
          readonly code: string;
          readonly period: number;
          readonly remaining_secs: number;
        };
      } catch {
        // The module's error may quote the seed.
        throw new ProtocolError("Malformed");
      }
    });
    return { code, validUntil: (seconds + remaining_secs) * 1000, periodSeconds: period };
  }

  /** The value of one field that `get` has listed. */
  async function reveal(
    itemId: string,
    field: string,
  ): Promise<{ value: string; countdown?: Countdown }> {
    const { item } = await openOrThrow(itemId);
    const found = fieldsOf(item).find((it) => it.field === field);
    if (found === undefined) throw new ProtocolError("NotFound");
    if (found.secret && isClosed(item, itemId)) throw new ProtocolError("ConfirmationNeeded");
    if (field !== TOTP_FIELD) return { value: found.value };
    const { code, ...countdown } = await codeOf(item, now());
    return { value: code, countdown };
  }

  const vault: AutofillVault = {
    ...{ isLocked: session.isLocked, unlock },
    async describe(itemId) {
      const entry = (await load()).entries.get(itemId);
      if (entry === undefined) return null;
      const { itemType } = entry.summary;
      const { kinds, guarded } = await detailsOf(entry);
      const purpose =
        itemType === "paymentCard" ? "card" : itemType === "identity" ? "identity" : "login";
      return { purpose, kinds, guarded, tags: entry.labels.tags };
    },
    async match(itemId, origin) {
      const it = await load();
      const itemType = it.entries.get(itemId)?.summary.itemType;
      if (itemType === "paymentCard" || itemType === "identity") return null;
      const match = (await matchesFor(it, origin)).get(itemId);
      return { matches: match !== undefined, schemeDowngrade: match?.schemeDowngrade ?? false };
    },
    async reveal(itemId, kinds) {
      const parts = partsOf((await openOrThrow(itemId)).item);
      return new Map([...parts].filter(([part]) => kinds.includes(part) && part !== "totp"));
    },
    async suggest(origin, purpose): Promise<Suggestion[]> {
      const describe = async (
        entry: Entry,
        match: Match | null,
        mark: { readonly hidden?: true },
      ): Promise<Suggestion> => {
        const { itemId, name, subtitle } = entry.summary;
        const { kinds } = await detailsOf(entry);
        const about = { ...(match === null ? {} : savedHost(match)), ...mark };
        return { itemId, name, subtitle, kinds, exactHost: match?.exactHost ?? true, ...about };
      };
      if (purpose === "login") {
        const logins = await loginsAt(origin);
        return Promise.all(logins.map(({ entry, match, mark }) => describe(entry, match, mark)));
      }
      const itemType = purpose === "card" ? "paymentCard" : "identity";
      const it = await load();
      const mark = await marker(it);
      return Promise.all(
        it.sorted
          .filter(({ summary }) => summary.itemType === itemType)
          .map((entry) => describe(entry, null, mark(entry))),
      );
    },
    codeAt: async (itemId, time) => codeOf((await openOrThrow(itemId)).item, time),
    async loginsFor(origin) {
      const logins = (await loginsAt(origin)).filter(
        ({ entry }) => entry.summary.itemType === "login",
      );
      return Promise.all(
        logins.map(async ({ entry: { summary } }) => {
          const { login } = (await openOrThrow(summary.itemId)).item.data;
          const { username, password } = login ?? {};
          const { itemId, name } = summary;
          return { itemId, name, username: username ?? "", password: password ?? "" };
        }),
      );
    },
    folders: async () => (await load()).folders,
    async saveLogin({ name, username, password, uri, folderId }) {
      const time = now();
      const item = {
        ...{ schema_version: 1, item_version: 1, created_at: time, updated_at: time, name },
        ...(folderId === undefined ? {} : { folder_id: folderId }),
        ...tagged(await tagsForNew()),
        data: { login: { username, password, uris: [{ uri }] } },
      };
      await mutations.save({ item: JSON.stringify(item) });
    },
    async updateLogin(itemId, { name, username, password, folderId }) {
      const { item, revision: expectedRevision } = await openOrThrow(itemId);
      const time = now();
      const { login } = item.data;
      const before = login?.password;
      const history =
        before && before !== password ? [{ password: before, replaced_at: time }] : [];
      const changed = {
        ...{ ...item, name, item_version: item.item_version + 1, updated_at: time },
        ...(folderId === undefined ? {} : { folder_id: folderId }),
        password_history: [...history, ...(item.password_history ?? [])],
        data: { login: { ...login, username, password, password_changed_at: time } },
      };
      await mutations.save({ itemId, expectedRevision, item: JSON.stringify(changed) });
    },
  };

  /** Every word has to occur. Items whose name starts with the query come first. */
  function find({ sorted, folders }: Index, query: string, within?: Within): readonly Entry[] {
    const text = normalize(query).trim();
    const words = text.split(/\s+/);
    const isKnown = (id: string | null) => folders.some((it) => it.id === id);
    const isWithin = ({ labels: { folderId, tags } }: Entry) => {
      if (within === undefined) return true;
      if (within.kind === "tag") return tags.includes(within.id);
      return within.id === "none" ? !isKnown(folderId) : folderId === within.id;
    };
    const found = sorted.filter(
      (entry) => isWithin(entry) && words.every((word) => entry.text.includes(word)),
    );
    const isFirst = (entry: Entry) => entry.text.startsWith(text);
    return [...found.filter(isFirst), ...found.filter((entry) => !isFirst(entry))];
  }

  return {
    vault,
    tagFilter: async (): Promise<TagFilter> => tagFilter(await load()),
    tagsForNew: () => tagsForNew(),

    /** How everything is sorted, by name. */
    async sorting(query = "", within?: Within): Promise<Sorting> {
      const it = await load();
      const items = find(it, query, within).map(({ summary, labels }) => ({
        ...{ itemId: summary.itemId, name: summary.name, ...labels },
      }));
      return { items, folders: it.folders };
    },

    /** For the current page. Logins for exactly this host come first. */
    suggest: async (origin: string): Promise<ItemSummary[]> =>
      (await loginsAt(origin)).map(({ entry, match, mark }) => ({
        ...{ ...entry.summary, ...savedHost(match), ...mark },
      })),

    /** For a relying party, by the name of their items. */
    async passkeysFor(site: string): Promise<SavedPasskey[]> {
      const all = await listPasskeys();
      const mark = await marker(await load());
      return all
        .filter(({ passkey }) => passkey.rp_id === site && passkey.usable)
        .map(({ entry, passkey }) => ({
          ...{ itemId: entry.summary.itemId, name: entry.summary.name },
          credentialId: passkey.credential_id,
          username: passkey.user_name || passkey.user_display_name || entry.summary.subtitle,
          isDiscoverable: passkey.discoverable,
          ...mark(entry),
        }));
    },
    /** Whether the user wants to confirm who they are before the item is used. */
    isProtected: async (itemId: string): Promise<boolean> =>
      (await openOrThrow(itemId)).item.reprompt === true,
    /** Signs in with a passkey. Returns the response of the module as JSON. */
    async sign(itemId: string, credentialId: string, request: object): Promise<string> {
      const local = await mutations.read(itemId);
      if (local === undefined) throw new ProtocolError("NotFound");
      return session.run((core, handle, userId) =>
        core.webauthn_get(
          ...([handle, local.envelope, ...itemRecord(userId, itemId)] as const),
          ...([credentialId, JSON.stringify(request)] as const),
        ),
      );
    },

    /** The site keeps its half, which is of no use without this one. */
    async removePasskey(itemId: string, credentialId: string): Promise<void> {
      const { revision: expectedRevision } = await openOrThrow(itemId);
      await mutations.save({
        ...{ itemId, expectedRevision },
        item(before) {
          const item = JSON.parse(before ?? "") as VaultItem;
          const { login } = item.data;
          const passkeys = login?.passkeys?.filter((it) => it.credential_id !== credentialId);
          return JSON.stringify({
            ...{ ...item, item_version: item.item_version + 1, updated_at: now() },
            data: { login: { ...login, passkeys } },
          });
        },
      });
    },

    /** `all` also finds what the tags of this browser leave out. */
    async search(
      query: string,
      offset: number,
      limit: number,
      { within, all = false }: { readonly within?: Within; readonly all?: boolean } = {},
    ): Promise<ReplyPayload<"items/search">> {
      const it = await load();
      const mark = await marker(it);
      const found = find(it, query, within);
      const ranked = all ? found : found.filter((entry) => mark(entry).hidden !== true);
      const hidden = found.length - ranked.length;
      return {
        total: ranked.length,
        items: ranked.slice(offset, offset + limit).map(({ summary }) => summary),
        ...(hidden === 0 ? {} : { hidden }),
      };
    },

    async get(itemId: string): Promise<ReplyPayload<"items/get">> {
      const entry = (await load()).entries.get(itemId);
      if (entry === undefined) throw new ProtocolError("NotFound");
      const { item, revision } = await openOrThrow(itemId);
      const fields = fieldsOf(item).map(({ field, label, secret, value }) =>
        secret ? { field, label, secret } : { field, label, secret, value },
      );
      return {
        ...{ item: entry.summary, revision, fields },
        ...(isClosed(item, itemId) ? { needsConfirmation: true as const } : {}),
      };
    },
    reveal,

    /** The item as the form gets it, see `item-draft.ts`. */
    async edit(itemId: string): Promise<ReplyPayload<"items/edit">> {
      const { item, revision } = await openOrThrow(itemId);
      if (isClosed(item, itemId)) throw new ProtocolError("ConfirmationNeeded");
      return { revision, item: toDraft(item) };
    },
    async save({ item: draft, ...change }: Payload<"items/save">) {
      const { itemId } = change;
      if (itemId !== undefined) {
        const item = (before: string | null) =>
          fromDraft(draft, before, now(), isConfirmed(itemId));
        return mutations.save({ ...change, item });
      }
      const item = JSON.parse(fromDraft(draft, null, now(), false)) as VaultItem;
      const tags = tagged(await tagsForNew(item.tags));
      return mutations.save({ ...change, item: JSON.stringify({ ...item, ...tags }) });
    },

    /** The cache has something else now. */
    changed(): void {
      index = null;
    },
    /** The vault was locked or belongs to somebody else now. */
    clear(): void {
      epoch++;
      index = null;
      known = new Map();
    },
  };
}
export type Items = ReturnType<typeof createItems>;
