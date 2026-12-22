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
]);
