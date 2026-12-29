import { defineBatch } from "../../corpus/batch.ts";

// What sites usually do with passkeys.

export default defineBatch([
  {
    ...{ id: "en-passkey-create-get-01", lang: "en" },
    html: `<h1>Your account</h1><form>
      <label for="email">Email</label><input id="email" type="email">
      <button>Continue with a passkey</button></form>`,
    expect: { intent: "sign-in", fields: { "#email": "email" } },
    passkeys: {
      ceremonies: [
        { call: "register()", presses: ["Save"], ends: "vault" },
        { call: "signIn()", presses: ["shop.pk.test (jane)"], ends: "vault" },
      ],
    },
  },
  {
    ...{ id: "en-passkey-conditional-02", lang: "en" },
    html: `<h1>Sign in to your account</h1><form method="post">
      <label for="login">User name</label>
      <input id="login" name="login" autocomplete="username webauthn">
      <label for="password">Password</label>
      <input id="password" name="password" type="password" autocomplete="current-password">
      <button type="submit">Sign in</button></form>`,
    expect: { intent: "sign-in", fields: { "#login": "username", "#password": "currentPassword" } },
    passkeys: {
      ceremonies: [
        { call: "register()", presses: ["Save"], ends: "vault" },
        { call: 'signIn({}, { mediation: "conditional" })', takesFrom: "#login", ends: "vault" },
      ],
    },
  },
  {
    ...{ id: "de-passkey-another-device-03", lang: "de" },
    html: `<h1>Konto anlegen</h1><form>
      <label>Benutzername <input id="benutzer" name="benutzer" type="text"></label>
      <button type="submit">Weiter</button></form>`,
    expect: { intent: "sign-up", fields: { "#benutzer": "username" } },
    passkeys: {
      ceremonies: [
        { call: "register()", presses: ["Use another device or security key"], ends: "browser" },
      ],
    },
  },
  {
    ...{ id: "es-passkey-exclude-04", lang: "es" },
    html: `<h1>Accede a tu cuenta</h1>
    <table><tr><td><label for="usuario">Usuario</label></td>
    <td><input id="usuario" name="usuario" type="text"></td></tr></table>`,
    expect: { intent: "sign-in", fields: { "#usuario": "username" } },
    passkeys: {
      ceremonies: [
        { call: "register()", presses: ["Save"], ends: "vault" },
        {
          call: "register({ excludeCredentials: registered.map(credential) })",
          presses: ["Continue"],
          ends: "InvalidStateError",
        },
      ],
    },
  },
  {
    ...{ id: "fr-passkey-cancel-05", lang: "fr" },
    html: `<h1>Connexion</h1><form>
      <input id="identifiant" name="identifiant" aria-label="Identifiant" type="text"></form>`,
    expect: { intent: "sign-in", fields: { "#identifiant": "username" } },
    passkeys: {
      ceremonies: [{ call: "register()", presses: ["Cancel"], ends: "NotAllowedError" }],
    },
  },
  {
    ...{ id: "pl-passkey-allow-list-06", lang: "pl" },
    html: `<h1>Zaloguj się</h1><form>
      <label>Nazwa użytkownika <input name="f_01" type="text"></label></form>`,
    expect: { intent: "sign-in", fields: { '[name="f_01"]': "username" } },
    passkeys: {
      ceremonies: [
        {
          // What Google adds for its old security keys.
          call: `register({ extensions: {
            appidExclude: "https://www.gstatic.com/securitykey/origins.json",
            googleLegacyAppidSupport: false } })`,
          presses: ["Save"],
          ends: "vault",
        },
        {
          call: `signIn({ allowCredentials: registered.map(credential), extensions: {
            appid: "https://www.gstatic.com/securitykey/origins.json" } })`,
          presses: ["shop.pk.test (jane)"],
          ends: "vault",
        },
      ],
    },
  },
]);
