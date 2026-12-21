import { defineRoutes } from "../contract.ts";

export default defineRoutes([
  {
    id: "pt-vue-controlled-01",
    lang: "pt",
    route: "controlled",
    intent: "sign-in",
    fields: { "#user": "username", "#pass": "currentPassword" },
    submitState: { username: "jane", password: "canary-password" },
  },
  {
    id: "es-vue-uncontrolled-02",
    lang: "es",
    route: "uncontrolled",
    intent: "sign-in",
    fields: { "#user": "username", "#pass": "currentPassword" },
    submitState: { username: "jane", password: "canary-password" },
  },
  {
    id: "en-vue-formatted-03",
    lang: "en",
    route: "formatted",
    intent: "payment",
    fields: {
      "#cardholder": "cardholder",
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
    id: "fr-vue-delayed-04",
    lang: "fr",
    route: "delayed",
    intent: "sign-in",
    fields: { "#user": "username", "#pass": "currentPassword" },
    submitState: { username: "jane", password: "canary-password" },
  },
  {
    id: "de-vue-dialog-05",
    lang: "de",
    route: "dialog",
    intent: "sign-in",
    fields: { "#user": "username", "#pass": "currentPassword" },
    submitState: { username: "jane", password: "canary-password" },
  },
  {
    id: "ja-vue-shadow-06",
    lang: "ja",
    route: "shadow",
    intent: "sign-in",
    fields: { "#host >>> #user": "username", "#host >>> #pass": "currentPassword" },
    submitState: { username: "jane", password: "canary-password" },
  },
]);
