import { vi } from "vitest";
import type { FieldKind, Part } from "../../../src/protocol/kinds.ts";
import type { NoticeView, Settings } from "../../../src/protocol/messages.ts";
import { type ClientPort, createRouter } from "../../../src/protocol/router.ts";
import { createAutofill, type NewLogin } from "../../../src/vault/autofill.ts";
import { createGeneratorHistory } from "../../../src/vault/generator-history.ts";
import type { SavedLogin } from "../../../src/vault/save.ts";
import { createSiteSettings } from "../../../src/vault/site-settings.ts";
import type { StorageArea } from "../../../src/vault/storage.ts";

// The real background around a small vault, connected to pages that the test plays.
// Needs fake timers, because everything that waits here waits by the clock.

const BASE = "chrome-extension://abc/";

export interface MemoryArea extends StorageArea {
  readonly text: () => string;
  /** Makes every write fail from now on. */
  broken: boolean;
}
export function memoryArea(onSet: () => void = () => {}): MemoryArea {
  const data = new Map<string, unknown>();
  return {
    broken: false,
    get: async (key) => (data.has(key) ? { [key]: structuredClone(data.get(key)) } : {}),
    async set(items) {
      if (this.broken) throw new Error("The disk is full");
      for (const [key, value] of Object.entries(items)) data.set(key, structuredClone(value));
      onSet();
    },
    async remove(key) {
      data.delete(key);
    },
    text: () => JSON.stringify([...data]),
  };
}

/** Readable, unlike the real one, but not by looking for the plain text. */
export const sealer = {
  seal: async (text: string) => btoa(encodeURIComponent(text)),
  open: async (sealed: string) => decodeURIComponent(atob(sealed)),
};

interface Message {
  readonly id: string;
  readonly type?: string;
  readonly ok?: boolean;
  // biome-ignore lint/suspicious/noExplicitAny: Tests look into messages of every type.
  readonly payload?: any;
}
export interface PageOptions {
  readonly tab?: number;
  readonly frame?: number;
  readonly origin?: string;
  readonly topOrigin?: string;
  /** What the content script finds when it is asked to fill. */
  readonly fields?: readonly Part[];
  /** Fields that the user cannot see. */
  readonly hidden?: readonly Part[];
  /** Hangs as soon as it has the values. */
  readonly hangs?: boolean;
}

export const settle = (milliseconds = 0) => vi.advanceTimersByTimeAsync(milliseconds);

type Options = Partial<Parameters<typeof createAutofill>[0]> & {
  readonly logins?: readonly SavedLogin[];
  readonly hosts?: readonly string[];
  readonly kinds?: readonly Part[];
  readonly guarded?: readonly Part[];
  /** The tags of this browser leave the login out. */
  readonly isHidden?: boolean;
};

export function createBackground({ logins = [], hosts = ["shop.example"], ...options }: Options) {
  /** What happened, in order, to compare the order of independent things. */
  const events: string[] = [];
  const saved = [...logins];
  const written: (NewLogin & { readonly itemId?: string; readonly previousPassword?: string })[] =
    [];
  const state = { isLocked: false, unlocks: true };
  const session = memoryArea();
  const local = memoryArea(() => events.push("stored"));
  const alarms = new Map<string, number>();
  const settings: Pick<
    Settings,
    "inlineMenu" | "accessibleMenu" | "continueSignIn" | "copyTotpAfterFill"
  > = {
    ...{ inlineMenu: true, accessibleMenu: false, continueSignIn: true, copyTotpAfterFill: false },
  };
  const kinds = options.kinds ?? (["username", "currentPassword", "totp"] as const);
  const revealed: Part[] = [];
  const sites = createSiteSettings({ ...sealer, area: local });
  const history = createGeneratorHistory({ ...sealer, area: local, now: () => Date.now() });
  const autofill = createAutofill({
    vault: {
      isLocked: async () => state.isLocked,
      async unlock() {
        if (state.unlocks) state.isLocked = false;
        return state.unlocks;
      },
      describe: async () => ({ purpose: "login", kinds, guarded: options.guarded ?? [] }),
      match: async (_, origin) => ({
        matches: hosts.includes(new URL(origin).hostname),
        schemeDowngrade: false,
      }),
      async reveal(_, parts) {
        revealed.push(...parts);
        return new Map(parts.map((part) => [part, `value of ${part}`]));
      },
      suggest: async (origin) =>
        hosts.includes(new URL(origin).hostname)
          ? [
              {
                ...{ itemId: "a", exactHost: true, name: "Shop", subtitle: "jane", kinds },
                ...(options.isHidden === true ? { hidden: true } : {}),
              },
            ]
          : [],
      codeAt: async (_, time) => ({
        ...{ code: "123456", periodSeconds: 30 },
        validUntil: (Math.floor(time / 30_000) + 1) * 30_000,
      }),
      loginsFor: async () => saved,
      folders: async () => [],
      saveLogin: async (login) => void written.push(login),
      updateLogin: async (itemId, login) => void written.push({ ...login, itemId }),
    },
    settings: async () => settings,
    ...{ sites, history, session, quirks: [] },
    wakeAt: (name, time) => (time === null ? alarms.delete(name) : alarms.set(name, time)),
    copy: async () => {},
    openChooser: () => {},
    openTab: async () => 1,
    wake: async () => true,
    confirm: async () => true,
    registrableDomain: (host) => host.split(".").slice(-2).join("."),
    ...options,
  });
  const router = createRouter({
    extension: { id: "abc", baseUrl: BASE },
    handlers: autofill.handlers,
    onRejected: () => {},
  });

  function connect(
    sender: Partial<NonNullable<ClientPort["sender"]>>,
    onMessage = (_: Message) => {},
  ) {
    const received: Message[] = [];
    const listeners: ((message: unknown) => void)[] = [];
    const onGone: (() => void)[] = [];
    let count = 0;
    router.onConnect({
      sender: { id: "abc", ...sender },
      postMessage(message) {
        received.push(message as Message);
        onMessage(message as Message);
      },
      disconnect: () => {},
      onMessage: { addListener: (listener) => void listeners.push(listener) },
      onDisconnect: { addListener: (listener) => void onGone.push(listener) },
    });
    return {
      received,
      /** Payloads of all messages of one type. */
      of: (type: string) => received.filter((it) => it.type === type).map(({ payload }) => payload),
      async send(type: string, payload: object): Promise<Message | undefined> {
        const id = `m${++count}`;
        for (const run of listeners) run({ v: 1, id, type, payload });
        await settle();
        return received.find((it) => it.id === id);
      },
      async leave(): Promise<void> {
        for (const run of onGone) run();
        await settle();
      },
    };
  }

  /** A document with a content script that answers every request to fill. */
  async function page(it: PageOptions = {}) {
    const { tab = 1, frame = 0, origin = "https://shop.example", topOrigin = origin } = it;
    let { fields = [] } = it;
    const { hidden = [] } = it;
    const refOf = (kind: Part) => `f-${kind.replace(/\W/g, "-")}`;
    const values = new Map<Part, string>();
    let skipped: object[] = [];
    const connection = connect(
      { url: `${origin}/`, origin, frameId: frame, tab: { id: tab, url: `${topOrigin}/` } },
      ({ type, payload }) => {
        if (type === "fill/prepare") {
          const wanted = fields.filter((kind) => payload.itemKinds.includes(kind));
          const found = wanted.filter((kind) => !hidden.includes(kind));
          skipped = wanted
            .filter((kind) => hidden.includes(kind))
            .map((kind) => ({ kind, reason: "NotVisible" }));
          void (found.length === 0
            ? connection.send("fill/result", {
                ...{ fillId: payload.fillId, filled: [], failed: [], skipped },
              })
            : connection.send("fill/ready", {
                fillId: payload.fillId,
                fields: found.map((kind) => ({ kind, fieldRef: refOf(kind) })),
              }));
        }
        if (type === "fill/values") {
          events.push("filled");
          for (const { kind, value } of payload.values) values.set(kind, value);
          if (it.hangs === true) return;
          void connection.send("fill/result", {
            ...{ fillId: payload.fillId, skipped, failed: [] },
            filled: payload.values.map(({ kind }: { kind: Part }) => kind),
          });
        }
      },
    );
    await connection.send("page/ready", { path: "/" });
    return {
      ...connection,
      values,
      /** The page shows other fields from now on. */
      async shows(...next: FieldKind[]): Promise<void> {
        fields = next;
        await connection.send("form/shown", { kinds: next });
      },
      focus: (kind: FieldKind, intent = "sign-in", limits: object = {}) =>
        connection.send("field/focused", {
          ...{ fieldRef: refOf(kind), kinds: [{ kind, score: 100 }], intent },
          ...{ webauthn: false, limits },
        }),
    };
  }
  type Page = Awaited<ReturnType<typeof page>>;

  return {
    ...{
      autofill,
      sites,
      history,
      events,
      written,
      saved,
      state,
      session,
      local,
      alarms,
      settings,
    },
    ...{ page, revealed },
    /** The user chooses the login for a page. */
    async choose(tab = 1, frame = 0) {
      const document = autofill.documents.inTab(tab).find((it) => it.sender.frameId === frame);
      if (document === undefined) throw new Error("No such document");
      const result = autofill.fill({ document, itemId: "a", mode: "user" });
      await settle();
      return result;
    },
    /** The frame that the content script puts into the page for the latest notice. */
    async notice(from: Page, tab = 1) {
      const opened = from.of("notice/open").at(-1);
      if (opened === undefined) return null;
      const frame = connect({ url: `${BASE}notice.html`, tab: { id: tab }, frameId: 9 });
      const reply = await frame.send("notice/claim", { token: opened.token });
      if (reply?.ok !== true) return null;
      return { ...frame, view: reply.payload as NoticeView, token: opened.token as string };
    },
  };
}
