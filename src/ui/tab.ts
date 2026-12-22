import type { Browser } from "wxt/browser";
import type { SessionState } from "@/src/protocol/messages.ts";
import type { Tab } from "./App.tsx";

/** What the vault has to know about a tab. The browser tells the address only with access to it. */
export function toTab(tab: Pick<Browser.tabs.Tab, "id" | "url"> | undefined): Tab | null {
  if (tab?.id === undefined) return null;
  const url = tab.url !== undefined && URL.canParse(tab.url) ? new URL(tab.url) : null;
  const isPage = url?.protocol === "https:" || url?.protocol === "http:";
  return { id: tab.id, origin: isPage ? url.origin : null };
}

/** Until the background answers, a locked vault is the safe thing to show. */
export const UNKNOWN: SessionState = {
  ...{ status: "locked", mode: "minimal", offline: false, signInNeeded: false, retryAt: null },
};
