import { defineBatch } from "../../corpus/batch.ts";

// Sign-ins that ask for one thing after the other. One choice has to fill every step.
export default defineBatch([
  {
    id: "en-flow-pages-01",
    lang: "en",
    html: `<main><h1>Sign in</h1><form>
      <label for="user">Username</label><input id="user" name="user">
      <button data-next>Continue</button></form></main>`,
    expect: {
      intent: "sign-in",
      fields: { "#user": "username" },
      steps: ["username", "currentPassword", "totp"],
    },
    flow: {
      stages: [
        {
          how: "page",
          html: `<main><h1>Enter your password</h1><form>
            <label for="pw">Password</label><input id="pw" name="pw" type="password">
            <button data-next>Sign in</button></form></main>`,
          fields: { "#pw": "currentPassword" },
        },
        {
          how: "page",
          html: `<main><h1>Two-step verification</h1><form>
            <label for="otp">Verification code from your app</label>
            <input id="otp" name="otp" inputmode="numeric" maxlength="6">
            <button data-next>Verify</button></form></main>`,
          fields: { "#otp": "totp" },
        },
      ],
    },
  },
  {
    id: "nl-flow-redirect-02",
    lang: "nl",
    html: `<main><h1>Inloggen</h1><form>
      <label for="mail">E-mailadres</label><input id="mail" name="mail" inputmode="email">
      <button data-next>Volgende</button></form></main>`,
    expect: {
      intent: "sign-in",
      fields: { "#mail": "email" },
      steps: ["email", "currentPassword"],
    },
    flow: {
      stages: [
        {
          how: "redirect",
          html: `<main><h1>Inloggen</h1><p>Voer je wachtwoord in om verder te gaan.</p><form>
            <label for="ww">Wachtwoord</label><input id="ww" name="ww" type="password">
            <button data-next>Inloggen</button></form></main>`,
          fields: { "#ww": "currentPassword" },
        },
      ],
    },
  },
  {
    id: "ko-flow-router-03",
    lang: "ko",
    html: `<div id="app"><h1>로그인</h1><form>
      <label for="uid">아이디</label><input id="uid" name="uid">
      <button data-next>다음</button></form></div>`,
    expect: {
      intent: "sign-in",
      fields: { "#uid": "username" },
      steps: ["username", "currentPassword"],
    },
    flow: {
      stages: [
        {
          how: "route",
          html: `<div id="app"><h1>비밀번호 입력</h1><form>
            <label for="upw">비밀번호</label><input id="upw" name="upw" type="password">
            <button data-next>로그인</button></form></div>`,
          fields: { "#upw": "currentPassword" },
        },
      ],
    },
  },
  {
    id: "it-flow-insert-04",
    lang: "it",
    html: `<section><h2>Accedi</h2><form>
      <label for="nome">Nome utente</label><input id="nome" name="nome">
      <div data-slot></div>
      <button data-next>Avanti</button></form></section>`,
    expect: {
      intent: "sign-in",
      fields: { "#nome": "username" },
      steps: ["username", "currentPassword"],
    },
    flow: {
      stages: [
        {
          how: "insert",
          html: `<label for="chiave">Password</label>
            <input id="chiave" name="chiave" type="password">`,
          fields: { "#chiave": "currentPassword" },
        },
      ],
    },
  },
  {
    id: "de-flow-split-code-05",
    lang: "de",
    html: `<main><h1>Anmelden</h1><form>
      <p><label for="name">Benutzername</label><input id="name" name="name"></p>
      <p><label for="kennwort">Passwort</label><input id="kennwort" name="kennwort" type="password"></p>
      <button data-next>Anmelden</button></form></main>`,
    expect: {
      intent: "sign-in",
      fields: { "#name": "username", "#kennwort": "currentPassword" },
      steps: ["username", "currentPassword", "totp"],
    },
    flow: {
      stages: [
        {
          how: "replace",
          html: `<main><h1>Bestätigungscode eingeben</h1><p>Der Code steht in deiner App.</p><form>
            <input id="c1" maxlength="1" inputmode="numeric" aria-label="Ziffer 1">
            <input id="c2" maxlength="1" inputmode="numeric" aria-label="Ziffer 2">
            <input id="c3" maxlength="1" inputmode="numeric" aria-label="Ziffer 3">
            <input id="c4" maxlength="1" inputmode="numeric" aria-label="Ziffer 4">
            <input id="c5" maxlength="1" inputmode="numeric" aria-label="Ziffer 5">
            <input id="c6" maxlength="1" inputmode="numeric" aria-label="Ziffer 6">
            <button data-next>Bestätigen</button></form></main>`,
          fields: {
            ...{ "#c1": "totp", "#c2": "totp", "#c3": "totp" },
            ...{ "#c4": "totp", "#c5": "totp", "#c6": "totp" },
          },
        },
      ],
    },
  },
  {
    id: "pl-flow-decoy-06",
    lang: "pl",
    // The second step still has the search field of the site and a trap for robots.
    html: `<header><input id="szukaj" type="search" placeholder="Szukaj w serwisie"></header>
      <main><h1>Zaloguj się</h1><form>
      <label for="login">Login</label><input id="login" name="login">
      <button data-next>Dalej</button></form></main>`,
    expect: {
      intent: "sign-in",
      fields: { "#szukaj": "mustNotFill", "#login": "username" },
      steps: ["username", "currentPassword"],
    },
    flow: {
      stages: [
        {
          how: "page",
          html: `<header><input id="szukaj" type="search" placeholder="Szukaj w serwisie"></header>
            <main><h1>Podaj hasło</h1><form>
            <div style="position:absolute;left:-9999px"><input id="trap" type="password" tabindex="-1"></div>
            <label for="haslo">Hasło</label><input id="haslo" name="haslo" type="password">
            <button data-next>Zaloguj się</button></form></main>`,
          fields: {
            ...{ "#szukaj": "mustNotFill", "#trap": "mustNotFill", "#haslo": "currentPassword" },
          },
        },
      ],
    },
  },
]);
