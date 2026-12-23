import type { NativeListeners, NativePort } from "./client.ts";

/** The name under which the desktop app registers its native host. */
export const HOST = "com.oriel.bridge";

interface Port {
  readonly error?: { readonly message?: string } | null;
  readonly onMessage: { addListener(listener: (message: unknown) => void): void };
  readonly onDisconnect: { addListener(listener: (port: Port) => void): void };
  postMessage(message: unknown): void;
  disconnect(): void;
}
/** The part of `browser.runtime` that is needed here. */
export interface NativeRuntime {
  readonly lastError?: { readonly message?: string } | null | undefined;
  connectNative(name: string): Port;
}

/** Starts the native host. The browser tells only in the words of its error what went wrong. */
export const connectNative =
  (runtime: NativeRuntime) =>
  ({ onMessage, onClose }: NativeListeners): NativePort => {
    const port = runtime.connectNative(HOST);
    port.onMessage.addListener(onMessage);
    port.onDisconnect.addListener((it) => {
      const text = it.error?.message ?? runtime.lastError?.message ?? "";
      onClose(/not found|no such native/i.test(text) ? "not-installed" : "closed");
    });
    return {
      send: (message) => port.postMessage(message),
      close: () => port.disconnect(),
    };
  };
