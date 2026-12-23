import { browser } from "wxt/browser";

// How the server lists this device, so that the user recognizes it among the others.

interface Brands {
  readonly brands: readonly { readonly brand: string }[];
}
const SYSTEMS: Readonly<Record<string, string>> = {
  ...{ mac: "macOS", win: "Windows", android: "Android", cros: "ChromeOS", linux: "Linux" },
  ...{ openbsd: "OpenBSD", ios: "iOS" },
};
const NAMES: Readonly<Record<string, string>> = {
  "Google Chrome": "Chrome",
  "Microsoft Edge": "Edge",
};

/** Chromium lists itself, a made-up name and the browser that is built on it. */
export function browserName(target: string, data: Brands | undefined): string {
  if (target === "firefox") return "Firefox";
  if (target === "safari") return "Safari";
  const brands = data?.brands.map(({ brand }) => brand) ?? [];
  const own = brands.find((it) => it !== "Chromium" && !/not.*brand/i.test(it));
  return own === undefined ? "Chromium" : (NAMES[own] ?? own);
}

export async function deviceName(): Promise<{ readonly name: string; readonly platform: string }> {
  const platform = import.meta.env.BROWSER;
  const { userAgentData } = navigator as { readonly userAgentData?: Brands };
  const { os } = await browser.runtime.getPlatformInfo();
  const name = browserName(platform, userAgentData);
  return { name: `${name}, ${SYSTEMS[os] ?? os}`, platform };
}
