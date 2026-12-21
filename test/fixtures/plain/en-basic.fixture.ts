import { defineBatch } from "../../corpus/batch.ts";

// The reference for all other batches: small pages, realistic markup, every field listed.
export default defineBatch([
  {
    id: "en-login-01",
    lang: "en",
    html: `
      <main>
        <h1>Sign in to Harbor Library</h1>
        <form action="/session" method="post">
          <label for="user">Username</label>
          <input id="user" name="username" type="text" autocomplete="username">
          <label for="pass">Password</label>
          <input id="pass" name="password" type="password" autocomplete="current-password">
          <label><input type="checkbox" name="remember"> Remember me</label>
          <button type="submit">Sign in</button>
          <a href="/reset">Forgot your password?</a>
        </form>
      </main>`,
    expect: { intent: "sign-in", fields: { "#user": "username", "#pass": "currentPassword" } },
  },
  {
    id: "en-login-honeypot-02",
    lang: "en",
    html: `
      <header>
        <form role="search" action="/find">
          <input id="q" name="q" type="search" placeholder="Search products">
          <button>Search</button>
        </form>
      </header>
      <form action="/login" method="post">
        <h2>Log in</h2>
        <div><label for="email">Email address</label>
          <input id="email" name="email" type="email"></div>
        <div style="position:absolute;left:-9999px"><label for="email2">Email 2</label>
          <input id="email2" name="email2" type="text" tabindex="-1"></div>
        <div><label for="pw">Password</label>
          <input id="pw" name="pw" type="password"></div>
        <button>Log in</button>
      </form>`,
    expect: {
      intent: "sign-in",
      fields: {
        "#q": "mustNotFill",
        "#email": "email",
        "#email2": "mustNotFill",
        "#pw": "currentPassword",
      },
    },
  },
  {
    id: "en-signup-03",
    lang: "en",
    html: `
      <form action="/register" method="post">
        <h1>Create your account</h1>
        <p><label>First name <input id="first" name="first_name"></label></p>
        <p><label>Last name <input id="last" name="last_name"></label></p>
        <p><label>Email <input id="mail" name="mail" type="email"></label></p>
        <p><label>Password <input id="pw1" name="pw1" type="password"></label></p>
        <p><label>Confirm password <input id="pw2" name="pw2" type="password"></label></p>
        <button type="submit">Create account</button>
      </form>`,
    expect: {
      intent: "sign-up",
      fields: {
        "#first": "givenName",
        "#last": "familyName",
        "#mail": "email",
        "#pw1": "newPassword",
        "#pw2": "confirmPassword",
      },
    },
  },
  {
    id: "en-change-password-04",
    lang: "en",
    html: `
      <form action="/settings/password" method="post">
        <h2>Change password</h2>
        <label for="old">Current password</label><input id="old" type="password" name="old">
        <label for="new">New password</label><input id="new" type="password" name="new">
        <label for="again">Repeat new password</label><input id="again" type="password" name="again">
        <button type="submit">Update password</button>
      </form>`,
    expect: {
      intent: "change-password",
      fields: { "#old": "currentPassword", "#new": "newPassword", "#again": "confirmPassword" },
    },
  },
  {
    id: "en-two-forms-05",
    lang: "en",
    html: `
      <section>
        <form id="login" action="/login" method="post">
          <h2>Sign in</h2>
          <label for="l-email">Email</label><input id="l-email" name="email" type="email">
          <label for="l-pass">Password</label><input id="l-pass" name="password" type="password">
          <button type="submit">Sign in</button>
        </form>
        <form id="join" action="/join" method="post">
          <h2>New here? Register</h2>
          <label for="r-email">Email</label><input id="r-email" name="email" type="email">
          <label for="r-pass">Choose a password</label>
          <input id="r-pass" name="password" type="password" autocomplete="new-password">
          <button type="submit">Register</button>
        </form>
      </section>`,
    expect: {
      intent: "sign-in",
      fields: {
        "#l-email": "email",
        "#l-pass": "currentPassword",
        "#r-email": "email",
        "#r-pass": "newPassword",
      },
      otherForms: { "#r-email": "sign-up", "#r-pass": "sign-up" },
    },
  },
  {
    id: "en-identifier-first-06",
    lang: "en",
    html: `
      <form action="/login/next" method="post">
        <h1>Sign in</h1>
        <label for="identifier">Email or username</label>
        <input id="identifier" name="identifier" type="text" autocomplete="username webauthn">
        <div style="display:none"><input id="hidden-pass" name="password" type="password"></div>
        <button type="submit">Next</button>
      </form>`,
    expect: {
      intent: "sign-in",
      fields: { "#identifier": "username", "#hidden-pass": "mustNotFill" },
      steps: ["username", "currentPassword"],
    },
  },
  {
    id: "en-code-boxes-07",
    lang: "en",
    html: `
      <form action="/verify" method="post">
        <h1>Enter verification code</h1>
        <p>We sent a 6-digit code to your phone.</p>
        <div role="group" aria-label="Verification code">
          <input id="d1" inputmode="numeric" maxlength="1" aria-label="Digit 1">
          <input id="d2" inputmode="numeric" maxlength="1" aria-label="Digit 2">
          <input id="d3" inputmode="numeric" maxlength="1" aria-label="Digit 3">
          <input id="d4" inputmode="numeric" maxlength="1" aria-label="Digit 4">
          <input id="d5" inputmode="numeric" maxlength="1" aria-label="Digit 5">
          <input id="d6" inputmode="numeric" maxlength="1" aria-label="Digit 6">
        </div>
        <button type="submit">Verify</button>
      </form>`,
    expect: {
      intent: "one-time-code",
      fields: {
        ...{ "#d1": "totp", "#d2": "totp", "#d3": "totp" },
        ...{ "#d4": "totp", "#d5": "totp", "#d6": "totp" },
      },
    },
  },
  {
    id: "en-shadow-login-08",
    lang: "en",
    html: `
      <login-panel id="panel">
        <template shadowrootmode="open">
          <h2>Member login</h2>
          <text-field id="user-field">
            <template shadowrootmode="open">
              <label for="control">Username</label><input id="control" type="text">
            </template>
          </text-field>
          <label for="secret">Password</label><input id="secret" type="password">
          <button type="button">Log in</button>
        </template>
      </login-panel>`,
    expect: {
      intent: "sign-in",
      fields: {
        "#panel >>> #user-field >>> #control": "username",
        "#panel >>> #secret": "currentPassword",
      },
    },
  },
  {
    id: "en-checkout-09",
    lang: "en",
    html: `
      <form action="/pay" method="post">
        <h2>Payment details</h2>
        <label for="cc-name">Name on card</label><input id="cc-name" name="ccname">
        <label for="cc-num">Card number</label>
        <input id="cc-num" name="cardnumber" inputmode="numeric" maxlength="19">
        <label for="cc-exp">Expiry date (MM/YY)</label><input id="cc-exp" name="exp" maxlength="5">
        <label for="cc-code">Security code</label>
        <input id="cc-code" name="cvc" type="password" inputmode="numeric" maxlength="4">
        <label for="promo">Promo code</label><input id="promo" name="promo">
        <button type="submit">Pay now</button>
      </form>`,
    expect: {
      intent: "payment",
      fields: {
        "#cc-name": "cardholder",
        "#cc-num": "cardNumber",
        "#cc-exp": "cardExpCombined",
        "#cc-code": "cardCvv",
        "#promo": "mustNotFill",
      },
    },
  },
  {
    id: "en-nothing-to-fill-10",
    lang: "en",
    html: `
      <form action="/subscribe" method="post">
        <h3>Subscribe to our newsletter</h3>
        <label for="nl-email">Email</label><input id="nl-email" name="nl_email" type="email">
        <button type="submit">Subscribe</button>
      </form>
      <form action="/comments" method="post">
        <label for="comment">Leave a comment</label><textarea id="comment" name="comment"></textarea>
        <button type="submit">Post comment</button>
      </form>`,
    expect: { intent: null, fields: { "#nl-email": "mustNotFill", "#comment": "mustNotFill" } },
  },
]);
