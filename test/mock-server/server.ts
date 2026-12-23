import { randomUUID } from "node:crypto";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

// Behaves like `oriel-server` as far as the extension can tell, except that it does not do any
// cryptography: `support/opaque.ts` in the unit tests plays the other half of the sign-in.

export interface MockUser {
  readonly email: string;
  password: string;
  readonly accountWrap: string;
  readonly kdfParams: string;
  /** Codes that are still valid. Without this, no second factor is needed. */
  codes?: string[];
}
export interface MockRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}
interface Answer {
  readonly status?: number;
  readonly body?: unknown;
  readonly headers?: Record<string, string>;
}
type Route = (
  // biome-ignore lint/suspicious/noExplicitAny: The tests send what the product sends.
  body: any,
  request: MockRequest,
) => Answer;

const encode = (value: string) => Buffer.from(value).toString("base64");
const decode = (value: string) => Buffer.from(value, "base64").toString();
const failure = (status: number, code: string, details?: object): Answer => ({
  status,
  body: { error: { code, message: code, ...(details && { details }) } },
});

export async function startMockServer(user: MockUser) {
  const userId = randomUUID();
  const logins = new Map<string, { nonce: string; deviceId: string; isKnown: boolean }>();
  const challenges = new Map<string, string>();
  /** Refresh tokens, and whether they were used. */
  const refreshTokens = new Map<string, boolean>();
  const state = {
    access: "",
    lifetime: 900,
    isRevoked: false,
    /** Another device has signed this one out. */
    isSignedOut: false,
    /** Answers requests to a path in its own way. Without `usual()`, the request has no effect. */
    overrides: new Map<string, (usual: () => Answer) => Answer | "disconnect">(),
  };
  const requests: MockRequest[] = [];

  function issue() {
    const refresh = randomUUID();
    refreshTokens.set(refresh, false);
    state.access = randomUUID();
    return {
      ...{ access_token: state.access, refresh_token: refresh },
      expires_in_secs: state.lifetime,
    };
  }
  const signedIn = (deviceId: string) => ({
    ...{ user_id: userId, device_id: deviceId, account_wrap: user.accountWrap },
    ...issue(),
  });
  const refused = (status: number, reason: string) => failure(status, "refused", { reason });
  const unauthorized = () => failure(401, "unauthorized");

  const routes: Record<string, Route> = {
    "POST /api/v1/auth/kdf-params": () => ({ body: { kdf_params: user.kdfParams } }),
    "POST /api/v1/auth/login/start": ({ email, device_id, message }) => {
      if (decode(message) !== email) return failure(400, "bad_request");
      const [id, nonce] = [randomUUID(), randomUUID()];
      logins.set(id, { nonce, deviceId: device_id, isKnown: email === user.email });
      return { body: { login_id: id, message: encode(nonce) } };
    },
    "POST /api/v1/auth/login/finish": ({ login_id, message }) => {
      const login = logins.get(login_id);
      logins.delete(login_id);
      if (!login?.isKnown || decode(message) !== `${login.nonce}:${user.password}`) {
        return unauthorized();
      }
      const confirmed_message = encode("confirmed");
      if (user.codes !== undefined) {
        const token = randomUUID();
        challenges.set(token, login.deviceId);
        const mfa_methods = { totp: true, webauthn: false, recovery_codes_remaining: 8 };
        const status = "mfa_required";
        return { body: { status, confirmed_message, mfa_challenge_token: token, mfa_methods } };
      }
      const status = "authenticated";
      return { body: { status, confirmed_message, ...signedIn(login.deviceId) } };
    },
    "POST /api/v1/auth/mfa/verify": ({ mfa_challenge_token, totp_code, recovery_code }) => {
      const deviceId = challenges.get(mfa_challenge_token);
      const code = totp_code ?? recovery_code;
      if (deviceId === undefined || !user.codes?.includes(code)) return unauthorized();
      user.codes = user.codes.filter((it) => it !== code);
      return { body: signedIn(deviceId) };
    },
    "POST /api/v1/auth/token/refresh": ({ refresh_token }) => {
      const wasUsed = refreshTokens.get(refresh_token);
      if (wasUsed === true) state.isRevoked = true;
      if (state.isSignedOut) return refused(401, "device_revoked");
      if (wasUsed !== false || state.isRevoked) return unauthorized();
      refreshTokens.set(refresh_token, true);
      return { body: { ...issue(), generation: 2 } };
    },
    "POST /api/v1/auth/register/start": ({ email }) =>
      email === user.email
        ? refused(409, "account_already_exists")
        : { body: { message: encode("registering") } },
  };
  let reauth = "";
  const PROOF = "proof";
  /** For requests that change the account. */
  const withProof =
    (use: Route): Route =>
    (body, request) =>
      body.proof === PROOF ? use(body, request) : refused(403, "proof_expired");
  /** Routes that need an access token. */
  const vault: Record<string, Route> = {
    "GET /api/v1/sync": () => ({
      body: { items: [], folders: [], latest_revision: 0, has_more: false },
    }),
    "GET /api/v1/account": () => ({
      body: {
        ...{ email: user.email, kdf_params: user.kdfParams },
        two_step: user.codes === undefined ? null : { recovery_codes_remaining: 8 },
      },
    }),
    "POST /api/v1/account/reauth/start": () => {
      reauth = randomUUID();
      return { body: { login_id: randomUUID(), message: encode(reauth) } };
    },
    "POST /api/v1/account/reauth/finish": ({ message }) =>
      decode(message) === `${reauth}:${user.password}`
        ? { body: { confirmed_message: encode("confirmed"), proof: PROOF, expires_in_secs: 300 } }
        : refused(403, "wrong_password"),
    "POST /api/v1/account/password/start": () => ({ body: { message: encode("changing") } }),
    "POST /api/v1/account/password/finish": withProof(({ message }) => {
      user.password = decode(message);
      return { body: issue() };
    }),
  };

  function answer(request: MockRequest): Answer {
    const name = `${request.method} ${request.path.split("?")[0]}`;
    const body = request.body === "" ? undefined : JSON.parse(request.body);
    const open = routes[name];
    if (open) return open(body, request);
    const route = vault[name];
    if (!route) return failure(404, "not_found");
    const isAllowed = request.headers.authorization === `Bearer ${state.access}`;
    return isAllowed && !state.isRevoked && !state.isSignedOut
      ? route(body, request)
      : unauthorized();
  }

  const http = createServer(async (incoming, response) => {
    let body = "";
    for await (const chunk of incoming) body += chunk;
    const { method = "", url: path = "", headers } = incoming;
    const request = { method, path, headers, body };
    requests.push(request);
    const override = state.overrides.get(path.split("?")[0] ?? "");
    const actual = override ? override(() => answer(request)) : answer(request);
    if (actual === "disconnect") return void incoming.socket.destroy();
    response.writeHead(actual.status ?? 200, {
      "content-type": "application/json",
      ...actual.headers,
    });
    response.end(typeof actual.body === "string" ? actual.body : JSON.stringify(actual.body));
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));

  return {
    url: `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
    ...{ userId, state, requests, vault },
    count: (path: string) => requests.filter((it) => it.path === `/api/v1/${path}`).length,
    stop: () =>
      new Promise<void>((resolve) => {
        http.closeAllConnections();
        http.close(() => resolve());
      }),
  };
}
export type MockServer = Awaited<ReturnType<typeof startMockServer>>;
