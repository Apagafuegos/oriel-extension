import { createQueue, type StorageArea } from "./storage.ts";

const NAME = "clipboard";
const RETRY_MS = 60_000;

export interface ClipboardDevice {
  write(text: string): Promise<void>;
  /** The text in the clipboard, or null if this browser or the user does not allow reading. */
  read(): Promise<string | null>;
}

interface Pending {
  readonly dueAt: number;
  readonly salt: string;
  readonly digest: string;
}

export interface ClipboardOptions {
  readonly device: ClipboardDevice;
  /** `storage.session` */
  readonly area: StorageArea;
  readonly now: () => number;
  /** 0 turns clearing off. */
  readonly clearAfterSeconds: () => Promise<number>;
  /** Asks for a call of `sweep` at a time, also if the background is suspended until then. */
  readonly wakeAt: (name: string, time: number | null) => void;
  readonly onError: (error: unknown) => void;
}

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (it) => it.charCodeAt(0));

/** SHA-256 over the salt bytes followed by the UTF-8 text, so equal text only matches its salt. */
async function digestOf(salt: Uint8Array, text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const input = new Uint8Array(salt.length + bytes.length);
  input.set(salt);
  input.set(bytes, salt.length);
  return toBase64(new Uint8Array(await crypto.subtle.digest("SHA-256", input)));
}

export function createClipboard(options: ClipboardOptions): {
  copy(text: string): Promise<void>;
  /** Removes the secret now, for example because the vault locks. */
  clear(): Promise<void>;
  /** Removes the secret if its time has come. */
  sweep: { name: "clipboard"; run(): Promise<void> };
} {
  const { device, area, now, clearAfterSeconds, wakeAt, onError } = options;
  const enqueue = createQueue();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const disarm = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    wakeAt(NAME, null);
  };

  /** Asks for a sweep at `dueAt` and runs one here too, because alarms can be late. */
  const arm = (dueAt: number): void => {
    if (timer !== null) clearTimeout(timer);
    wakeAt(NAME, dueAt);
    timer = setTimeout(
      () => {
        timer = null;
        void sweep.run().catch(onError);
      },
      Math.max(0, dueAt - now()),
    );
  };

  const load = async (): Promise<Pending | null> =>
    ((await area.get(NAME))[NAME] as Pending | undefined) ?? null;

  async function remove(): Promise<void> {
    await area.remove(NAME);
    disarm();
  }

  async function runClear(): Promise<void> {
    const pending = await load();
    if (pending === null) return;
    let text: string | null;
    try {
      text = await device.read();
    } catch {
      text = null;
    }
    if (text !== null && (await digestOf(fromBase64(pending.salt), text)) !== pending.digest) {
      await remove();
      return;
    }
    try {
      // An empty string is ignored by some browsers.
      await device.write(" ");
    } catch (error) {
      wakeAt(NAME, now() + RETRY_MS);
      throw error;
    }
    await remove();
  }

  const sweep = {
    name: "clipboard" as const,
    run: () =>
      enqueue(async () => {
        const pending = await load();
        if (pending === null) return;
        if (pending.dueAt > now()) {
          wakeAt(NAME, pending.dueAt);
          return;
        }
        await runClear();
      }),
  };

  return {
    copy: (text: string) =>
      enqueue(async () => {
        const seconds = await clearAfterSeconds();
        if (seconds <= 0) {
          await device.write(text);
          await remove();
          return;
        }
        const before = await load();
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const dueAt = now() + seconds * 1000;
        // Stored before the write, so a background that is suspended in between still clears.
        await area.set({
          [NAME]: {
            dueAt,
            salt: toBase64(salt),
            digest: await digestOf(salt, text),
          } satisfies Pending,
        });
        // Also before the write, or nothing would wake a background that is suspended in between.
        arm(dueAt);
        try {
          await device.write(text);
        } catch (error) {
          // A failed copy must not lose the pending clear of an earlier one.
          if (before === null) await remove();
          else {
            await area.set({ [NAME]: before });
            arm(before.dueAt);
          }
          throw error;
        }
      }),
    clear: () => enqueue(runClear),
    sweep,
  };
}
