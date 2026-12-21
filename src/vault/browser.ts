import { browser } from "wxt/browser";
import { CONTEXT_MENU, FILL_COMMAND } from "@/src/engine/commands.ts";
import type { Autofill } from "./autofill.ts";
import { type Confirmations, createConfirmations } from "./confirm.ts";

// Connects autofill to the browser. Decides nothing, so that everything else runs without one.

const WINDOW = { width: 460, height: 420 };

/** Content scripts connect when they get any message. Fails when a tab has none. */
export const wakeTab = (tabId: number): Promise<boolean> =>
  browser.tabs.sendMessage(tabId, {}).then(
    () => true,
    () => false,
  );

/** One alarm per name. The browser may be up to half a minute late, and readers check the time. */
export function wakeAt(name: string, time: number | null): void {
  if (time === null) void browser.alarms.clear(name);
  else void browser.alarms.create(name, { when: time });
}

/** Questions in a window of the extension, see `entrypoints/confirm`. */
export function windowConfirmations(): Confirmations {
  const confirmations = createConfirmations({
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
