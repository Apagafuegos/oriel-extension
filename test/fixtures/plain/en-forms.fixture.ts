import { defineBatch } from "../../corpus/batch.ts";

// Pages that never wrap their fields in a <form>: plain containers and type="button" buttons.
export default defineBatch([
  {
    id: "en-noform-login-11",
    lang: "en",
    html: `
      <main class="auth-card">
        <h1>Sign in</h1>
        <p>Welcome back. Enter your details to continue.</p>
        <div class="row">
          <label for="username">Username</label>
          <input id="username" name="username" type="text" autocomplete="username">
        </div>
        <div class="row">
          <label for="password">Password</label>
          <input id="password" name="password" type="password" autocomplete="current-password">
        </div>
        <button type="button">Sign in</button>
      </main>`,
    expect: {
      intent: "sign-in",
      fields: { "#username": "username", "#password": "currentPassword" },
    },
  },
  {
    id: "en-noform-login-12",
    lang: "en",
    html: `
      <section class="panel">
        <h2>Member sign in</h2>
        <input id="email" name="email" type="email" placeholder="Email address">
        <input id="password" name="password" type="password" placeholder="Password">
        <button type="button">Log in</button>
      </section>`,
    expect: { intent: "sign-in", fields: { "#email": "email", "#password": "currentPassword" } },
  },
  {
    id: "en-noform-login-13",
    lang: "en",
    html: `
      <div class="legacy-login">
        <h2>Account login</h2>
        <table>
          <tbody>
            <tr>
              <td>Username</td>
              <td><input id="user-id" name="userid" type="text"></td>
            </tr>
            <tr>
              <td>Password</td>
              <td><input id="user-pw" name="passwd" type="password"></td>
            </tr>
          </tbody>
        </table>
        <button type="button">Sign in</button>
      </div>`,
    expect: {
      intent: "sign-in",
      fields: { "#user-id": "username", "#user-pw": "currentPassword" },
    },
  },
  {
    id: "en-noform-login-14",
    lang: "en",
    html: `
      <header class="site-header">
        <div class="search">
          <input id="site-search" name="q" type="search" placeholder="Search articles">
          <button type="button">Search</button>
        </div>
      </header>
      <div role="dialog" aria-modal="true" aria-labelledby="dlg-title">
        <h2 id="dlg-title">Sign in to your account</h2>
        <span id="lbl-email">Email address</span>
        <input id="dlg-email" name="email" type="email" aria-labelledby="lbl-email">
        <span id="lbl-pass">Password</span>
        <input id="dlg-pass" name="password" type="password" aria-labelledby="lbl-pass">
        <button type="button">Sign in</button>
      </div>`,
    expect: {
      intent: "sign-in",
      fields: {
        "#site-search": "mustNotFill",
        "#dlg-email": "email",
        "#dlg-pass": "currentPassword",
      },
    },
  },
  {
    id: "en-noform-identifier-15",
    lang: "en",
    html: `
      <main>
        <h1>Sign in</h1>
        <p>First, tell us who you are.</p>
        <label for="identifier">Email or username</label>
        <input id="identifier" name="identifier" type="text" autocomplete="username webauthn">
        <button type="button">Continue</button>
      </main>`,
    expect: {
      intent: "sign-in",
      fields: { "#identifier": "username" },
      steps: ["username", "currentPassword"],
    },
  },
  {
    id: "en-noform-signup-16",
    lang: "en",
    html: `
      <section class="signup">
        <h1>Create an account</h1>
        <label for="full-name">Full name</label>
        <input id="full-name" name="fullname" type="text">
        <label for="email">Email address</label>
        <input id="email" name="email" type="email">
        <label for="new-pw">Password</label>
        <input id="new-pw" name="password" type="password" autocomplete="new-password">
        <label for="confirm-pw">Confirm password</label>
        <input id="confirm-pw" name="password_confirm" type="password">
        <button type="button">Sign up</button>
      </section>`,
    expect: {
      intent: "sign-up",
      fields: {
        "#full-name": "fullName",
        "#email": "email",
        "#new-pw": "newPassword",
        "#confirm-pw": "confirmPassword",
      },
    },
  },
  {
    id: "en-noform-signup-17",
    lang: "en",
    html: `
      <div class="register">
        <h2>Join the community</h2>
        <div>
          <label for="username">Username</label>
          <input id="username" name="username" type="text" autocomplete="username">
        </div>
        <div>
          <label for="email">Email</label>
          <input id="email" name="email" type="email" autocomplete="email">
        </div>
        <div>
          <label for="password">Password</label>
          <input id="password" name="password" type="password" autocomplete="new-password">
        </div>
        <div style="position:absolute;left:-9999px" aria-hidden="true">
          <label for="website">Website</label>
          <input id="website" name="website" type="text" tabindex="-1">
        </div>
        <button type="button">Create account</button>
      </div>`,
    expect: {
      intent: "sign-up",
      fields: {
        "#username": "username",
        "#email": "email",
        "#password": "newPassword",
        "#website": "mustNotFill",
      },
    },
  },
  {
    id: "en-noform-signup-18",
    lang: "en",
    html: `
      <section class="trial">
        <h1>Start your account</h1>
        <label for="company">Company</label>
        <input id="company" name="company" type="text" autocomplete="organization">
        <label for="work-email">Work email</label>
        <input id="work-email" name="email" type="email" autocomplete="email">
        <label for="phone">Phone number</label>
        <input id="phone" name="phone" type="tel" autocomplete="tel">
        <label for="new-password">New password</label>
        <input id="new-password" name="password" type="password" autocomplete="new-password">
        <label for="source">How did you hear about us?</label>
        <select id="source" name="source">
          <option>Please choose</option>
          <option>Search engine</option>
          <option>From a colleague</option>
        </select>
        <button type="button">Create account</button>
      </section>`,
    expect: {
      intent: "sign-up",
      fields: {
        "#company": "company",
        "#work-email": "email",
        "#phone": "phone",
        "#new-password": "newPassword",
        "#source": "mustNotFill",
      },
    },
  },
  {
    id: "en-noform-change-19",
    lang: "en",
    html: `
      <section class="account">
        <h2>Change your password</h2>
        <p>Choose a new password. You stay signed in on this device.</p>
        <label for="current">Current password</label>
        <input id="current" name="current_password" type="password" autocomplete="current-password">
        <label for="fresh">New password</label>
        <input id="fresh" name="new_password" type="password" autocomplete="new-password">
        <label for="fresh-again">Confirm new password</label>
        <input id="fresh-again" name="new_password_confirm" type="password">
        <button type="button">Save password</button>
      </section>`,
    expect: {
      intent: "change-password",
      fields: {
        "#current": "currentPassword",
        "#fresh": "newPassword",
        "#fresh-again": "confirmPassword",
      },
    },
  },
  {
    id: "en-noform-change-20",
    lang: "en",
    html: `
      <section class="account">
        <h2>Change password</h2>
        <label for="email-shown">Email</label>
        <input id="email-shown" name="email" type="email" disabled>
        <label for="current">Current password</label>
        <input id="current" name="current_password" type="password" autocomplete="current-password">
        <label for="next">New password</label>
        <input id="next" name="new_password" type="password" autocomplete="new-password">
        <button type="button">Update password</button>
      </section>`,
    expect: {
      intent: "change-password",
      fields: {
        "#email-shown": "mustNotFill",
        "#current": "currentPassword",
        "#next": "newPassword",
      },
    },
  },
]);
