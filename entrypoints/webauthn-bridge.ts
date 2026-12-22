import { browser } from "wxt/browser";
import { defineUnlistedScript } from "wxt/utils/define-unlisted-script";
import { startBridge } from "@/src/webauthn/bridge.ts";

/**
 * Isolated world, before any script of the page. The content script comes too late for this, because
 * sites ask for passkeys while they load.
 */
export default defineUnlistedScript({
  exclude: ["safari"],
  main: () => startBridge({ connect: () => browser.runtime.connect() }),
});
