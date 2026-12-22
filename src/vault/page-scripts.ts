import type { Browser, browser as wxtBrowser } from "wxt/browser";
import { SITES } from "@/src/permissions.ts";
import { createQueue } from "./storage.ts";

// Puts the content script into pages. In the full mode, the browser does that for every page. In
// the minimal mode, a tab gets it only when the user wants something there, because the shortcut,
// the context menu and the toolbar button give access to that one tab until it leaves the site.

type Script = Browser.scripting.RegisteredContentScript;
type Api = Pick<typeof wxtBrowser, "permissions" | "runtime" | "scripting" | "tabs">;

const CONTENT = "content.js";
const COMMON = { matches: SITES, allFrames: true };

/** Safari's own provider handles passkeys, and it does not know `matchOriginAsFallback`. */
export const scriptsFor = (target: string): readonly Script[] =>
  target === "safari"
    ? [{ ...COMMON, id: "content", js: [CONTENT], runAt: "document_idle" }]
    : [
        {
          ...{ ...COMMON, id: "content", js: [CONTENT], runAt: "document_idle" },
          matchOriginAsFallback: true,
        },
        {
          ...{ ...COMMON, id: "webauthn-bridge", js: ["webauthn-bridge.js"] },
          ...{ runAt: "document_start", matchOriginAsFallback: true },
        },
        {
          ...{ ...COMMON, id: "webauthn-main", js: ["webauthn-main.js"], runAt: "document_start" },
          ...{ world: "MAIN", matchOriginAsFallback: true },
        },
      ];

export function createPageScripts(options: {
  readonly browser: Api;
  readonly target: string;
  /** The user or the browser has changed the mode. */
  readonly onChanged: () => void;
  readonly onError: (error: unknown) => void;
}) {
  const { browser, target, onChanged, onError } = options;
  const { permissions, runtime, scripting, tabs } = browser;
  const enqueue = createQueue();
  const isFull = () => permissions.contains({ origins: SITES });

  const inject = (tabId: number) =>
    scripting.executeScript({ target: { tabId, allFrames: true }, files: [`/${CONTENT}`] }).then(
      () => true,
      // Pages of the browser, of other extensions and of the store, or a tab without access.
      () => false,
    );
  /** Content scripts connect when they get any message. Fails when a tab has none. */
  const tell = (tabId: number, message: object) =>
    tabs.sendMessage(tabId, message).then(
      () => true,
      () => false,
    );
  async function inEveryTab(run: (tabId: number) => Promise<unknown>): Promise<void> {
    const open = await tabs.query({});
    await Promise.all(open.map(({ id }) => id !== undefined && run(id)));
  }

  /** Makes the registered scripts fit the permissions. */
  const reconcile = (): Promise<void> =>
    enqueue(async () => {
      const scripts = scriptsFor(target);
      const [full, registered] = await Promise.all([
        ...([isFull(), scripting.getRegisteredContentScripts()] as const),
      ]);
      const present = new Set(registered.map(({ id }) => id));
      if (full) {
        const missing = scripts.filter(({ id }) => !present.has(id));
        if (missing.length === 0) return;
        await scripting.registerContentScripts([...missing]);
        // Otherwise the user would have to load every open page again.
        await inEveryTab(inject);
      } else {
        if (present.size === 0) return;
        await scripting.unregisterContentScripts({ ids: [...present] });
        // Those in open pages would go on until the page is left.
        await inEveryTab((tabId) => tell(tabId, { type: "stop" }));
      }
      onChanged();
    });

  return {
    isFull,
    reconcile,
    /** Has to be called while the background starts, or events that wake it are lost. */
    listen(): void {
      const run = () => void reconcile().catch(onError);
      // An update of the extension removes the registration.
      runtime.onInstalled.addListener(run);
      runtime.onStartup.addListener(run);
      permissions.onAdded.addListener(run);
      permissions.onRemoved.addListener(run);
    },
    /**
     * Makes the content scripts of a tab connect, and puts one there first if it has none and the
     * user has given access. Resolves to whether there is one.
     */
    wake: async (tabId: number): Promise<boolean> =>
      (await tell(tabId, {})) || ((await inject(tabId)) && tell(tabId, {})),
  };
}
export type PageScripts = ReturnType<typeof createPageScripts>;
