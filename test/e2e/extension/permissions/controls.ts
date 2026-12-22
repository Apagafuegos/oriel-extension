import { browser } from "wxt/browser";
import {
  canReach,
  dropFullAccess,
  hasFullAccess,
  requestFullAccess,
  requestServer,
} from "@/src/permissions.ts";
import type { WebAuthnOutcome } from "@/src/protocol/messages.ts";
import type { Harness } from "../background.ts";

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
  /** A new tab starts with an empty page, which has loaded too. Only access shows the address. */
  isLoaded: async (tabId: number) => {
    const { status, url } = await browser.tabs.get(tabId);
    return status === "complete" && (url !== undefined || !(await hasFullAccess()));
  },
  /** Calls the page's own function `signIn` in every document of a tab, and collects the results. */
  signIn: async (tabId: number, options: Record<string, unknown>) => {
    const results = await browser.scripting.executeScript({
      ...{ target: { tabId, allFrames: true }, world: "MAIN" },
      args: [options] as [Record<string, unknown>],
      func: (it: Record<string, unknown>) =>
        (globalThis as unknown as { signIn(options: object): Promise<unknown> }).signIn(it),
    });
    return results.map(({ result }) => result);
  },
  /** Sets how the background answers requests for passkeys. Only for Firefox. */
  answerPasskeys(outcome: WebAuthnOutcome): void {
    const scope = browser.extension.getBackgroundPage() as unknown as { harness: Harness };
    scope.harness.passkeys.immediate = outcome;
  },
  /** Whether a content script listens in the tab. */
  hasScript: (tabId: number) =>
    browser.tabs.sendMessage(tabId, {}).then(
      () => true,
      () => false,
    ),
};
export type Controls = typeof controls;
(globalThis as { controls?: Controls }).controls = controls;
