import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import { browser } from "wxt/browser";
import { App, type Tab } from "@/src/ui/App.tsx";
import { client } from "@/src/ui/client.ts";
import { loadTexts } from "@/src/ui/i18n.ts";
import { toTab, UNKNOWN } from "@/src/ui/tab.ts";
import "@/src/ui/base.css";
import "@/src/ui/app.css";
import "./style.css";

const [tab, setTab] = createSignal<Tab | null>(null, {
  // The browser reports much more than another page.
  equals: (a, b) => a?.id === b?.id && a?.origin === b?.origin,
});
/** The tab in front of the window that the panel belongs to. */
async function follow(): Promise<void> {
  const [active] = await browser.tabs.query({ active: true, currentWindow: true });
  setTab(toTab(active));
}

const root = document.getElementById("app");
if (root) {
  const update = () => void follow().catch(() => setTab(null));
  browser.tabs.onActivated.addListener(update);
  browser.tabs.onUpdated.addListener((_, { url, status }) => {
    if (url !== undefined || status !== undefined) update();
  });
  // The user may have given access to the page, or taken it away.
  client.onSessionChanged(update);
  const [state] = await Promise.all([
    client.send("session/state", {}).catch(() => UNKNOWN),
    follow(),
    loadTexts(browser.i18n.getUILanguage()),
  ]);
  render(
    () => (
      <App
        client={client}
        state={state}
        tab={tab()}
        isPanel
        onFilled={() => {}}
        onOpenSettings={() => void browser.runtime.openOptionsPage()}
      />
    ),
    root,
  );
}
