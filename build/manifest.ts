import type { UserManifest } from "wxt";
import { FILL_COMMAND } from "../src/engine/commands.ts";

export const TARGETS = ["chrome", "firefox", "safari"] as const;
export type Target = (typeof TARGETS)[number];

/**
 * The server origin is chosen by the user, so `connect-src` cannot name it. `src/vault/net.ts`
 * compares every URL with the configured origin, and lint forbids network calls elsewhere.
 */
const EXTENSION_PAGES_CSP = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  "connect-src 'self' https: wss: http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const COMMON_PERMISSIONS = [
  "storage",
  "alarms",
  "scripting",
  "activeTab",
  "contextMenus",
  "clipboardWrite",
] as const;

/** Pages can load these documents too. They stay empty without a token from the background. */
const FRAME_RESOURCES = {
  resources: ["menu.html", "notice.html"],
  matches: ["https://*/*", "http://*/*"],
};

/** Manifest entries that WXT cannot derive from the entrypoints. */
export function manifest(browser: string): UserManifest {
  const common = {
    name: "Password Keeper",
    // Site access is requested during onboarding and can be refused or revoked.
    optional_host_permissions: ["https://*/*", "http://*/*"],
    content_security_policy: { extension_pages: EXTENSION_PAGES_CSP },
    web_accessible_resources: [FRAME_RESOURCES],
    commands: {
      [FILL_COMMAND]: {
        suggested_key: { default: "Ctrl+Shift+F", mac: "MacCtrl+Shift+F" },
        description: "Fill the login for this page",
      },
    },
  };
  switch (browser as Target) {
    case "chrome":
      return {
        ...common,
        minimum_chrome_version: "120",
        // Pages cannot find the extension by its public id. The others have a random host anyway.
        web_accessible_resources: [{ ...FRAME_RESOURCES, use_dynamic_url: true }],
        permissions: [...COMMON_PERMISSIONS, "idle", "offscreen", "sidePanel"],
        optional_permissions: ["nativeMessaging", "clipboardRead"],
      };
    case "firefox":
      return {
        ...common,
        // Firefox has `idle` too, but never reports a locked computer.
        permissions: [...COMMON_PERMISSIONS],
        optional_permissions: ["nativeMessaging", "clipboardRead"],
        browser_specific_settings: {
          gecko: {
            id: "pk-extension@password-keeper",
            strict_min_version: "140.0",
            // Mozilla counts everything that leaves the browser, also encrypted and to the user's
            // own server. The site that an agent filled is sent only after a separate yes.
            data_collection_permissions: {
              required: [
                "authenticationInfo",
                "personallyIdentifyingInfo",
                "financialAndPaymentInfo",
              ],
              optional: ["browsingActivity"],
            },
            // Firefox looks here for new versions, because the file does not come from its store.
            update_url:
              "https://raw.githubusercontent.com/Apagafuegos/pk-extension/main/updates.json",
          },
        },
      };
    case "safari":
      // Safari has no `idle` or `clipboardRead`. Its OS credential provider handles passkeys.
      return {
        ...common,
        permissions: [...COMMON_PERMISSIONS],
        optional_permissions: ["nativeMessaging"],
        browser_specific_settings: { safari: { strict_min_version: "17.0" } },
      };
    default:
      throw new Error(`No manifest for "${browser}". Build targets: ${TARGETS.join(", ")}`);
  }
}
