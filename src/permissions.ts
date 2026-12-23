import { browser } from "wxt/browser";

// Which sites the extension may touch. The user decides, and can change it in the browser as well,
// so nothing here is ever remembered: the browser is asked each time.

/** All web pages. Together with the page scripts, this is the full mode. */
export const SITES = ["https://*/*", "http://*/*"];

/** Firefox knows no ports in patterns. Without one, a pattern covers all of them. */
export const serverPattern = (origin: string): string => {
  const { protocol, hostname } = new URL(origin);
  return `${protocol}//${hostname}/*`;
};

export const hasFullAccess = () => browser.permissions.contains({ origins: SITES });
export const canReach = (origin: string) =>
  browser.permissions.contains({ origins: [serverPattern(origin)] });

export const canUseNative = () =>
  browser.permissions.contains({ permissions: ["nativeMessaging"] });

// Browsers show these questions only as the direct answer to a click, so a page of the extension
// has to call them, and before it waits for anything else.

export const requestFullAccess = () => browser.permissions.request({ origins: SITES });
/** For the native host of the desktop app. */
export const requestNative = () =>
  browser.permissions.request({ permissions: ["nativeMessaging"] });
const CLIPBOARD = { permissions: ["clipboardRead" as const] };
/** For clearing the clipboard only while it still holds what was copied here. */
export const clipboardAccess = {
  isAllowed: () => browser.permissions.contains(CLIPBOARD),
  request: () => browser.permissions.request(CLIPBOARD),
  drop: () => browser.permissions.remove(CLIPBOARD),
};
export const requestServer = (origin: string) =>
  browser.permissions.request({ origins: [serverPattern(origin)] });
/**
 * Back to the minimal mode, in which sync goes on. Chromium takes the access to the server away
 * together with that to all sites, but gives it back without a question during the same click.
 */
export async function dropFullAccess(server: string | undefined): Promise<void> {
  await browser.permissions.remove({ origins: SITES });
  if (server !== undefined && !(await canReach(server))) await requestServer(server);
}
