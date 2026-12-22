import { render } from "solid-js/web";
import { browser } from "wxt/browser";
import { client } from "@/src/ui/client.ts";
import { loadTexts } from "@/src/ui/i18n.ts";
import { App } from "./App.tsx";
import "@/src/ui/base.css";
import "./style.css";

/** The page that is meant. A popup in a window of its own is told which one, see `openPopup`. */
async function findTab() {
  const given = Number(new URLSearchParams(location.search).get("tab") ?? Number.NaN);
  const tab = Number.isSafeInteger(given)
    ? await browser.tabs.get(given).catch(() => undefined)
    : (await browser.tabs.query({ active: true, currentWindow: true }))[0];
  if (tab?.id === undefined) return null;
  const url = tab.url !== undefined && URL.canParse(tab.url) ? new URL(tab.url) : null;
  const isPage = url?.protocol === "https:" || url?.protocol === "http:";
  return { id: tab.id, host: isPage ? url.hostname : null };
}

const root = document.getElementById("app");
if (root) {
  // Until the background answers, a locked vault is the safe thing to show.
  const LOCKED = {
    status: "locked",
    mode: "minimal",
    offline: false,
    signInNeeded: false,
  } as const;
  const [state, tab] = await Promise.all([
    client.send("session/state", {}).catch(() => ({ ...LOCKED, retryAt: null })),
    findTab(),
    loadTexts(browser.i18n.getUILanguage()),
  ]);
  const openSettings = () => {
    void browser.runtime.openOptionsPage().then(() => close());
  };
  render(
    () => (
      <App
        client={client}
        state={state}
        tab={tab}
        onClose={() => close()}
        onOpenSettings={openSettings}
      />
    ),
    root,
  );
}
