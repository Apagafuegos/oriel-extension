import { defineRoutes } from "../contract.ts";

export default defineRoutes([
  {
    id: "en-angular-controlled-01",
    lang: "en",
    route: "controlled",
    intent: "sign-in",
    fields: { "#user": "username", "#pass": "currentPassword" },
    submitState: { username: "jane", password: "canary-password" },
  },
  {
    id: "es-angular-uncontrolled-02",
    lang: "es",
    route: "uncontrolled",
    intent: "sign-in",
    fields: { "#user": "username", "#pass": "currentPassword" },
    submitState: { username: "jane", password: "canary-password" },
  },
  {
    id: "fr-angular-formatted-03",
    lang: "fr",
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
    id: "de-angular-delayed-04",
    lang: "de",
    route: "delayed",
    intent: "sign-in",
    fields: { "#user": "username", "#pass": "currentPassword" },
    submitState: { username: "jane", password: "canary-password" },
  },
  {
    id: "it-angular-dialog-05",
    lang: "it",
    route: "dialog",
    intent: "sign-in",
    fields: { "#user": "username", "#pass": "currentPassword" },
    submitState: { username: "jane", password: "canary-password" },
  },
  {
    id: "ja-angular-shadow-06",
    lang: "ja",
    route: "shadow",
    intent: "sign-in",
    fields: { "#host >>> #user": "username", "#host >>> #pass": "currentPassword" },
    submitState: { username: "jane", password: "canary-password" },
  },
]);
