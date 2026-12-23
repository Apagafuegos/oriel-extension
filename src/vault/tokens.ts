import * as v from "valibot";
import { ProtocolError } from "@/src/protocol/errors.ts";
import { fromBase64, toBase64 } from "./base64.ts";
import type { Core } from "./core.ts";
import { NetError } from "./net.ts";
import type { Session } from "./session.ts";
import { createQueue, type StorageArea } from "./storage.ts";

// The tokens that the server accepts instead of the password. They are encrypted with a key of
// their own, which only the unlocked vault can read. Whoever holds that key can still store new
// tokens when the vault gets locked during a request, which matters because the server refuses
// the old ones from then on.

const NAME = "tokens";
/** A token that expires on its way to the server is of no use. */
const MARGIN_MS = 30_000;

const storedSchema = v.strictObject({
  v: v.literal(1),
  /** Encrypted by the vault. */
  key: v.string(),
  iv: v.string(),
  data: v.string(),
});
type Stored = v.InferOutput<typeof storedSchema>;

export interface Tokens {
  readonly access: string;
  readonly refresh: string;
  /** Milliseconds since 1970. */
  readonly expiresAt: number;
}
type SealingCore = Pick<Core, "encrypt_item" | "decrypt_text">;

const record = (userId: string) => [userId, "account", "token-key"] as const;
const importKey = (raw: Uint8Array<ArrayBuffer>) =>
  crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);

export function createTokens(options: {
  readonly session: Pick<Session, "run">;
  /** `storage.local` */
  readonly area: StorageArea;
  readonly now: () => number;
  /** Trades a refresh token for new tokens. The server accepts each one once. */
  readonly refresh: (token: string) => Promise<Tokens>;
  /** The server has refused to renew the tokens, which are deleted by then. */
  readonly onEnded: (error: NetError) => void;
}) {
  const { session, area, now, refresh, onEnded } = options;
  /** One request at a time. Using a refresh token twice ends the session of this device. */
  const enqueue = createQueue();

  async function store(sealedKey: string, key: CryptoKey, tokens: Tokens): Promise<void> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const text = new TextEncoder().encode(JSON.stringify(tokens));
    const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, text));
    const stored: Stored = { v: 1, key: sealedKey, iv: toBase64(iv), data: toBase64(data) };
    await area.set({ [NAME]: stored });
  }

  async function load() {
    const parsed = v.safeParse(storedSchema, (await area.get(NAME))[NAME]);
    if (!parsed.success) throw new ProtocolError("SignInNeeded");
    const stored = parsed.output;
    const raw = await session.run((core, handle, userId) =>
      core.decrypt_text(handle, fromBase64(stored.key), ...record(userId)),
    );
    const key = await importKey(fromBase64(raw));
    const algorithm = { name: "AES-GCM", iv: fromBase64(stored.iv) };
    const text = await crypto.subtle.decrypt(algorithm, key, fromBase64(stored.data));
    return { stored, key, tokens: JSON.parse(new TextDecoder().decode(text)) as Tokens };
  }

  /** A valid access token, a new one if needed. */
  async function current(stored: Stored, key: CryptoKey, tokens: Tokens, refused?: string) {
    if (tokens.access !== refused && tokens.expiresAt - MARGIN_MS > now()) return tokens.access;
    try {
      const next = await refresh(tokens.refresh);
      await store(stored.key, key, next);
      return next.access;
    } catch (error) {
      if (!(error instanceof NetError) || error.status !== 401) throw error;
      await area.remove(NAME);
      onEnded(error);
      throw new ProtocolError("SignInNeeded");
    }
  }

  return {
    /** After signing in. The session is still being opened then, so it is given here. */
    replace: (core: SealingCore, handle: number, userId: string, tokens: Tokens): Promise<void> =>
      enqueue(async () => {
        const raw = crypto.getRandomValues(new Uint8Array(32));
        const sealed = core.encrypt_item(handle, toBase64(raw), ...record(userId));
        await store(toBase64(sealed), await importKey(raw), tokens);
        raw.fill(0);
      }),

    /** An access token. `refused` is one that the server did not accept, although it looked valid. */
    access: (refused?: string): Promise<string> =>
      enqueue(async () => {
        const { stored, key, tokens } = await load();
        return current(stored, key, tokens, refused);
      }),

    /**
     * Trades the current tokens for new ones in another way. Nobody else gets or renews a token
     * meanwhile. `use` gets an access token.
     */
    exchange: (use: (access: string) => Promise<Tokens>): Promise<void> =>
      enqueue(async () => {
        const { stored, key, tokens } = await load();
        await store(stored.key, key, await use(await current(stored, key, tokens)));
      }),

    exist: async (): Promise<boolean> => (await area.get(NAME))[NAME] !== undefined,
    clear: () => enqueue(() => area.remove(NAME)),
  };
}
