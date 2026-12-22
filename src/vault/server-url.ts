import { ProtocolError } from "@/src/protocol/errors.ts";

/** The names that the content security policy also allows without encryption. */
const LOOPBACK: readonly string[] = ["localhost", "127.0.0.1"];

/** The origin of the server that the user typed. Without a scheme, it is `https`. */
export function parseServerUrl(text: string): string {
  const typed = text.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`);
  } catch {
    throw new ProtocolError("InvalidServer");
  }
  const { protocol, hostname, username, password, pathname, search, hash } = url;
  if (protocol !== "https:" && protocol !== "http:") throw new ProtocolError("InvalidServer");
  // Some browsers accept a space in a name and escape it.
  if (hostname.includes("%")) throw new ProtocolError("InvalidServer");
  // The interface is at the root. Ignoring the rest would send requests to somewhere unexpected.
  if (username || password || pathname !== "/" || search || hash) {
    throw new ProtocolError("InvalidServer");
  }
  if (protocol === "http:" && !LOOPBACK.includes(hostname)) {
    throw new ProtocolError("InsecureServer");
  }
  return url.origin;
}
