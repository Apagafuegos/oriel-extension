import { defineBatch } from "../../corpus/batch.ts";

// The user types everything in by hand: see `typedText` in `test/e2e/flow.spec.ts`. What the
// page shows afterwards tells whether the site has accepted it.
export default defineBatch([
  {
    id: "en-flow-accepted-13",
    lang: "en",
    html: `<main><h1>Sign in</h1><form>
      <label for="u">Username</label><input id="u" name="u">
      <label for="p">Password</label><input id="p" name="p" type="password">
      <button data-next>Sign in</button></form></main>`,
    expect: {
      intent: "sign-in",
      fields: { "#u": "username", "#p": "currentPassword" },
      steps: ["username", "currentPassword"],
    },
    flow: {
      stages: [{ how: "page", html: "<h1>Your account</h1>", fields: {} }],
      saves: { username: "typed-username", password: "typed-currentPassword" },
    },
  },
  {
    id: "fr-flow-refused-14",
    lang: "fr",
    html: `<main><h1>Connexion</h1><form>
      <label for="u">Nom d'utilisateur</label><input id="u" name="u">
      <label for="p">Mot de passe</label><input id="p" name="p" type="password">
      <button data-next>Se connecter</button></form></main>`,
    expect: {
      intent: "sign-in",
      fields: { "#u": "username", "#p": "currentPassword" },
      steps: ["username", "currentPassword", "username", "currentPassword"],
    },
    flow: {
      stages: [
        {
          how: "page",
          html: `<main><h1>Connexion</h1><p role="alert">Mot de passe incorrect.</p><form>
            <label for="u">Nom d'utilisateur</label><input id="u" name="u">
            <label for="p">Mot de passe</label><input id="p" name="p" type="password">
            <button data-next>Se connecter</button></form></main>`,
          fields: { "#u": "username", "#p": "currentPassword" },
        },
      ],
      saves: null,
    },
  },
  {
    id: "zh-flow-sign-up-15",
    lang: "zh",
    html: `<main><h1>注册账号</h1><form>
      <label for="u">用户名</label><input id="u" name="u">
      <label for="p">设置密码</label><input id="p" name="p" type="password">
      <label for="r">确认密码</label><input id="r" name="r" type="password">
      <button data-next>注册</button></form></main>`,
    expect: {
      intent: "sign-up",
      fields: { "#u": "username", "#p": "newPassword", "#r": "confirmPassword" },
      steps: ["username", "newPassword", "confirmPassword"],
    },
    flow: {
      stages: [{ how: "route", html: "<h1>注册成功</h1>", fields: {} }],
      saves: { username: "typed-username", password: "typed-newPassword" },
    },
  },
  {
    id: "en-flow-two-steps-16",
    lang: "en",
    html: `<main><h1>Sign in</h1><form>
      <label for="u">Email address</label><input id="u" name="u" type="email">
      <button data-next>Next</button></form></main>`,
    expect: {
      intent: "sign-in",
      fields: { "#u": "email" },
      steps: ["email", "currentPassword", "totp"],
    },
    flow: {
      stages: [
        {
          how: "page",
          html: `<main><h1>Welcome back</h1><form>
            <label for="p">Password</label><input id="p" name="p" type="password">
            <button data-next>Sign in</button></form></main>`,
          fields: { "#p": "currentPassword" },
        },
        // A code is never part of what is saved.
        {
          how: "replace",
          html: `<main><h1>Check your phone</h1><form>
            <label for="c">Verification code</label><input id="c" name="c" inputmode="numeric">
            <button data-next>Verify</button></form></main>`,
          fields: { "#c": "totp" },
        },
        { how: "page", html: "<h1>Your account</h1>", fields: {} },
      ],
      saves: { username: "typed@pk.test", password: "typed-currentPassword" },
    },
  },
  {
    id: "de-flow-newsletter-17",
    lang: "de",
    // Looks like half of a sign-in, but nobody signs in here.
    html: `<main><h1>Newsletter abonnieren</h1><form>
      <label for="n">E-Mail-Adresse für den Newsletter</label><input id="n" name="newsletter" type="email">
      <button data-next>Abonnieren</button></form></main>`,
    expect: { intent: null, fields: { "#n": "mustNotFill" }, steps: [] },
    flow: { stages: [{ how: "page", html: "<h1>Danke!</h1>", fields: {} }], saves: null },
  },
  {
    id: "es-flow-change-password-18",
    lang: "es",
    html: `<main><h1>Cambiar contraseña</h1><form>
      <label for="o">Contraseña actual</label><input id="o" name="o" type="password">
      <label for="p">Nueva contraseña</label><input id="p" name="p" type="password">
      <label for="r">Repite la nueva contraseña</label><input id="r" name="r" type="password">
      <button data-next>Guardar cambios</button></form></main>`,
    expect: {
      intent: "change-password",
      fields: { "#o": "currentPassword", "#p": "newPassword", "#r": "confirmPassword" },
      steps: ["currentPassword", "newPassword", "confirmPassword"],
    },
    flow: {
      stages: [{ how: "replace", html: "<h1>Contraseña cambiada</h1>", fields: {} }],
      saves: { username: "", password: "typed-newPassword" },
    },
  },
]);
