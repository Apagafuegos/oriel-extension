/** Extension documents by file name. Any other extension URL is refused. */
const DOCUMENTS = {
  "popup.html": "popup",
  "sidepanel.html": "sidepanel",
  "options.html": "options",
  "confirm.html": "confirm",
  "menu.html": "menu",
  "notice.html": "notice",
} as const;

export type FrameClass = "menu" | "notice";
export type PageClass = "popup" | "sidepanel" | "options" | "confirm";
export type SenderClass = "content" | FrameClass | PageClass;

export interface ContentSender {
  readonly class: "content";
  readonly tabId: number;
  readonly frameId: number;
  readonly documentId: string | undefined;
  /** Web origin of the document. `null` for opaque origins and schemes other than HTTP(S). */
  readonly origin: string | null;
  /**
   * False when the browser reported no origin and it was read from the URL. A sandboxed document
   * then looks like its site, so such an origin is not enough to release a value in a frame.
   */
  readonly originReported: boolean;
  /** Origin of the tab's top document, or `null` when it is opaque or the browser hides it. */
  readonly topOrigin: string | null;
}
/** Extension document inside a web page. The page chose to put it there, so it needs a token. */
export interface FrameSender {
  readonly class: FrameClass;
  readonly tabId: number;
  readonly frameId: number;
}
export interface PageSender {
  readonly class: PageClass;
}
export type Sender = ContentSender | FrameSender | PageSender;

/** The part of `runtime.MessageSender` that identifies a sender. */
export interface BrowserSender {
  readonly id?: string | undefined;
  readonly url?: string | undefined;
  readonly origin?: string | undefined;
  readonly frameId?: number | undefined;
  readonly documentId?: string | undefined;
  readonly tab?:
    | { readonly id?: number | undefined; readonly url?: string | undefined }
    | undefined;
}

export interface ExtensionIdentity {
  /** `runtime.id` */
  readonly id: string;
  /** `runtime.getURL("/")`, for example `chrome-extension://abc/` */
  readonly baseUrl: string;
}

function webOrigin(url: string | undefined): string | null {
  if (url === undefined || !URL.canParse(url)) return null;
  const { protocol, origin } = new URL(url);
  return protocol === "https:" || protocol === "http:" ? origin : null;
}

const isId = (value: number | undefined): value is number =>
  value !== undefined && Number.isInteger(value) && value >= 0;

/**
 * Works out who sent a message from what the browser says about the sender. Returns `null` for
 * anything that does not fit one class exactly.
 */
export function identifySender(
  sender: BrowserSender | undefined,
  extension: ExtensionIdentity,
): Sender | null {
  if (sender === undefined || sender.id !== extension.id || !sender.url) return null;
  const { url, origin, frameId, documentId } = sender;
  const tabId = sender.tab?.id;

  if (url.startsWith(extension.baseUrl)) {
    // Differs for a sandboxed copy, whose origin is opaque.
    if (origin !== undefined && `${origin}/` !== extension.baseUrl) return null;
    const file = url.slice(extension.baseUrl.length).split(/[?#]/, 1)[0] ?? "";
    if (!Object.hasOwn(DOCUMENTS, file)) return null;
    const documentClass = DOCUMENTS[file as keyof typeof DOCUMENTS];
    if (documentClass === "menu" || documentClass === "notice") {
      if (!isId(tabId) || !isId(frameId) || frameId === 0) return null;
      return { class: documentClass, tabId, frameId };
    }
    // A trusted page is never a frame of another document.
    return frameId === undefined || frameId === 0 ? { class: documentClass } : null;
  }

  // Other extension URLs, for example of an older installation, are not web pages.
  if (/^[a-z-]+-extension:/i.test(url)) return null;
  if (!isId(tabId) || !isId(frameId)) return null;
  const ownOrigin = webOrigin(origin ?? url);
  return {
    class: "content",
    tabId,
    frameId,
    documentId,
    origin: ownOrigin,
    originReported: origin !== undefined,
    topOrigin: frameId === 0 ? ownOrigin : webOrigin(sender.tab?.url),
  };
}
