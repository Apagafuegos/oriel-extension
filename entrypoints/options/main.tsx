import { render } from "solid-js/web";
import { browser } from "wxt/browser";
import {
  agentRecords,
  clipboardAccess,
  dropFullAccess,
  requestFullAccess,
  requestNative,
  requestServer,
} from "@/src/permissions.ts";
import { client } from "@/src/ui/client.ts";
import { loadTexts, t } from "@/src/ui/i18n.ts";
import { UNKNOWN } from "@/src/ui/tab.ts";
import { App } from "./App.tsx";
import "@/src/ui/base.css";
import "@/src/ui/app.css";
import "./style.css";

const ACCESS = {
  ...{ requestServer, requestFull: requestFullAccess, dropFull: dropFullAccess },
  ...(import.meta.env.BROWSER === "safari"
    ? {}
    : { requestNative, clipboard: clipboardAccess, requestAgentRecords: agentRecords.request }),
};

const root = document.getElementById("app");
if (root) {
  const [state] = await Promise.all([
    client.send("session/state", {}).catch(() => UNKNOWN),
    loadTexts(browser.i18n.getUILanguage()),
  ]);
  document.title = `Password Keeper: ${t("popup.settings")}`;
  render(() => <App client={client} state={state} access={ACCESS} />, root);
}
