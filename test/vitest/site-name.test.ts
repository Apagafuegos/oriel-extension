import { expect, it } from "vitest";
import { siteName } from "@/src/vault/site-name.ts";

const registrableDomain = (host: string) => {
  if (!host.includes(".")) return null;
  return host
    .split(".")
    .slice(host.endsWith(".co.uk") ? -3 : -2)
    .join(".");
};

it.each([
  ["accounts.google.com", "Google"],
  ["mail.google.com", "Google"],
  ["login.live.com", "Microsoft"],
  ["auth.riotgames.com", "Riot Games"],
  ["www.spotify.com", "Spotify"],
  ["www.argos.co.uk", "Argos"],
  ["es.my-bank.com", "My Bank"],
  // Another part of the same domain may be another site.
  ["rare.carlos-santos.es", "rare.carlos-santos.es"],
  ["google.com.example.org", "google.com.example.org"],
  ["www.xn--ggle-0nda.com", "www.xn--ggle-0nda.com"],
  ["192.168.1.20", "192.168.1.20"],
  ["[::1]", "[::1]"],
  ["localhost", "localhost"],
])("calls %s %s", (host, name) => {
  expect(siteName(host, registrableDomain)).toBe(name);
});
