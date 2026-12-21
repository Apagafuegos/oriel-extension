import { defineRoutes } from "../contract.ts";

const signIn: Readonly<Record<string, string>> = { username: "jane", password: "canary-password" };

export default defineRoutes([
  {
    id: "es-svelte-controlled-01",
    lang: "es",
    route: "controlled",
    intent: "sign-in",
    fields: { "#user": "username", "#pass": "currentPassword" },
    submitState: signIn,
  },
  {
    id: "fr-svelte-uncontrolled-02",
    lang: "fr",
    route: "uncontrolled",
    intent: "sign-in",
    fields: { "#user": "username", "#pass": "currentPassword" },
    submitState: signIn,
  },
  {
    id: "de-svelte-formatted-03",
    lang: "de",
    route: "formatted",
    intent: "payment",
    fields: {
      "#holder": "cardholder",
      "#number": "cardNumber",
      "#expiry": "cardExpCombined",
      "#code": "cardCvv",
    },
    submitState: {
      cardholder: "Jane Doe",
      number: "4111111111111111",
      expiry: "12/30",
      code: "123",
    },
  },
  {
    id: "pt-svelte-delayed-04",
    lang: "pt",
    route: "delayed",
    intent: "sign-in",
    fields: { "#user": "username", "#pass": "currentPassword" },
    submitState: signIn,
  },
  {
    id: "it-svelte-dialog-05",
    lang: "it",
    route: "dialog",
    intent: "sign-in",
    fields: { "#user": "username", "#pass": "currentPassword" },
    submitState: signIn,
  },
  {
    id: "nl-svelte-shadow-06",
    lang: "nl",
    route: "shadow",
    intent: "sign-in",
    fields: { "#host >>> #user": "username", "#host >>> #pass": "currentPassword" },
    submitState: signIn,
  },
]);
