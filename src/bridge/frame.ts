import * as v from "valibot";
import { fromBase64, toBase64 } from "@/src/vault/base64.ts";

// What travels between the browser and the native host. The host reads only this envelope. The
// content is for the desktop app, and encrypted after the handshake.

/** The largest content, before and after encryption. */
export const MAX_FRAME_BYTES = 1024 * 1024;
const TAG_BYTES = 16;
const MAX_TEXT = Math.ceil((MAX_FRAME_BYTES + TAG_BYTES) / 3) * 4;

const schema = v.union([
  v.strictObject({
    v: v.literal(1),
    data: v.pipe(v.string(), v.minLength(1), v.maxLength(MAX_TEXT), v.base64()),
  }),
  // From the host itself. Nobody has signed it, so it may only end a connection.
  v.strictObject({ v: v.literal(1), error: v.literal("desktop-not-running") }),
]);

export const toFrame = (content: Uint8Array) => ({ v: 1, data: toBase64(content) }) as const;

/** The content, `null` if the host cannot reach the desktop app. Throws if it is anything else. */
export function readFrame(message: unknown): Uint8Array | null {
  const frame = v.parse(schema, message);
  return "data" in frame ? fromBase64(frame.data) : null;
}
