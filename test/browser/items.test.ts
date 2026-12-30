import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ProtocolError } from "../../src/protocol/errors.ts";
import { createCache } from "../../src/vault/cache.ts";
import { type Core, loadCore } from "../../src/vault/core.ts";
import { createItems } from "../../src/vault/items.ts";
import { createMutations } from "../../src/vault/mutations.ts";
import { NetError } from "../../src/vault/net.ts";
import { folderRecord, itemRecord } from "../../src/vault/records.ts";
import { createSealer } from "../../src/vault/sealer.ts";
import { sessionBlob } from "../vitest/support/session-blob.ts";

const DATABASE = "oriel-items-test";
const USER = "jane";
const NOW = Date.UTC(2026, 11, 22, 12, 0, 10);

let core: Core;
let handle: number;
let isLocked = false;
beforeEach(async () => {
  core = await loadCore();
  handle = core.unlock_with_session_blob(USER, sessionBlob(USER, new Uint8Array(32).fill(7)), 1n);
  isLocked = false;
});
afterEach(() => {
  core.lock(handle);
  indexedDB.deleteDatabase(DATABASE);
});

const common = { schema_version: 1, item_version: 1, created_at: 1, updated_at: 1 };
const login = (name: string, uri: string, more: object = {}, item: object = {}) => ({
  ...{ ...common, name, ...item },
  data: {
    login: { username: `${name}@pk.test`, password: `${name}-pw`, uris: [{ uri }], ...more },
  },
});

function open() {
  const session = {
    async run<T>(use: (core: Core, handle: number, userId: string) => T | Promise<T>): Promise<T> {
      if (isLocked) throw new ProtocolError("VaultLocked");
      return use(core, handle, USER);
    },
    isLocked: async () => isLocked,
  };
  const cache = createCache(DATABASE, () => items.changed());
  const request = async () => {
    throw new NetError(0);
  };
  const mutations = createMutations({ ...{ session, cache, request }, now: () => NOW });
  const items = createItems({
    ...{ session, cache, mutations },
    now: () => NOW,
    unlock: async () => false,
    isConfirmed: (itemId) => confirmed.has(itemId),
    chosenTags: async () => chosen,
  });
  const chosen: string[] = [];
  const confirmed = new Set<string>();
  let revision = 0;
  /** Puts items into the cache as a sync does. Returns their IDs. */
  async function receive(...list: object[]): Promise<string[]> {
    const stored = list.map((item) => {
      const id = crypto.randomUUID();
      const envelope = new Uint8Array(
        core.encrypt_item(handle, JSON.stringify(item), ...itemRecord(USER, id)),
      );
      return {
        ...{ id, envelope, folderId: null, collectionId: null, revision: ++revision },
        ...{ schemaVersion: 1, deletedAt: null, createdAt: 1, updatedAt: 1 },
      };
    });
    await cache.commit({ items: stored });
    return stored.map(({ id }) => id);
  }
  const only = async (item: object) => (await receive(item))[0] as string;
  return { confirmed, chosen, session, cache, items, mutations, receive, only };
}
const names = (list: readonly { name: string }[]) => list.map(({ name }) => name);

describe("tags of this browser", () => {
  const SHOP = "https://shop.example";
  const work = { tags: ["Work"] };
  const shown = (list: readonly { name: string; hidden?: true }[]) =>
    names(list.filter(({ hidden }) => !hidden));

  it("mark what they leave out, and forget nothing", async () => {
    const { items, chosen, receive } = open();
    const card = (name: string, more: object) => ({
      ...{ ...common, name, ...more },
      data: { payment_card: { number: "4111111111111111" } },
    });
    await receive(
      ...[login("Mine", SHOP), login("Ours", SHOP, {}, { tags: ["Team", "x"] })],
      ...[login("Office", SHOP, {}, work), card("Visa", work), card("Own", {})],
    );
    expect(shown(await items.suggest(SHOP))).toEqual(["Mine", "Office", "Ours"]);
    chosen.push("Work", "Team");
    expect(names(await items.suggest(SHOP))).toEqual(["Mine", "Office", "Ours"]);
    expect(shown(await items.suggest(SHOP))).toEqual(["Office", "Ours"]);
    expect(shown(await items.vault.suggest(SHOP, "login"))).toEqual(["Office", "Ours"]);
    expect(shown(await items.vault.suggest(SHOP, "card"))).toEqual(["Visa"]);
    // A login that is known is not offered for saving again.
    expect(await items.vault.loginsFor(SHOP)).toHaveLength(3);

    const found = await items.search("", 0, 2);
    expect(found).toMatchObject({ total: 3, hidden: 2 });
    expect(names(found.items)).toEqual(["Office", "Ours"]);
    const all = await items.search("", 0, 10, { all: true });
    expect([all.total, all.hidden]).toEqual([5, undefined]);
  });

  it("belong to everything new, and to nothing that is only changed", async () => {
    const { items, chosen, only } = open();
    const old = await only(login("Old", SHOP));
    await only(login("Office", SHOP, {}, work));
    await only(login("Ours", SHOP, {}, { tags: ["Team"] }));
    chosen.push("Work", "Team");
    const tagsOf = async (name: string) =>
      (await items.sorting()).items.find((it) => it.name === name)?.tags;
    const added = { name: "Saved", username: "jo", password: "pw", uri: SHOP };
    await items.vault.saveLogin(added);
    expect(await tagsOf("Saved")).toEqual(["Work"]);
    const save = (name: string, more: object = {}) =>
      items.save({ item: JSON.stringify(login(name, SHOP, {}, more)) });
    await save("Typed", { tags: ["x"] });
    await save("Shared", { tags: ["Team"] });
    expect(await tagsOf("Typed")).toEqual(["x", "Work"]);
    expect(await tagsOf("Shared")).toEqual(["Team"]);
    const { item, revision } = await items.edit(old);
    await items.save({ itemId: old, expectedRevision: revision, item });
    expect(await tagsOf("Old")).toEqual([]);
  });

  it("suggest everything once no item has them any more", async () => {
    const { items, chosen, receive } = open();
    await receive(login("A", SHOP), login("B", SHOP, {}, { tags: ["Job"] }));
    chosen.push("Work");
    expect(await items.tagFilter()).toEqual({ known: ["Job"], chosen: [], missing: ["Work"] });
    expect(shown(await items.suggest(SHOP))).toEqual(["A", "B"]);
    expect(await items.tagsForNew()).toEqual([]);
    isLocked = true;
    await expect(items.tagFilter()).rejects.toMatchObject({ code: "VaultLocked" });
  });
});

describe("suggestions", () => {
  it("fit the page, with those for exactly this host first", async () => {
    const { items, receive } = open();
    await receive(
      login("Blog", "https://blog.example.com"),
      login("Other", "https://example.org"),
      login("Shop", "https://shop.example.com/login"),
      login("Never", "https://shop.example.com", {
        uris: [{ uri: "https://shop.example.com", match_rule: "never" }],
      }),
      { ...common, name: "Note", data: { secure_note: {} } },
      {
        ...{ ...common, name: "Key" },
        data: { api_key: { key: "k", bound_domains: ["shop.example.com"] } },
      },
    );
    const found = await items.suggest("https://shop.example.com");
    expect(names(found)).toEqual(["Key", "Shop", "Blog"]);
    expect(found.map(({ savedHost }) => savedHost)).toEqual([
      ...[undefined, undefined, "blog.example.com"],
    ]);
    expect(names(await items.suggest("https://nothing.example.net"))).toEqual([]);
    const forAutofill = await items.vault.suggest("https://shop.example.com", "login");
    expect(forAutofill[1]).toMatchObject({
      exactHost: true,
      kinds: ["username", "currentPassword"],
    });
  });

  it("refuse an insecure copy of a site that was saved with HTTPS", async () => {
    const { items, only } = open();
    const id = await only(login("Shop", "https://shop.example.com"));
    const match = (origin: string) => items.vault.match(id, origin);
    expect(await match("https://shop.example.com")).toEqual({
      matches: true,
      schemeDowngrade: false,
    });
    expect(await match("http://shop.example.com")).toEqual({
      matches: true,
      schemeDowngrade: true,
    });
    expect(await match("https://evil.test")).toEqual({ matches: false, schemeDowngrade: false });
  });

  it("are fast in a vault of 10,000 items", async () => {
    const { items, receive } = open();
    await receive(
      ...Array.from({ length: 10_000 }, (_, at) => login(`Item ${at}`, `https://site${at}.com`)),
    );
    await items.search("", 0, 1);
    let start = performance.now();
    expect(names(await items.suggest("https://site7777.com"))).toEqual(["Item 7777"]);
    const first = performance.now() - start;
    // The best of a few, because other tests can take the processor in the middle of one.
    let again = Infinity;
    for (let run = 0; run < 5; run++) {
      start = performance.now();
      await items.suggest("https://site7777.com");
      again = Math.min(again, performance.now() - start);
    }
    const times = Array.from({ length: 20 }, async (_, at) => {
      const before = performance.now();
      expect((await items.search(`site${at + 1}7`, 0, 50)).total).toBeGreaterThan(0);
      return performance.now() - before;
    });
    const search = Math.max(...(await Promise.all(times)));
    // Generous, because other tests run at the same time.
    expect(first).toBeLessThan(1_000);
    expect(again).toBeLessThan(50);
    expect(search).toBeLessThan(1_000);
  }, 60_000);
});

describe("searching", () => {
  it("finds every word in names, user names and hosts, without accents", async () => {
    const { items, receive } = open();
    await receive(
      login("Café Zürich", "https://a.com"),
      login("Bank", "https://zurich-bank.ch"),
      login("Alpha", "https://b.com", { username: "joe" }),
    );
    const search = async (query: string) => names((await items.search(query, 0, 10)).items);
    expect(await search("")).toEqual(["Alpha", "Bank", "Café Zürich"]);
    expect(await search("zurich")).toEqual(["Bank", "Café Zürich"]);
    expect(await search("cafe ZÜRICH")).toEqual(["Café Zürich"]);
    expect(await search("joe")).toEqual(["Alpha"]);
    expect(await search("alpha-pw")).toEqual([]);
    expect(await items.search("", 1, 1)).toMatchObject({ total: 3, items: [{ name: "Bank" }] });
  });
});

describe("one item", () => {
  it("shows everything but the secrets, which come one by one", async () => {
    const { items, only } = open();
    const fields = [
      { name: "PIN", kind: "hidden", value: "1234" },
      { name: "Branch", kind: "text", value: "Mitte" },
    ];
    const id = await only(
      login(
        "Shop",
        "https://a.com",
        { totp: "JBSWY3DPEHPK3PXP" },
        { fields, notes: "secret note" },
      ),
    );
    const { fields: listed, item } = await items.get(id);
    expect(item).toMatchObject({ name: "Shop", itemType: "login" });
    expect(listed.map(({ field, secret }) => [field, secret])).toEqual([
      ["/data/login/username", false],
      ["/data/login/password", true],
      ["/data/login/totp", true],
      ["/data/login/uris/0/uri", false],
      ["/fields/0/value", true],
      ["/fields/1/value", false],
      ["/notes", true],
    ]);
    const text = JSON.stringify(listed);
    for (const secret of ["Shop-pw", "JBSW", "1234", "secret note"])
      expect(text).not.toContain(secret);
    expect(await items.reveal(id, "/data/login/password")).toEqual({ value: "Shop-pw" });
    expect(await items.reveal(id, "/fields/0/value")).toEqual({ value: "1234" });
    // The code and not the seed.
    expect(await items.reveal(id, "/data/login/totp")).toEqual({
      value: expect.stringMatching(/^\d{6}$/),
      countdown: { validUntil: Date.UTC(2026, 11, 22, 12, 0, 30), periodSeconds: 30 },
    });
    for (const field of ["/data/login", "/data/login/passkeys", "/name", ""]) {
      await expect(items.reveal(id, field)).rejects.toMatchObject({ code: "NotFound" });
    }
  });

  it("keeps the secrets of a protected item", async () => {
    const { items, only } = open();
    const id = await only(login("Bank", "https://a.com", {}, { reprompt: true }));
    await expect(items.reveal(id, "/data/login/password")).rejects.toMatchObject({
      code: "ConfirmationNeeded",
    });
    expect(await items.reveal(id, "/data/login/username")).toEqual({ value: "Bank@pk.test" });
    expect(await items.vault.describe(id)).toMatchObject({ guarded: ["currentPassword"] });
  });

  it("gives cards and identities to forms", async () => {
    const { items, receive } = open();
    const [card = "", person = ""] = await receive(
      {
        ...{ ...common, name: "Visa" },
        data: { payment_card: { number: "4111 1111 1111 1111", exp_month: "3", exp_year: "30" } },
      },
      {
        ...{ ...common, name: "Me" },
        data: { identity: { first_name: "Jane", last_name: "Doe", state: "BE" } },
      },
    );
    const { vault } = items;
    expect(await vault.describe(card)).toMatchObject({ purpose: "card" });
    expect(Object.fromEntries(await vault.reveal(card, ["cardExpCombined", "cardNumber"]))).toEqual(
      {
        ...{ cardExpCombined: "2030-03", cardNumber: "4111 1111 1111 1111" },
      },
    );
    expect(Object.fromEntries(await vault.reveal(person, ["fullName", "region", "city"]))).toEqual({
      ...{ fullName: "Jane Doe", region: "BE" },
    });
    expect(await vault.match(card, "https://any.com")).toBeNull();
    expect(names(await vault.suggest("https://any.com", "card"))).toEqual(["Visa"]);
  });
});

describe("changes", () => {
  it("show at once, also without the server", async () => {
    const { items } = open();
    const origin = "https://new.example.com";
    expect(await items.suggest(origin)).toEqual([]);
    const edit = { name: "New", username: "jane", uri: origin };
    await items.vault.saveLogin({ ...edit, password: "one" });
    const [saved] = await items.vault.loginsFor(origin);
    expect(saved).toMatchObject({ name: "New", username: "jane", password: "one" });
    const id = saved?.itemId ?? "";
    await items.vault.updateLogin(id, { ...edit, password: "two", previousPassword: "one" });
    expect(await items.vault.loginsFor(origin)).toMatchObject([{ password: "two" }]);
  });

  it("keep the previous password and everything unknown in the item", async () => {
    const { items, only, mutations } = open();
    const id = await only(login("Shop", "https://a.com", { future: 1 }, { future: 2 }));
    await items.vault.updateLogin(id, {
      ...{ name: "Shop", username: "jane", uri: "https://a.com" },
      ...{ password: "new", previousPassword: "Shop-pw" },
    });
    const local = await mutations.read(id);
    const json = core.decrypt_item(handle, local?.envelope ?? [], ...itemRecord(USER, id));
    expect(JSON.parse(json)).toMatchObject({
      ...{ future: 2, item_version: 2, updated_at: NOW },
      password_history: [{ password: "Shop-pw", replaced_at: NOW }],
      data: { login: { future: 1, password: "new", uris: [{ uri: "https://a.com" }] } },
    });
  });

  it("survive a damaged item", async () => {
    const { items, receive, cache } = open();
    await receive(login("Good", "https://a.com"), login("Bad", "https://a.com"));
    const bad = (await cache.items()).find(({ revision }) => revision === 2);
    if (bad === undefined) throw new Error("Nothing stored");
    await cache.commit({ items: [{ ...bad, revision: 3, envelope: new Uint8Array(40) }] });
    expect(names(await items.suggest("https://a.com"))).toEqual(["Good"]);
  });

  it("reads the names of folders", async () => {
    const { items, cache } = open();
    const id = crypto.randomUUID();
    const json = JSON.stringify({ ...common, name: "Work" });
    const envelope = new Uint8Array(core.encrypt_item(handle, json, ...folderRecord(USER, id)));
    const folder = { id, envelope, revision: 1, schemaVersion: 1, deletedAt: null, updatedAt: 1 };
    await cache.commit({ folders: [folder] });
    expect(await items.vault.folders()).toEqual([{ id, name: "Work" }]);
  });
});

describe("a form", () => {
  const passkey = {
    ...{ credential_id: "AAAA", algorithm: "es256", private_key: "cHJpdmF0ZQ", rp_id: "a.com" },
    ...{ sign_count: 0, discoverable: true, created_at: 1 },
  };
  const attachment = { id: "f1", file_name: "a.txt", size: 1, key: "attachment-key" };
  const history = [{ password: "older-pw", replaced_at: 1 }];

  it("gets and changes an item, but not what only the background needs", async () => {
    const { items, only, mutations } = open();
    const stored = { future: 2, attachments: [attachment], password_history: history };
    const id = await only(login("Shop", "https://a.com", { passkeys: [passkey] }, stored));
    const { item, revision } = await items.edit(id);
    for (const secret of ["cHJpdmF0ZQ", "attachment-key", "older-pw"]) {
      expect(item).not.toContain(secret);
    }
    const draft = JSON.parse(item);
    draft.name = "Renamed";
    draft.data.login.password = "new-pw";
    // A page cannot change these, whatever it sends.
    Object.assign(draft, { created_at: 9, item_version: 99, password_history: [] });
    const saved = await items.save({
      ...{ itemId: id, expectedRevision: revision, item: JSON.stringify(draft) },
    });
    expect(saved.itemId).toBe(id);
    const local = await mutations.read(id);
    const json = core.decrypt_item(handle, local?.envelope ?? [], ...itemRecord(USER, id));
    // The module never tells the private key, and puts it back itself.
    const listed = { ...passkey, private_key: "" };
    expect(JSON.parse(json)).toMatchObject({
      ...{ name: "Renamed", future: 2, item_version: 2, created_at: 1, updated_at: NOW },
      attachments: [attachment],
      password_history: [{ password: "Shop-pw", replaced_at: NOW }, ...history],
      data: { login: { password: "new-pw", password_changed_at: NOW, passkeys: [listed] } },
    });
  });

  it("creates items of every kind", async () => {
    const { items } = open();
    const ssh = { algorithm: "ed25519", private_key: "k", public_key: "p", fingerprint: "f" };
    const kinds = {
      ...{ login: { username: "jane", password: "pw" }, payment_card: { number: "4111" } },
      ...{ identity: { first_name: "Jane" }, secure_note: {}, api_key: { key: "k" }, ssh_key: ssh },
    };
    for (const [kind, data] of Object.entries(kinds)) {
      const item = JSON.stringify({ name: kind, data: { [kind]: data } });
      const { itemId } = await items.save({ item });
      expect(JSON.parse((await items.edit(itemId)).item), kind).toMatchObject({
        ...{ name: kind, item_version: 1, created_at: NOW, data: { [kind]: data } },
      });
    }
  });

  it("cannot break or replace an item", async () => {
    const { items, only } = open();
    const id = await only(login("Shop", "https://a.com"));
    const save = (item: string) => items.save({ itemId: id, expectedRevision: 1, item });
    const note = JSON.stringify({ name: "x", data: { secure_note: {} } });
    const nameless = JSON.stringify({ data: { login: {} } });
    for (const item of ["", "null", "[]", "{}", '{"data":[]}', note, nameless]) {
      await expect(save(item), item).rejects.toMatchObject({ code: "Malformed" });
    }
    expect((await items.get(id)).item.name).toBe("Shop");
  });

  it("does not get protected items", async () => {
    const { items, only } = open();
    const id = await only(login("Bank", "https://a.com", {}, { reprompt: true }));
    const needed = { code: "ConfirmationNeeded" };
    await expect(items.edit(id)).rejects.toMatchObject(needed);
    const item = JSON.stringify({ name: "Bank", data: { login: {} } });
    await expect(items.save({ itemId: id, expectedRevision: 1, item })).rejects.toMatchObject(
      needed,
    );
  });
});

describe("a protected item", () => {
  it("opens after a confirmation, only this one, and closes again", async () => {
    const { items, receive, confirmed } = open();
    const [bank = "", other = ""] = await receive(
      login("Bank", "https://a.com", {}, { reprompt: true }),
      login("Other", "https://b.com", {}, { reprompt: true }),
    );
    expect((await items.get(bank)).needsConfirmation).toBe(true);
    confirmed.add(bank);
    expect((await items.get(bank)).needsConfirmation).toBeUndefined();
    expect((await items.get(other)).needsConfirmation).toBe(true);
    const password = "/data/login/password";
    expect(await items.reveal(bank, password)).toEqual({ value: "Bank-pw" });
    const needed = { code: "ConfirmationNeeded" };
    await expect(items.reveal(other, password)).rejects.toMatchObject(needed);

    const { item, revision } = await items.edit(bank);
    const unprotected = JSON.stringify({ ...JSON.parse(item), reprompt: false });
    confirmed.clear();
    // Or the protection could be turned off without the password.
    const change = { itemId: bank, expectedRevision: revision, item: unprotected };
    await expect(items.save(change)).rejects.toMatchObject(needed);
    confirmed.add(bank);
    await items.save(change);
    confirmed.clear();
    expect(await items.reveal(bank, password)).toEqual({ value: "Bank-pw" });
  });
});

describe("the locked vault", () => {
  it("gives nothing, also what was in memory before", async () => {
    const { items, only } = open();
    const id = await only(login("Shop", "https://a.com"));
    await items.suggest("https://a.com");
    isLocked = true;
    const locked = { code: "VaultLocked" };
    await expect(items.suggest("https://a.com")).rejects.toMatchObject(locked);
    await expect(items.search("", 0, 10)).rejects.toMatchObject(locked);
    await expect(items.get(id)).rejects.toMatchObject(locked);
    await expect(items.vault.describe(id)).rejects.toMatchObject(locked);
    await expect(items.vault.match(id, "https://a.com")).rejects.toMatchObject(locked);
    await expect(items.vault.reveal(id, ["currentPassword"])).rejects.toMatchObject(locked);
  });

  it("drops work that was in progress", async () => {
    const { items, only, cache } = open();
    await only(login("Shop", "https://a.com"));
    const read = cache.items;
    cache.items = async () => {
      const list = await read();
      items.clear();
      return list;
    };
    await expect(items.search("", 0, 10)).rejects.toMatchObject({ code: "VaultLocked" });
  });
});

it("seals other records under their own names", async () => {
  const { session } = open();
  const sealed = await createSealer(session, "sites").seal('{"a.com":{}}');
  expect(sealed).not.toContain("a.com");
  expect(atob(sealed)).not.toContain("a.com");
  expect(await createSealer(session, "sites").open(sealed)).toBe('{"a.com":{}}');
  await expect(createSealer(session, "generated").open(sealed)).rejects.toThrow();
});
