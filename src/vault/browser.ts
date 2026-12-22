import { browser } from "wxt/browser";
import { CONTEXT_MENU, FILL_COMMAND } from "@/src/engine/commands.ts";
import type { Autofill } from "./autofill.ts";
import { type Confirmations, type ConfirmationsOptions, createConfirmations } from "./confirm.ts";

// Connects autofill to the browser. Decides nothing, so that everything else runs without one.

const WINDOW = { width: 460, height: 420 };

/** One alarm per name. The browser may be up to half a minute late, and readers check the time. */
export function wakeAt(name: string, time: number | null): void {
  if (time === null) void browser.alarms.clear(name);
  else void browser.alarms.create(name, { when: time });
}

/** Questions in a window of the extension, see `entrypoints/confirm`. */
export function windowConfirmations(prove: ConfirmationsOptions["prove"]): Confirmations {
  const confirmations = createConfirmations({
    prove,
    async openWindow(id) {
      const url = `${browser.runtime.getURL("/confirm.html")}#${id}`;
      const opened = await browser.windows.create({ ...WINDOW, url, type: "popup", focused: true });
      return opened?.id;
    },
    closeWindow: (windowId) => browser.windows.remove(windowId),
  });
  browser.windows.onRemoved.addListener(confirmations.windowClosed);
  return confirmations;
}

/** Has to be called while the background starts, or events that wake it are lost. */
export function listenToBrowser(autofill: Autofill): void {
  browser.tabs.onUpdated.addListener((tabId, { status }) => {
    if (status === "complete") void autofill.tabLoaded(tabId);
  });
  browser.tabs.onRemoved.addListener((tabId) => void autofill.tabClosed(tabId));
  browser.alarms.onAlarm.addListener(({ name }) => void autofill.alarm(name));
  browser.commands.onCommand.addListener(async (command, tab) => {
    if (command !== FILL_COMMAND) return;
    // Older versions of Firefox and Safari do not say which tab it was.
    const [active] = tab ? [tab] : await browser.tabs.query({ active: true, currentWindow: true });
    if (active?.id !== undefined) await autofill.fillBest(active.id);
  });
  browser.contextMenus.onClicked.addListener(({ menuItemId, frameId = 0 }, tab) => {
    if (tab?.id !== undefined) void autofill.contextMenu(menuItemId, tab.id, frameId);
  });
  browser.runtime.onInstalled.addListener(async () => {
    await browser.contextMenus.removeAll();
    for (const entry of CONTEXT_MENU) {
      browser.contextMenus.create({
        ...{ ...entry, contexts: ["editable"] },
        documentUrlPatterns: ["https://*/*", "http://*/*"],
      });
    }
  });
}

/** Opens an address in a new tab and brings its window to the front. */
export async function openTab(url: string): Promise<number | undefined> {
  try {
    const { id, windowId } = await browser.tabs.create({ url, active: true });
    if (windowId !== undefined) await browser.windows.update(windowId, { focused: true });
    return id;
  } catch {
    // The browser can run without any window.
    const opened = await browser.windows.create({ url, focused: true });
    return opened?.tabs?.[0]?.id;
  }
}

/** The popup, in the toolbar where the browser can do that and in a small window otherwise. */
export async function openPopup(tabId?: number): Promise<void> {
  const tab =
    tabId === undefined ? undefined : await browser.tabs.get(tabId).catch(() => undefined);
  try {
    await browser.action.openPopup(tab?.windowId === undefined ? {} : { windowId: tab.windowId });
  } catch {
    await openPopupWindow(tabId);
  }
}
/** A window has no current tab of its own, so it is told which one is meant. */
async function openPopupWindow(tabId?: number): Promise<number | undefined> {
  const page = browser.runtime.getURL("/popup.html");
  const url = tabId === undefined ? page : `${page}?tab=${tabId}`;
  const opened = await browser.windows.create({ ...WINDOW, url, type: "popup", focused: true });
  return opened?.id;
}

/** Lets the user unlock in a window. Resolves to whether they did. */
export function createUnlockWindow(isLocked: () => Promise<boolean>) {
  let waiting: { readonly windowId: number | undefined; finish(isOpen: boolean): void } | null =
    null;
  let asked: Promise<boolean> | null = null;
  browser.windows.onRemoved.addListener((windowId) => {
    if (waiting?.windowId === windowId) waiting.finish(false);
  });
  async function ask(): Promise<boolean> {
    if (!(await isLocked())) return true;
    const windowId = await openPopupWindow();
    if (windowId === undefined) return false;
    const isOpen = await new Promise<boolean>((resolve) => {
      waiting = { windowId, finish: resolve };
    });
    waiting = null;
    if (isOpen) await browser.windows.remove(windowId).catch(() => {});
    return isOpen;
  }
  return {
    /** Several requests share one window. */
    ask: (): Promise<boolean> => {
      asked ??= ask().finally(() => {
        asked = null;
      });
      return asked;
    },
    unlocked: (): void => waiting?.finish(true),
  };
}
