import { browser } from "wxt/browser";
import { type ClientPort, createRouter } from "@/src/protocol/router.ts";
import type { ContentSender } from "@/src/protocol/sender.ts";
import { createFills, type FillOutcome } from "@/src/vault/fill.ts";
import { createMenus } from "@/src/vault/menu.ts";
import { ITEMS } from "./items.ts";

// The real router and fill code with a vault that is only a table. Tests control it through
// `globalThis.harness` in the service worker.

interface FocusedField {
  readonly document: { readonly sender: ContentSender; readonly port: ClientPort };
  readonly fieldRef: string;
}
let focused: FocusedField | null = null;
let count = 0;
let hold: Promise<void> | null = null;
let endHold = () => {};

const harness = {
  /** What the user answers when asked about a frame of another site, and what was asked. */
  answer: true,
  questions: [] as { origin: string; topOrigin: string }[],
  /** Items that were decrypted. */
  revealed: [] as string[],
  /** Items whose decryption has begun. */
  asked: 0,
  /** Offers a menu for every focused field. */
  menu: false,
  accessible: false,
  /** Items that somebody chose in a menu. Each one is a decision that is taken for the user's. */
  chosen: [] as string[],
  /** Menus that the page tampered with too often. */
  tampered: 0,
  /** Token that the latest menu presented. Only for tests that assume it became known. */
  token: "",
  /** Outcome of the latest fill, or `null` while it runs. */
  outcome: null as FillOutcome | null,
  /** How often a field was focused, and where last. */
  focused: () => ({ count, origin: focused?.document.sender.origin ?? null }),
  /** Fills the document whose field had the focus last. */
  start(itemId: string): void {
    if (focused === null) throw new Error("No field was focused");
    harness.outcome = null;
    void fills.fill({ ...focused, itemId, mode: "user" }).then((outcome) => {
      harness.outcome = outcome;
    });
  },
  /** Makes decryption wait, so that a test can act in between. */
  holdDecryption(): void {
    hold = new Promise((resolve) => {
      endHold = resolve;
    });
  },
  releaseDecryption(): void {
    hold = null;
    endHold();
  },
};
export type Harness = typeof harness;
(globalThis as { harness?: Harness }).harness = harness;

const fills = createFills({
  vault: {
    describe: async (itemId) => ITEMS[itemId] ?? null,
    match: async (itemId, origin) => {
      const { hosts } = ITEMS[itemId] ?? {};
      return hosts === undefined
        ? null
        : { matches: hosts.includes(new URL(origin).hostname), schemeDowngrade: false };
    },
    reveal: async (itemId, kinds) => {
      harness.asked++;
      await hold;
      harness.revealed.push(itemId);
      const values = ITEMS[itemId]?.values ?? {};
      return new Map(kinds.map((kind) => [kind, values[kind] ?? ""]));
    },
  },
  // Treats `pk.test` like a public suffix, so that its hosts are different sites.
  registrableDomain: (host) => host.split(".").slice(-3).join("."),
  confirm: async ({ origin, topOrigin }) => {
    harness.questions.push({ origin, topOrigin });
    return harness.answer;
  },
});

const menus = createMenus({
  onTampered: () => {
    harness.tampered++;
  },
});

/** Offers the items that match the origin of a document. */
function offerMenu({ document, fieldRef }: FocusedField): void {
  const { origin } = document.sender;
  const host = origin === null ? "" : new URL(origin).hostname;
  const options = Object.entries(ITEMS).flatMap(([optionId, { hosts, values }]) =>
    hosts?.includes(host)
      ? [{ ...{ optionId, kind: "login" as const, title: host }, subtitle: values.username ?? "" }]
      : [],
  );
  const { accessible } = harness;
  menus.open({
    ...{ document, fieldRef },
    view: { state: options.length === 0 ? "empty" : "ready", options, accessible },
    onChosen: (itemId) => {
      harness.chosen.push(itemId);
      void fills.fill({ document, fieldRef, itemId, mode: "user" }).then((outcome) => {
        harness.outcome = outcome;
      });
    },
  });
}

const router = createRouter({
  extension: { id: browser.runtime.id, baseUrl: browser.runtime.getURL("/") },
  handlers: {
    ...fills.handlers,
    ...menus.handlers,
    "menu/claim": (payload, context) => {
      const view = menus.handlers["menu/claim"](payload, context);
      harness.token = payload.token;
      return view;
    },
    "field/focused": ({ fieldRef }, document) => {
      focused = { document, fieldRef };
      count++;
      if (harness.menu) offerMenu(focused);
      return null;
    },
    "field/released": () => null,
  },
  onRejected: (rejection) => console.error("Message rejected", rejection),
});
browser.runtime.onConnect.addListener(router.onConnect);
