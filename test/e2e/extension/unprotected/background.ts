import { browser } from "wxt/browser";

const harness = { menu: false, accessible: false, chosen: [] as string[], token: "none" };
Object.assign(globalThis, { harness });

browser.runtime.onMessage.addListener((message, sender) => {
  if (message !== "choose" || sender.tab?.id === undefined) return;
  harness.chosen.push("login");
  void browser.tabs.sendMessage(sender.tab.id, "fill");
});
