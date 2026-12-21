import lexicon from "@pk/autofill-lexicon/lexicon.json" with { type: "json" };
import type { FieldKind } from "@/src/protocol/kinds.ts";
import type { ContentSender } from "@/src/protocol/sender.ts";

// Decides whether a document may receive values of an item. Uses only what the browser reports
// about the document, never what the document says.

/** Cross-site frames that were reviewed for one purpose. */
export interface AllowedFrame {
  readonly host: string;
  readonly match: string;
  readonly purpose: string;
  readonly kinds: readonly string[];
}

/** Result of `match_uris` for the item and the origin of the document. */
export interface UriMatch {
  readonly matches: boolean;
  /** The item was saved for HTTPS, and the document came over HTTP. */
  readonly schemeDowngrade: boolean;
}

export interface TargetRequest {
  readonly sender: Pick<ContentSender, "frameId" | "origin" | "originReported" | "topOrigin">;
  /** Identities follow the stricter rules of cards, because they match no address either. */
  readonly purpose: "login" | "card" | "identity";
  /** `null` for items without addresses. */
  readonly match: UriMatch | null;
  /** Only the popup can show the warning that an insecure page needs. */
  readonly fromPopup: boolean;
  /** `registrable_domain`, or `null` for IP addresses and public suffixes. */
  readonly registrableDomain: (host: string) => string | null;
  readonly allowedFrames?: readonly AllowedFrame[];
}

export type RefusalCode =
  | "OpaqueOrigin"
  /** A frame whose origin or surrounding page the browser does not tell. */
  | "UnknownOrigin"
  | "InsecurePage"
  | "OriginMismatch";

export type Verdict =
  /** `kinds` limits what the document may receive. */
  | { readonly verdict: "allow"; readonly kinds?: readonly FieldKind[] }
  /** The user has to agree in the extension's own window, which names the sites. */
  | {
      readonly verdict: "confirm";
      readonly reasons: readonly ("insecure" | "cross-site")[];
      readonly origin: string;
      readonly topOrigin: string;
    }
  | { readonly verdict: "refuse"; readonly code: RefusalCode };

const refuse = (code: RefusalCode): Verdict => ({ verdict: "refuse", code });

const isLoopback = ({ hostname }: URL) =>
  hostname === "localhost" ||
  hostname.endsWith(".localhost") ||
  hostname === "[::1]" ||
  /^127(?:\.\d+){3}$/.test(hostname);
const isInsecure = (url: URL) => url.protocol !== "https:" && !isLoopback(url);

export function decideTarget(request: TargetRequest): Verdict {
  const { sender, purpose, match, fromPopup, registrableDomain } = request;
  const { allowedFrames = lexicon.frames } = request;
  const { origin, topOrigin, frameId } = sender;
  const isFrame = frameId !== 0;
  if (origin === null) return refuse("OpaqueOrigin");
  // Without a reported origin, a sandboxed frame looks like the site it was loaded from.
  if (isFrame && (!sender.originReported || topOrigin === null)) return refuse("UnknownOrigin");
  const url = new URL(origin);
  const top = new URL(topOrigin ?? origin);

  const reasons: ("insecure" | "cross-site")[] = [];
  if (purpose === "login") {
    if (match?.matches !== true) return refuse("OriginMismatch");
    if (match.schemeDowngrade && !isLoopback(url)) {
      if (!fromPopup) return refuse("InsecurePage");
      reasons.push("insecure");
    }
  } else if (isInsecure(url) || isInsecure(top)) {
    // Whoever controls the network controls the page around a secure frame.
    return refuse("InsecurePage");
  }

  let kinds: readonly FieldKind[] | undefined;
  const site = (it: URL) => `${it.protocol}//${registrableDomain(it.hostname) ?? it.host}`;
  if (isFrame && site(url) !== site(top)) {
    const allowed = allowedFrames.find(
      (frame) =>
        frame.purpose === (purpose === "login" ? "sso" : "payment") &&
        purpose !== "identity" &&
        url.protocol === "https:" &&
        url.port === "" &&
        !isInsecure(top) &&
        (frame.match === "host"
          ? frame.host === url.hostname
          : frame.host === registrableDomain(url.hostname)),
    );
    if (allowed === undefined) reasons.push("cross-site");
    // The list was checked against the kinds of the lexicon when it was built.
    else kinds = allowed.kinds as readonly FieldKind[];
  }
  if (reasons.length > 0) {
    return { verdict: "confirm", reasons, origin, topOrigin: topOrigin ?? origin };
  }
  return kinds === undefined ? { verdict: "allow" } : { verdict: "allow", kinds };
}
