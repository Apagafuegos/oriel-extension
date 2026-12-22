import { browser } from "wxt/browser";
import {
  canReach,
  dropFullAccess,
  hasFullAccess,
  requestFullAccess,
  requestServer,
} from "@/src/permissions.ts";

// A page of the extension that changes its access like the settings will. The browser only asks as
// the answer to a click, so there are buttons.

export const SERVER = "http://localhost:8080";
const actions = {
  full: requestFullAccess,
  server: () => requestServer(SERVER),
  drop: () => dropFullAccess(SERVER),
};
export type Action = keyof typeof actions;

for (const [name, run] of Object.entries(actions)) {
  const button = document.createElement("button");
  button.id = name;
  button.addEventListener("click", () => void run());
  button.textContent = name;
  document.body.append(button);
}

const controls = {
  access: async () => ({ full: await hasFullAccess(), server: await canReach(SERVER) }),
  registered: async () =>
    (await browser.scripting.getRegisteredContentScripts()).map(({ id }) => id).sort(),
  open: async (url: string) => (await browser.tabs.create({ url, active: false })).id as number,
  isLoaded: async (tabId: number) => (await browser.tabs.get(tabId)).status === "complete",
  /** Whether a content script listens in the tab. */
  hasScript: (tabId: number) =>
    browser.tabs.sendMessage(tabId, {}).then(
      () => true,
      () => false,
    ),
};
export type Controls = typeof controls;
(globalThis as { controls?: Controls }).controls = controls;
