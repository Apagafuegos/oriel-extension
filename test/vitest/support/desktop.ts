import { connect as connectSocket } from "node:net";
import type { NativeListeners } from "@/src/bridge/client.ts";
import { createPairingStore } from "@/src/bridge/identity.ts";
import { createReader, encodeMessage } from "../../mock-host/main.ts";
import { memoryArea } from "./background.ts";

// What the bridge needs from a browser: a place for its keys, and a line to the desktop app.

/** What stays on the device when the browser is closed. */
export function createDevice() {
  const keys = new Map<string, CryptoKey>();
  const area = memoryArea();
  const store = {
    get: async (name: string) => keys.get(name),
    set: async (name: string, key: CryptoKey) => void keys.set(name, key),
    delete: async (name: string) => void keys.delete(name),
  };
  return { area, keys, store, pairings: createPairingStore({ area, keys: store }) };
}

const open = new Set<() => void>();
/** Like a native host that passes everything on. */
export const connectTo =
  (path: string) =>
  ({ onMessage, onClose }: NativeListeners) => {
    const socket = connectSocket(path);
    let isClosed = false;
    const close = () => {
      isClosed = true;
      open.delete(close);
      socket.destroy();
    };
    open.add(close);
    socket.on("data", createReader(onMessage));
    socket.on("error", () => {});
    socket.on("close", () => isClosed || onClose("closed"));
    return { close, send: (message: unknown) => void socket.write(encodeMessage(message)) };
  };
/** Call this after each test. */
export const closeAll = () => {
  for (const close of open) close();
};
