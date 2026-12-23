import type { BackgroundPort } from "@/src/engine/target.ts";
import type { ContentEvent, Reply, WebAuthnOutcome } from "@/src/protocol/messages.ts";
import {
  type Ceremony,
  type CredentialJson,
  HANDSHAKE,
  type PageAnswer,
  type PageRequest,
} from "./channel.ts";

// The isolated side of a passkey request. It passes requests of the page on to the background, and
// answers "native" whenever that does not work, so that the page always gets the browser's own
// implementation instead of an error.

/** The largest valid request excludes 64 credentials and has about 100,000 characters. */
const MAX_CHARACTERS = 128 * 1024;

interface Policy {
  features(): string[];
  allowsFeature(name: string): boolean;
}

/**
 * Whether the page itself has the origin of this frame, but one in between does not. The client
 * data has to say so, and the background cannot see it.
 */
const isSandwiched = () =>
  location.ancestorOrigins?.item(location.ancestorOrigins.length - 1) === origin &&
  !isSameOriginThroughout();

/** Whether all documents around this one have its origin. */
function isSameOriginThroughout(): boolean {
  try {
    for (let it: Window = window; it !== it.parent; it = it.parent) {
      if (it.parent.origin !== window.origin) return false;
    }
    return true;
  } catch {
    // The browser does not let us look at documents of other origins.
    return false;
  }
}

/**
 * Whether the page and the pages around it permit this. Firefox does not tell, and old versions of
 * Chromium do not know both names. Frames of other origins are then left to the browser.
 */
export function isPermitted(type: Ceremony): boolean {
  const { featurePolicy } = document as { featurePolicy?: Policy };
  const name = `publickey-credentials-${type}`;
  if (isSandwiched()) return false;
  return featurePolicy?.features().includes(name)
    ? featurePolicy.allowsFeature(name)
    : isSameOriginThroughout();
}

export function startBridge({ connect }: { readonly connect: () => BackgroundPort }): void {
  /** What the page waits for: our name of the request, and that of the page. */
  const pending = new Map<string, number>();
  /**
   * Requests that wait for a choice next to a field. The browser suspends the background long
   * before that, so they are sent again as soon as the user comes to such a field.
   */
  const conditional = new Map<string, object>();
  let isParked = false;
  let background: BackgroundPort | null = null;
  let page: MessagePort | undefined;

  const answer = (message: PageAnswer) => page?.postMessage(JSON.stringify(message));

  function settle(requestId: string, outcome?: WebAuthnOutcome | null): void {
    const id = pending.get(requestId);
    if (id === undefined) return;
    pending.delete(requestId);
    conditional.delete(requestId);
    if (outcome?.outcome === "credential") {
      const credential = outcome.credential as unknown as CredentialJson;
      answer({ id, type: "credential", credential });
    } else if (outcome?.outcome === "denied") answer({ id, type: "denied", error: outcome.error });
    else answer({ id, type: "native" });
  }

  function receive(message: ContentEvent | Reply<WebAuthnOutcome>): void {
    if ("type" in message) {
      if (message.type !== "webauthn/prompt") return;
      const id = pending.get(message.payload.requestId);
      if (id !== undefined) answer({ id, type: "prompt" });
      return;
    }
    settle(message.id, message.ok ? message.payload : null);
  }

  /** The background was suspended, or the extension was updated or removed. */
  function forget(): void {
    background = null;
    isParked = true;
    for (const requestId of [...pending.keys()]) if (!conditional.has(requestId)) settle(requestId);
  }

  function open(): BackgroundPort {
    if (background !== null) return background;
    // Fails after an update of the extension, until the page is loaded again.
    const opened = connect();
    background = opened;
    opened.onMessage.addListener((message) => {
      if (background === opened) receive(message as ContentEvent | Reply<WebAuthnOutcome>);
    });
    opened.onDisconnect.addListener(() => {
      if (background === opened) forget();
    });
    return opened;
  }

  function handle(request: PageRequest): void {
    const { id, type } = request;
    const requestId = `w${id}`;
    if (type === "cancel") {
      conditional.delete(requestId);
      if (!pending.delete(requestId)) return;
      const payload = { requestId };
      background?.postMessage({ v: 1, id: `x${id}`, type: "webauthn/cancel", payload });
      return;
    }
    if (!Number.isSafeInteger(id) || (type !== "create" && type !== "get")) return;
    if (pending.has(requestId)) return;
    pending.set(requestId, id);
    if (!isPermitted(type)) {
      settle(requestId);
      return;
    }
    try {
      const { mediation, options } = request;
      // The page cannot change what this script sees of it.
      const hasGesture = navigator.userActivation.isActive;
      const payload = { requestId, hasGesture, mediation, options };
      const message = { v: 1, id: requestId, type: `webauthn/${type}`, payload };
      if (type === "get" && mediation === "conditional") conditional.set(requestId, message);
      open().postMessage(message);
    } catch {
      settle(requestId);
    }
  }

  // Runs before all listeners of the page, which therefore do not see the handshake.
  const onHandshake = (event: MessageEvent) => {
    const [port] = event.ports;
    if (event.source !== window || event.data !== HANDSHAKE || port === undefined) return;
    event.stopImmediatePropagation();
    // One per document.
    removeEventListener("message", onHandshake, true);
    page = port;
    port.onmessage = ({ data }) => {
      if (typeof data !== "string" || data.length > MAX_CHARACTERS) return;
      try {
        handle(JSON.parse(data) as PageRequest);
      } catch {
        // Not from our page script.
      }
    };
  };
  addEventListener("message", onHandshake, true);
  addEventListener(
    "focusin",
    ({ target }) => {
      if (!isParked || conditional.size === 0 || !(target instanceof Element)) return;
      if (!/\bwebauthn\b/i.test(target.getAttribute("autocomplete") ?? "")) return;
      isParked = false;
      try {
        for (const message of conditional.values()) open().postMessage(message);
      } catch {
        for (const requestId of [...conditional.keys()]) settle(requestId);
      }
    },
    true,
  );
  // The browser closes the port of a page that it keeps for the back button without telling us.
  addEventListener("pagehide", () => {
    const opened = background;
    forget();
    opened?.disconnect();
  });
}
