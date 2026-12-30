/** Parts before the domain that say nothing about whose site it is. */
const GENERIC = new Set(
  (
    "www m mobile web app my account accounts login signin sign-in logon auth oauth sso id idp " +
    "identity secure portal register signup sign-up join user users member members profile"
  ).split(" "),
);
/** Such as `es.example.com` and `en-us.example.com`. */
const LANGUAGE = /^[a-z]{2}(-[a-z]{2})?$/;

/** Sites with one account for all their parts, and names that their address does not spell. */
const BRANDS: ReadonlyMap<string, string> = new Map(
  Object.entries({
    ...{ aliexpress: "AliExpress", amazon: "Amazon", amazonaws: "AWS", apple: "Apple" },
    ...{ bbva: "BBVA", chatgpt: "ChatGPT", digitalocean: "DigitalOcean", ebay: "eBay" },
    ...{ epicgames: "Epic Games", facebook: "Facebook", github: "GitHub", gitlab: "GitLab" },
    ...{ google: "Google", icloud: "iCloud", ikea: "IKEA", linkedin: "LinkedIn" },
    ...{ microsoft: "Microsoft", microsoftonline: "Microsoft", openai: "OpenAI" },
    ...{ ovh: "OVH", ovhcloud: "OVHcloud", paypal: "PayPal", playstation: "PlayStation" },
    ...{ riotgames: "Riot Games", rockstargames: "Rockstar Games", soundcloud: "SoundCloud" },
    ...{ stackoverflow: "Stack Overflow", steamcommunity: "Steam", steampowered: "Steam" },
    ...{ tiktok: "TikTok", whatsapp: "WhatsApp", wordpress: "WordPress", youtube: "YouTube" },
  }),
);

/**
 * What to call a new login, so that `accounts.google.com` becomes `Google`. Where a part of the
 * address may tell one site from another, all of it stays.
 */
export function siteName(host: string, registrableDomain: (host: string) => string | null): string {
  // An address in numbers, or letters that may only look like others.
  if (/^[\d.]+$|[:[]|(^|\.)xn--/.test(host)) return host;
  const domain = registrableDomain(host);
  if (domain === null || !domain.includes(".")) return host;
  const [label = ""] = domain.split(".");
  if (domain === "live.com") return "Microsoft";
  const brand = BRANDS.get(label);
  if (brand !== undefined) return brand;
  const before = host.slice(0, -domain.length).split(".").filter(Boolean);
  if (!before.every((it) => GENERIC.has(it) || LANGUAGE.test(it))) return host;
  const words = label.split("-").filter(Boolean);
  return words.map((it) => it.replace(/^./, (first) => first.toUpperCase())).join(" ");
}
