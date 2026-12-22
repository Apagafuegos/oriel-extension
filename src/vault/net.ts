import * as v from "valibot";
import { type ErrorCode, ProtocolError } from "@/src/protocol/errors.ts";

// The only file that uses the network. It talks to the server of the user and to nobody else.

const TIMEOUT_MS = 30_000;
const PREFIX = "/api/v1/";

/** Without an answer, `status` is 0. */
export class NetError extends ProtocolError {
  readonly status: number;
  /** What the server says about the error, not validated. */
  readonly details: unknown;

  constructor(status: number, details?: unknown) {
    super(codeOf(status));
    this.name = "NetError";
    this.status = status;
    this.details = details;
  }
}
function codeOf(status: number): ErrorCode {
  if (status === 0) return "Offline";
  if (status === 401) return "AuthenticationFailed";
  if (status === 404) return "NotFound";
  return status === 429 ? "TooManyAttempts" : "ServerError";
}

export interface NetRequest<Schema extends v.GenericSchema> {
  readonly method: "GET" | "POST" | "PUT" | "DELETE";
  readonly path: string;
  readonly body?: object;
  readonly token?: string;
  /** The answer. Unknown properties are dropped. */
  readonly reply: Schema;
}

const errorSchema = v.object({ error: v.object({ details: v.optional(v.unknown()) }) });

/** `server` is an origin from `parseServerUrl`. */
export function createNet(server: string) {
  function resolve(path: string): URL {
    const url = new URL(path, server);
    if (url.origin !== server || !url.pathname.startsWith(PREFIX)) {
      throw new Error("Not an address of the server");
    }
    return url;
  }

  return {
    server,

    async request<Schema extends v.GenericSchema>(
      request: NetRequest<Schema>,
    ): Promise<v.InferOutput<Schema>> {
      const { method, path, body, token, reply } = request;
      const url = resolve(path);
      const headers = new Headers({ accept: "application/json" });
      if (body !== undefined) headers.set("content-type", "application/json");
      if (token !== undefined) headers.set("authorization", `Bearer ${token}`);
      let response: Response;
      let text: string;
      try {
        response = await fetch(url, {
          ...{ method, headers, body: body === undefined ? null : JSON.stringify(body) },
          // A redirect would hand the token and the message to another address.
          ...{ redirect: "error", credentials: "omit", cache: "no-store" },
          referrerPolicy: "no-referrer",
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        text = await response.text();
      } catch {
        throw new NetError(0);
      }
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        // For example the page of a proxy in front of the server.
        throw new NetError(response.status);
      }
      if (!response.ok) {
        const parsed = v.safeParse(errorSchema, value);
        throw new NetError(response.status, parsed.success && parsed.output.error.details);
      }
      const parsed = v.safeParse(reply, value);
      if (!parsed.success) throw new NetError(response.status);
      return parsed.output;
    },

    /** Browsers cannot send headers with a socket, so the path has a ticket for one use. */
    socket(path: string): WebSocket {
      const url = resolve(path);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      return new WebSocket(url);
    },
  };
}
export type Net = ReturnType<typeof createNet>;
