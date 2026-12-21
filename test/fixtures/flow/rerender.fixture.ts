import { defineBatch } from "../../corpus/batch.ts";

// Pages that change while the user is already in the form. The fields that the extension saw first
// may be gone when it fills.
const FORM = (user: string, password: string, button: string) => `<form>
  <label for="u">${user}</label><input id="u" name="u">
  <label for="p">${password}</label><input id="p" name="p" type="password">
  <button data-next>${button}</button></form>`;
const BOTH = { "#u": "username", "#p": "currentPassword" } as const;

export default defineBatch([
  {
    id: "en-flow-rerender-07",
    lang: "en",
    html: `<main><h1>Log in</h1>${FORM("Username", "Password", "Log in")}</main>`,
    expect: {
      intent: "sign-in",
      fields: BOTH,
      steps: ["username", "currentPassword", "username", "currentPassword"],
    },
    flow: {
      stages: [
        {
          ...{ how: "replace", on: "focus" },
          html: `<main><h1>Log in</h1>${FORM("Username", "Password", "Log in")}</main>`,
          fields: BOTH,
        },
      ],
    },
  },
  {
    id: "pt-flow-late-password-08",
    lang: "pt",
    html: `<main><h1>Entrar</h1><form>
      <label for="u">Nome de usuário</label><input id="u" name="u">
      <div data-slot></div><button data-next>Entrar</button></form></main>`,
    expect: {
      intent: "sign-in",
      fields: { "#u": "username" },
      steps: ["username", "currentPassword"],
    },
    flow: {
      stages: [
        {
          ...{ how: "insert", on: "focus" },
          html: `<label for="p">Senha</label><input id="p" name="p" type="password">`,
          fields: { "#p": "currentPassword" },
        },
      ],
    },
  },
  {
    id: "ru-flow-late-trap-09",
    lang: "ru",
    // What appears late is checked as strictly as everything else.
    html: `<main><h1>Вход</h1><form>
      <label for="u">Логин</label><input id="u" name="u">
      <label for="p">Пароль</label><input id="p" name="p" type="password">
      <div data-slot></div><button data-next>Войти</button></form></main>`,
    expect: { intent: "sign-in", fields: BOTH, steps: ["username", "currentPassword"] },
    flow: {
      stages: [
        {
          ...{ how: "insert", on: "focus" },
          html: `<input id="t" name="t" type="password" style="opacity:0">`,
          fields: { "#t": "mustNotFill" },
        },
      ],
    },
  },
  {
    id: "tr-flow-route-focus-10",
    lang: "tr",
    // The router leaves a sign-up form for the sign-in form while the user is in a field.
    html: `<main><h1>Hesap oluştur</h1><form>
      <label for="m">E-posta adresi</label><input id="m" name="m" type="email">
      <label for="n">Yeni şifre</label><input id="n" name="n" type="password">
      <label for="r">Yeni şifre (tekrar)</label><input id="r" name="r" type="password">
      <button data-next>Kaydol</button></form></main>`,
    expect: {
      intent: "sign-up",
      fields: { "#m": "email", "#n": "newPassword", "#r": "confirmPassword" },
      steps: ["email", "newPassword", "confirmPassword", "username", "currentPassword"],
    },
    flow: {
      stages: [
        {
          ...{ how: "route", on: "focus" },
          html: `<main><h1>Giriş yap</h1>${FORM("Kullanıcı adı", "Şifre", "Giriş yap")}</main>`,
          fields: BOTH,
        },
      ],
    },
  },
  {
    id: "es-flow-rerender-steps-11",
    lang: "es",
    // The first step is drawn anew before the choice, and the second one takes its place.
    html: `<main><h1>Iniciar sesión</h1><form>
      <label for="u">Nombre de usuario</label><input id="u" name="u">
      <button data-next>Siguiente</button></form></main>`,
    expect: {
      intent: "sign-in",
      fields: { "#u": "username" },
      steps: ["username", "username", "currentPassword"],
    },
    flow: {
      stages: [
        {
          ...{ how: "replace", on: "focus" },
          html: `<main><h1>Iniciar sesión</h1><form>
            <label for="u">Nombre de usuario</label><input id="u" name="u">
            <button data-next>Siguiente</button></form></main>`,
          fields: { "#u": "username" },
        },
        {
          how: "replace",
          html: `<main><h1>Introduce tu contraseña</h1><form>
            <label for="p">Contraseña</label><input id="p" name="p" type="password">
            <button data-next>Entrar</button></form></main>`,
          fields: { "#p": "currentPassword" },
        },
      ],
    },
  },
  {
    id: "ja-flow-rerender-noform-12",
    lang: "ja",
    html: `<main><h1>ログイン</h1><div>
      <label for="u">ユーザー名</label><input id="u" name="u">
      <label for="p">パスワード</label><input id="p" name="p" type="password">
      <button type="button" data-next>ログイン</button></div></main>`,
    expect: {
      intent: "sign-in",
      fields: BOTH,
      steps: ["username", "currentPassword", "username", "currentPassword"],
    },
    flow: {
      stages: [
        {
          ...{ how: "replace", on: "focus" },
          html: `<main><h1>ログイン</h1><p>読み込みが完了しました。</p><div>
            <label for="u">ユーザー名</label><input id="u" name="u">
            <label for="p">パスワード</label><input id="p" name="p" type="password">
            <button type="button" data-next>ログイン</button></div></main>`,
          fields: BOTH,
        },
      ],
    },
  },
]);
