// The website and the vault in the pictures for the stores. Both are made up.

export const SITE = "www.harborbooks.example";

export const PAGE = `<!doctype html><html lang="en"><title>Harbor Books</title><style>
  * { box-sizing: border-box; margin: 0 }
  body { font: 16px/1.5 system-ui, sans-serif; color: #1f2a37; background: #f3efe7; min-height: 100vh }
  header { display: flex; gap: 32px; align-items: center; padding: 20px 56px; background: #fff }
  header b { font: 700 22px Georgia, serif; margin-right: auto }
  main { display: grid; grid-template-columns: 1fr 384px; gap: 48px; padding: 72px 56px }
  h1 { font: 700 46px/1.15 Georgia, serif; margin-bottom: 18px }
  main p { font-size: 18px; max-width: 340px }
  form { display: grid; gap: 18px; padding: 32px; background: #dfe7e6; border-radius: 12px; align-self: start }
  h2 { font: 700 24px Georgia, serif }
  label { display: grid; gap: 6px; font-weight: 600; font-size: 14px }
  input { font: inherit; padding: 11px 12px; border: 1px solid #9aa5b1; border-radius: 8px }
  form button { font: inherit; font-weight: 600; padding: 12px; border: 0; border-radius: 8px; color: #fff; background: #1f4e5f }
</style><header><b>Harbor Books</b><span>Fiction</span><span>Travel</span><span>Children</span></header>
<main><section><h1>Good books,<br>close to the water</h1><p>Sign in to see your orders and your reading list.</p></section>
<form onsubmit="event.preventDefault()"><h2>Sign in</h2>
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
