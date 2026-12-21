import { defineRoutes } from "../contract.ts";

export default defineRoutes([
  {
    ...{ id: "en-react-controlled-01", lang: "en", route: "controlled", intent: "sign-in" },
    fields: { "#user": "username", "#pass": "currentPassword" },
    submitState: { username: "jane", password: "canary-password" },
  },
  {
    ...{ id: "es-react-uncontrolled-02", lang: "es", route: "uncontrolled", intent: "sign-in" },
    fields: { "#user": "username", "#pass": "currentPassword" },
    submitState: { username: "jane", password: "canary-password" },
  },
  {
    ...{ id: "de-react-formatted-03", lang: "de", route: "formatted", intent: "payment" },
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
    ...{ id: "fr-react-delayed-04", lang: "fr", route: "delayed", intent: "sign-in" },
    fields: { "#user": "username", "#pass": "currentPassword" },
    submitState: { username: "jane", password: "canary-password" },
  },
  {
    ...{ id: "ja-react-dialog-05", lang: "ja", route: "dialog", intent: "sign-in" },
    fields: { "#user": "username", "#pass": "currentPassword" },
    submitState: { username: "jane", password: "canary-password" },
  },
  {
    ...{ id: "pt-react-shadow-06", lang: "pt", route: "shadow", intent: "sign-in" },
    fields: { "#host >>> #user": "username", "#host >>> #pass": "currentPassword" },
    submitState: { username: "jane", password: "canary-password" },
  },
]);
