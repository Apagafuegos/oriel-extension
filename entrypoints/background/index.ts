import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { createRouter } from "@/src/protocol/router.ts";

export default defineBackground(() => {
  const { runtime } = browser;
  const router = createRouter({
    extension: { id: runtime.id, baseUrl: runtime.getURL("/") },
    handlers: {},
    onRejected: (rejection) => console.warn("Message rejected", rejection),
  });
  // Messages from other extensions and web pages arrive on `onMessageExternal` and
  // `onConnectExternal`, which have no listener.
  runtime.onConnect.addListener(router.onConnect);
  runtime.onMessage.addListener((message, sender, sendResponse) => {
    void router.onMessage(message, sender).then(sendResponse);
    return true;
  });
});
