import { render } from "solid-js/web";
import { browser } from "wxt/browser";
import { App } from "@/src/ui/App.tsx";
import { client } from "@/src/ui/client.ts";
import { loadTexts } from "@/src/ui/i18n.ts";
import { toTab, UNKNOWN } from "@/src/ui/tab.ts";
import "@/src/ui/base.css";
import "@/src/ui/app.css";
import "./style.css";

/** The page that is meant. A popup in a window of its own is told which one, see `openPopup`. */
async function findTab() {
  const given = Number(new URLSearchParams(location.search).get("tab") ?? Number.NaN);
  const tab = Number.isSafeInteger(given)
    ? await browser.tabs.get(given).catch(() => undefined)
    : (await browser.tabs.query({ active: true, currentWindow: true }))[0];
  return toTab(tab);
}

const root = document.getElementById("app");
if (root) {
  const [state, tab] = await Promise.all([
    client.send("session/state", {}).catch(() => UNKNOWN),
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
        onFilled={() => close()}
        onOpenSettings={openSettings}
      />
    ),
    root,
  );
}
