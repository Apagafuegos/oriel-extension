import { defineBatch } from "../../corpus/batch.ts";

// What the browser, the frame and other kinds of credentials do to a passkey call.

export default defineBatch([
  {
    ...{ id: "ja-passkey-abort-07", lang: "ja" },
    html: `<h1>ログイン</h1><form>
      <label for="user">ユーザー名</label>
      <input id="user" name="user" autocomplete="username webauthn" type="text"></form>`,
    expect: { intent: "sign-in", fields: { "#user": "username" } },
    passkeys: {
      ceremonies: [
        {
          call: 'signIn({}, { signal: (window.stop = new AbortController()).signal, mediation: "conditional" })',
          meanwhile: "stop.abort()",
          ends: "AbortError",
        },
      ],
    },
  },
  {
    ...{ id: "en-passkey-frame-allow-08", lang: "en" },
    html: `<h1>Welcome back</h1><form>
      <label for="email">Email or user name</label>
      <input id="email" name="email" type="text"></form>`,
    expect: { intent: "sign-in", fields: { "#email": "username" } },
    passkeys: {
      framedBy: {
        host: "portal.pk.test",
        allow: "publickey-credentials-create; publickey-credentials-get",
      },
      ceremonies: [
        { call: "register()", presses: ["Save"], ends: "vault" },
        { call: "signIn()", presses: ["shop.pk.test (jane)"], ends: "vault" },
      ],
    },
  },
  {
    ...{ id: "en-passkey-frame-deny-09", lang: "en" },
    html: `<h1>Sign in</h1><form>
      <label for="account">Account</label>
      <input id="account" name="account" type="text"></form>`,
    expect: { intent: "sign-in", fields: { "#account": "username" } },
    passkeys: {
      framedBy: { host: "portal.pk.test", allow: "" },
      ceremonies: [{ call: "signIn()", ends: "NotAllowedError" }],
    },
  },
  {
    ...{ id: "nl-passkey-related-origin-10", lang: "nl" },
    html: `<h1>Inloggen</h1><form>
      <span id="lbl">Gebruikersnaam</span>
      <input id="naam" name="naam" aria-labelledby="lbl" type="text"></form>`,
    expect: { intent: "sign-in", fields: { "#naam": "username" } },
    passkeys: {
      host: "shop.pk.test",
      ceremonies: [
        {
          call: 'register({ rp: { id: "other.pk.test", name: "Other" } })',
          ends: "SecurityError",
        },
      ],
    },
  },
  {
    ...{ id: "it-passkey-public-suffix-11", lang: "it" },
    html: `<h1>Accedi</h1><form>
      <label for="nome">Nome utente</label>
      <input id="nome" name="nome" type="text"></form>`,
    expect: { intent: "sign-in", fields: { "#nome": "username" } },
    passkeys: {
      ceremonies: [
        { call: 'register({ rp: { id: "test", name: "Test" } })', ends: "SecurityError" },
      ],
    },
  },
  {
    ...{ id: "pt-passkey-other-credentials-12", lang: "pt" },
    html: `<h1>Entrar</h1><form>
      <label for="utilizador">Utilizador</label>
      <input id="utilizador" name="utilizador" type="text">
      <label for="palavra">Palavra-passe</label>
      <input id="palavra" name="palavra" type="password"></form>`,
    expect: {
      intent: "sign-in",
      fields: { "#utilizador": "username", "#palavra": "currentPassword" },
    },
    passkeys: {
      ceremonies: [
        { call: 'navigator.credentials.get({ password: true, mediation: "silent" })', ends: null },
        { call: "navigator.credentials.get()", ends: "NotSupportedError" },
      ],
    },
  },
]);
