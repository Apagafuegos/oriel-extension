import type { Page } from "@playwright/test";
import type { WebAuthnOutcome } from "@/src/protocol/messages.ts";
import { addAuthenticator, CREATED, outcomeWith, SIGNED } from "./support/passkeys.ts";
import { type Background, expect, type Scope, test, until } from "./support/test.ts";

/** What a site does, as functions of the page. */
const SITE = `<h1>Passkeys</h1><script>
  const text = (it) => new TextEncoder().encode(it);
  const creation = (more) => ({
    challenge: text("challenge"), rp: { name: "Shop" },
    user: { id: text("user"), name: "jane", displayName: "Jane" },
    pubKeyCredParams: [{ type: "public-key", alg: -7 }],
    authenticatorSelection: { residentKey: "required" }, ...more,
  });
  const create = (more, rest) =>
    navigator.credentials.create({ publicKey: creation(more), ...rest });
  const get = (more, rest) =>
    navigator.credentials.get({ publicKey: { challenge: text("challenge"), ...more }, ...rest });
  const outcomeOf = (call) => call.then(
    (it) => it === null ? null : it.id,
    (it) => it instanceof DOMException ? it.name : String(it),
  );
  const seen = [];
  addEventListener("message", (it) => seen.push(it.data));
</script>`;

type Passkeys = Scope["harness"]["passkeys"];
const passkeysOf = ({ worker }: Background) =>
  worker.evaluate(() => (globalThis as Scope).harness.passkeys);
const set = ({ worker }: Background, values: Partial<Passkeys>) =>
  worker.evaluate((it) => {
    Object.assign((globalThis as Scope).harness.passkeys, it);
  }, values);
const answer = ({ worker }: Background, outcome: WebAuthnOutcome) =>
  worker.evaluate((it) => (globalThis as Scope).harness.answerPasskey(it), outcome);
/** Waits until the background got `count` requests. */
const requests = async (background: Background, count = 1) =>
  (
    await until(
      () => passkeysOf(background),
      (it) => it.requests.length === count,
    )
  ).requests;
/** Starts a call whose end the test looks at later. */
const start = (page: Page, call: string) =>
  page.evaluate(`void (window.call = outcomeOf(${call}))`);
const ended = (page: Page) => page.evaluate<string | null>("window.call");

test.describe("webauthn-shim", () => {
  test.beforeEach(async ({ pages, url, page }) => {
    pages.set("shop.pk.test/", SITE);
    await page.goto(url("shop.pk.test", "/"));
  });

  test("gives the page a new passkey that looks like one from the browser", async ({
    page,
    background,
  }) => {
    await set(background, { immediate: outcomeWith(CREATED) });
    const result = await page.evaluate(`(async () => {
      const read = (it) => new TextDecoder().decode(it);
      const it = await create({ extensions: { credProps: true } });
      const { response } = it;
      return {
        classes: [it instanceof PublicKeyCredential, it instanceof Credential,
          response instanceof AuthenticatorAttestationResponse,
          it.rawId instanceof ArrayBuffer, String(it), Object.keys(it).length],
        id: it.id, rawId: read(it.rawId), type: it.type, attachment: it.authenticatorAttachment,
        json: it.toJSON(), text: JSON.parse(JSON.stringify(it)),
        extensions: it.getClientExtensionResults(),
        response: [response.clientDataJSON, response.attestationObject,
          response.getAuthenticatorData(), response.getPublicKey()].map(read),
        algorithm: response.getPublicKeyAlgorithm(), transports: response.getTransports(),
      };
    })()`);
    expect(result).toEqual({
      classes: [true, true, true, true, "[object PublicKeyCredential]", 0],
      ...{ id: CREATED.id, rawId: "vault-id", type: "public-key", attachment: "platform" },
      ...{ json: CREATED, text: CREATED, extensions: { credProps: { rk: true } } },
      response: ["client data", "attestation", "auth data??>>", "public key"],
      ...{ algorithm: -7, transports: ["internal", "hybrid"] },
    });
    const [request] = await requests(background);
    expect(request).toEqual({
      ...{ type: "webauthn/create", origin: new URL(page.url()).origin },
      payload: {
        ...{ requestId: "w1", hasGesture: true, mediation: "optional" },
        options: {
          challenge: Buffer.from("challenge").toString("base64url"),
          rp: { name: "Shop" },
          user: {
            id: Buffer.from("user").toString("base64url"),
            name: "jane",
            displayName: "Jane",
          },
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
          authenticatorSelection: { residentKey: "required" },
          extensions: { credProps: true },
        },
      },
    });
  });

  test("gives the page a sign-in that looks like one from the browser", async ({
    page,
    background,
  }) => {
    await set(background, { immediate: outcomeWith(SIGNED) });
    const result = await page.evaluate(`(async () => {
      const read = (it) => new TextDecoder().decode(it);
      const { buffer } = text("--an-id--");
      const id = new DataView(buffer, 2, 5);
      const it = await get({ allowCredentials: [{ type: "public-key", id }], status: "ok" });
      const { response } = it;
      return {
        classes: [it instanceof PublicKeyCredential,
          response instanceof AuthenticatorAssertionResponse],
        json: it.toJSON(),
        response: [response.clientDataJSON, response.authenticatorData, response.signature,
          response.userHandle].map(read),
      };
    })()`);
    expect(result).toEqual({
      ...{ classes: [true, true], json: SIGNED },
      response: ["client data", "auth data??>>", "signature", "user"],
    });
    const [request] = await requests(background);
    const id = Buffer.from("an-id").toString("base64url");
    // The browser ignores unknown members too.
    expect(request?.payload.options).toEqual({
      challenge: Buffer.from("challenge").toString("base64url"),
      allowCredentials: [{ type: "public-key", id }],
    });
  });

  test("hands over to the browser with the options as they were", async ({ page, background }) => {
    const authenticator = await addAuthenticator(page);
    const id = await page.evaluate<string>("outcomeOf(create())");
    expect(await authenticator.credentials()).toEqual([id]);
    expect(await page.evaluate("outcomeOf(get())")).toBe(id);
    expect(await requests(background, 2)).toHaveLength(2);
    // Wrong options never get to the background, and the browser reports what is wrong.
    for (const call of [
      ...['get({ challenge: "text" })', "get({}, { signal: {} })", "create({ user: null })"],
      ...["navigator.credentials.get.call({})", "get({ allowCredentials: 1 })"],
    ]) {
      expect(await page.evaluate(`outcomeOf(${call})`), call).toMatch(/^TypeError/);
    }
    expect(await requests(background, 2)).toHaveLength(2);
    // The background refuses these, because it cannot check or answer them.
    for (const more of [
      "extensions: { prf: {} }",
      'extensions: { largeBlob: { support: "preferred" } }',
    ]) {
      expect(await page.evaluate(`outcomeOf(create({ ${more} }))`), more).toMatch(/^[\w-]{20,}$/);
    }
    expect(await requests(background, 2)).toHaveLength(2);
  });

  test("leaves other kinds of credentials alone", async ({ page, background }) => {
    const result = await page.evaluate(`(async () => [
      await outcomeOf(navigator.credentials.get({ password: true, mediation: "silent" })),
      await outcomeOf(navigator.credentials.get()),
      await outcomeOf(navigator.credentials.create({
        password: { id: "jane", password: "secret", origin: location.origin },
      })),
      await outcomeOf(navigator.credentials.create()),
    ])()`);
    expect(result).toEqual([...[null, "NotSupportedError", "jane", "NotSupportedError"]]);
    const { requests: none } = await passkeysOf(background);
    expect(none).toEqual([]);
    expect(
      await page.evaluate(`["create", "get"].map((it) => {
        const { value, ...rest } =
          Object.getOwnPropertyDescriptor(CredentialsContainer.prototype, it);
        return [value.name, value.length, "prototype" in value, rest];
      })`),
    ).toEqual(
      ["create", "get"].map((it) => [
        ...[it, 0, false, { writable: true, enumerable: true, configurable: true }],
      ]),
    );
  });

  test("goes on without the extension after 3 seconds, but not while it asks", async ({
    page,
    background,
  }) => {
    const authenticator = await addAuthenticator(page);
    await set(background, { immediate: null });
    const began = Date.now();
    const id = await page.evaluate<string>("outcomeOf(create())");
    expect(Date.now() - began).toBeGreaterThanOrEqual(2_900);
    expect(Date.now() - began).toBeLessThan(6_000);
    expect(await authenticator.credentials()).toEqual([id]);
    expect((await passkeysOf(background)).cancelled).toEqual(["w1"]);

    await set(background, { prompts: true });
    await start(page, "get()");
    await requests(background, 2);
    await page.waitForTimeout(3_500);
    await answer(background, outcomeWith(SIGNED));
    expect(await ended(page)).toBe(SIGNED.id);
  });

  test("ends the request when the page aborts it", async ({ page, background }) => {
    await set(background, { immediate: null, prompts: true });
    await page.evaluate("{ window.stop = new AbortController(); }");
    await start(page, "get({}, { signal: stop.signal })");
    await requests(background);
    await page.evaluate("stop.abort()");
    expect(await ended(page)).toBe("AbortError");
    await until(
      () => passkeysOf(background),
      (it) => it.cancelled.length === 1,
    );
    expect(await page.evaluate("outcomeOf(get({}, { signal: stop.signal }))")).toBe("AbortError");
    expect(await requests(background)).toHaveLength(1);
  });

  test("waits next to the browser for a choice in the page", async ({ page, background }) => {
    const authenticator = await addAuthenticator(page);
    const id = await page.evaluate<string>("outcomeOf(create())");
    await authenticator.setPresent(false);
    const conditional = '{ mediation: "conditional" }';

    // The passkey of the vault. The browser's request ends without an error that anybody sees.
    await set(background, { immediate: null });
    await page.evaluate(`{
      window.errors = [];
      addEventListener("unhandledrejection", (it) => errors.push(String(it.reason)));
    }`);
    await start(page, `get({}, ${conditional})`);
    await requests(background, 2);
    // Nobody is in a hurry here.
    await page.waitForTimeout(3_500);
    await answer(background, outcomeWith(SIGNED));
    expect(await ended(page)).toBe(SIGNED.id);

    // The page gives up both.
    await page.evaluate("{ window.stop = new AbortController(); }");
    await start(page, `get({}, { mediation: "conditional", signal: stop.signal })`);
    await requests(background, 3);
    await page.evaluate("stop.abort()");
    expect(await ended(page)).toBe("AbortError");

    // A passkey of the browser, which has one at once, also after the extension has nothing to offer.
    await authenticator.setPresent(true);
    await start(page, `get({}, ${conditional})`);
    expect(await ended(page)).toBe(id);
    await until(
      () => passkeysOf(background),
      (it) => it.cancelled.join() === "w3,w4",
    );
    await set(background, { immediate: { outcome: "native" } });
    await start(page, `get({}, ${conditional})`);
    expect(await ended(page)).toBe(id);
    expect(await page.evaluate("errors")).toEqual([]);
  });

  test("asks for a frame of another site only if the page permits it", async ({
    pages,
    url,
    page,
    background,
  }) => {
    await set(background, { immediate: outcomeWith(SIGNED) });
    pages.set("other.pk.test/", SITE);
    const frame = (more: string, path = "other.pk.test") =>
      `<iframe src="${url(path, "/")}" ${more}></iframe>`;
    pages.set("two.pk.test/", SITE);
    pages.set(
      "shop.pk.test/frames",
      frame("") +
        frame('allow="publickey-credentials-get"', "two.pk.test") +
        frame("", "shop.pk.test"),
    );
    await page.goto(url("shop.pk.test", "/frames"));
    const call = (host: string, code: string) =>
      page
        .frames()
        .find((it) => it !== page.mainFrame() && it.url() === url(host, "/"))
        ?.evaluate(code);
    expect(await call("other.pk.test", "outcomeOf(get())")).toBe("NotAllowedError");
    expect((await passkeysOf(background)).requests).toEqual([]);
    expect(await call("two.pk.test", "outcomeOf(get())")).toBe(SIGNED.id);
    expect(await call("shop.pk.test", "outcomeOf(get())")).toBe(SIGNED.id);
    // Each document has asked once, with the origin that the browser knows.
    const seen = await requests(background, 2);
    expect(seen.map(({ origin }) => new URL(origin).hostname)).toEqual([
      ...["two.pk.test", "shop.pk.test"],
    ]);
  });

  test("a page cannot see the handshake or start a second one", async ({ page, background }) => {
    await set(background, { immediate: outcomeWith(SIGNED) });
    expect(await page.evaluate("outcomeOf(get())")).toBe(SIGNED.id);
    expect(await page.evaluate("seen")).toEqual([]);
    const answers = await page.evaluate(`(async () => {
      const { port1, port2 } = new MessageChannel();
      const answers = [];
      port1.onmessage = (it) => answers.push(it.data);
      postMessage("oriel:webauthn", "*", [port2]);
      port1.postMessage(JSON.stringify({ id: 9, type: "get", options: { challenge: "AAAA" } }));
      await new Promise((resolve) => setTimeout(resolve, 300));
      return answers;
    })()`);
    expect(answers).toEqual([]);
    expect(await requests(background)).toHaveLength(1);
  });

  test("a page that takes the channel gets no other origin and breaks nothing", async ({
    page,
    background,
  }) => {
    await set(background, { immediate: outcomeWith(SIGNED) });
    const answers = await page.evaluate(`(async () => {
      const { port1, port2 } = new MessageChannel();
      const answers = [];
      port1.onmessage = (it) => answers.push(JSON.parse(it.data));
      postMessage("oriel:webauthn", "*", [port2]);
      const options = { challenge: "AAAA" };
      const good = { id: 1, type: "get", mediation: "optional", options };
      for (const it of [
        "{", "null", "[]", 7, { ...good }, JSON.stringify({ ...good, id: "1" }),
        JSON.stringify({ ...good, type: "../../items/reveal" }),
        JSON.stringify({ ...good, id: 2, origin: "https://bank.example" }),
        JSON.stringify({ ...good, id: 3, options: { ...options, origin: "https://bank.example" } }),
        JSON.stringify({ ...good, id: 4, options: { challenge: "A".repeat(200_000) } }),
      ]) port1.postMessage(it);
      await new Promise((resolve) => setTimeout(resolve, 500));
      return answers.map(({ id, type }) => [id, type]);
    })()`);
    expect(answers).toEqual([
      [2, "credential"],
      [3, "native"],
    ]);
    const [request] = await requests(background);
    expect(request?.origin).toBe(new URL(page.url()).origin);
  });

  test("works when the page has replaced what it needs", async ({ page, background }) => {
    const authenticator = await addAuthenticator(page);
    await page.evaluate(`{
      window.AbortController = window.Promise = window.MessageChannel = undefined;
      window.postMessage = window.PublicKeyCredential = undefined;
    }`);
    await page.evaluate("void create().then((it) => { window.done = it.id; })");
    await expect.poll(() => page.evaluate("window.done")).toBeTruthy();
    expect(await page.evaluate("window.done")).toBe((await authenticator.credentials())[0]);
    expect(await requests(background)).toHaveLength(1);
  });

  test("the browser takes over when the extension is gone", async ({ page, background }) => {
    const authenticator = await addAuthenticator(page);
    const id = await page.evaluate<string>("outcomeOf(create())");
    await set(background, { immediate: null, prompts: true });
    await start(page, "get()");
    await requests(background, 2);
    // Like an update: the scripts in open pages lose their connection for good.
    await background.worker.evaluate(() => {
      const { chrome } = globalThis as unknown as { chrome: { runtime: { reload(): void } } };
      setTimeout(() => chrome.runtime.reload());
    });
    expect(await ended(page)).toBe(id);
    const began = Date.now();
    expect(await page.evaluate("outcomeOf(get())")).toBe(id);
    expect(Date.now() - began).toBeLessThan(2_000);
    expect(await authenticator.credentials()).toEqual([id]);
  });
});
