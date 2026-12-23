// The website and the vault in the pictures for the stores. Both are made up.

export const SITE = "www.harborbooks.example";

export const PAGE = `<!doctype html><html lang="en"><title>Harbor Books</title><style>
  * { box-sizing: border-box; margin: 0 }
  body { font: 16px/1.5 Arial, "Liberation Sans", sans-serif; color: #22201d; background: #fff }
  main { width: 460px; min-height: 470px; padding: 36px 40px }
  b { display: block; margin-bottom: 28px; font: 700 20px Georgia, "Liberation Serif", serif }
  h1 { margin-bottom: 22px; font-size: 26px; line-height: 1.2 }
  form { display: grid; gap: 18px }
  label { display: grid; gap: 6px; font-weight: 700; font-size: 14px }
  input { font: inherit; font-weight: 400; font-size: 16px; height: 44px; padding: 0 12px; border: 1px solid #a39c93; border-radius: 6px; outline-color: #22201d }
  button { font: inherit; font-weight: 700; height: 44px; border: 0; border-radius: 6px; color: #fff; background: #22201d }
</style><main><b>Harbor Books</b><h1>Sign in</h1>
<form onsubmit="event.preventDefault()">
  <label>Email <input name="email" type="email" autocomplete="username"></label>
  <label>Password <input name="password" type="password" autocomplete="current-password"></label>
  <button>Sign in</button></form></main></html>`;

const site = `https://${SITE}`;
const totp = "otpauth://totp/Harbor%20Books?secret=JBSWY3DPEHPK3PXP&issuer=Harbor%20Books";
const password = "Kelp-Lantern-48-Drift";
export const LOGINS = [
  {
    name: "Harbor Books, Jane",
    uri: site,
    login: { username: "jane@example.com", password, totp },
  },
  { name: "Harbor Books, work", uri: site, login: { username: "orders@example.com", password } },
  { name: "Harbor Books, Tom", uri: site, login: { username: "tom@example.com", password } },
  { name: "Harbor Books, Mia", uri: site, login: { username: "mia@example.com", password } },
  { name: "City Library", uri: "https://library.example", login: { username: "jane.doe" } },
];
