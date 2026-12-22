import { browser } from "wxt/browser";
import type { ClipboardDevice } from "./clipboard.ts";
import { createQueue } from "./storage.ts";

export type ClipboardRequest = { action: "write"; text: string } | { action: "read" };
export type ClipboardAnswer = { ok: true; text: string } | { ok: false };

const OFFSCREEN_URL = "/offscreen.html";
const TIMEOUT_MS = 5_000;
/** The text is still on its way to the system after "copy" returns. Closing too soon loses it. */
const CLOSE_MS = 1_000;

/** The few members of `clients` that are needed here. It is not in the DOM types. */
interface OffscreenClient {
  readonly url: string;
  postMessage(message: unknown, transfer: Transferable[]): void;
}
interface ServiceWorkerClients {
  matchAll(options: {
    readonly type: "all";
    readonly includeUncontrolled: boolean;
  }): Promise<OffscreenClient[]>;
}
const clients = (globalThis as { clients?: ServiceWorkerClients }).clients;

/** Chromium's background has no clipboard, so a hidden document does the work. */
export function offscreenClipboard(): ClipboardDevice {
  const enqueue = createQueue();

  let closing: ReturnType<typeof setTimeout> | undefined;

  /** Also finds one that a suspended background has left open. */
  async function isOpen(): Promise<boolean> {
    const contexts = await browser.runtime.getContexts?.({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
    return contexts !== undefined && contexts.length > 0;
  }
  async function close(): Promise<void> {
    if (await isOpen()) await browser.offscreen.closeDocument();
  }

  async function findDocument(): Promise<OffscreenClient> {
    const url = browser.runtime.getURL(OFFSCREEN_URL);
    const all = await clients?.matchAll({ type: "all", includeUncontrolled: true });
    const found = all?.find((client) => client.url === url);
    if (found === undefined) throw new Error("The offscreen document did not open");
    return found;
  }

  /** Never `runtime.sendMessage`: every page of the extension would receive the secret. */
  function ask(request: ClipboardRequest): Promise<ClipboardAnswer> {
    return enqueue(async () => {
      clearTimeout(closing);
      if (!(await isOpen())) {
        await browser.offscreen.createDocument({
          url: OFFSCREEN_URL,
          reasons: ["CLIPBOARD"],
          justification: "Copy secrets and remove them again",
        });
      }
      const channel = new MessageChannel();
      try {
        const client = await findDocument();
        return await new Promise<ClipboardAnswer>((resolve, reject) => {
          const timeout = setTimeout(
            () => reject(new Error("The offscreen document did not answer")),
            TIMEOUT_MS,
          );
          channel.port1.onmessage = (event) => {
            clearTimeout(timeout);
            resolve(event.data as ClipboardAnswer);
          };
          client.postMessage(request, [channel.port2]);
        });
      } finally {
        channel.port1.close();
        closing = setTimeout(() => void enqueue(close).catch(() => {}), CLOSE_MS);
      }
    });
  }

  return {
    async write(text) {
      const answer = await ask({ action: "write", text });
      if (!answer.ok) throw new Error("The offscreen document could not write");
    },
    async read() {
      if (!(await browser.permissions.contains({ permissions: ["clipboardRead"] }))) return null;
      const answer = await ask({ action: "read" });
      if (!answer.ok) throw new Error("The offscreen document could not read");
      return answer.text;
    },
  };
}

/** Firefox and Safari run the background as a page, which has a clipboard of its own. */
export function pageClipboard(): ClipboardDevice {
  return {
    write: (text) => navigator.clipboard.writeText(text),
    async read() {
      if (!(await browser.permissions.contains({ permissions: ["clipboardRead"] }))) return null;
      return navigator.clipboard.readText();
    },
  };
}
