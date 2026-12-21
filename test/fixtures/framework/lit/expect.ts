import type { Language } from "../../../corpus/batch.ts";
import { defineRoutes, type Route, type RouteExpectation } from "../contract.ts";

const CANARY = { username: "jane", password: "canary-password" } as const;

/** One page of the sign-in family: two fields, and the same two values for every one of them. */
const signIn = (id: string, lang: Language, route: Route): RouteExpectation => ({
  id,
  lang,
  route,
  intent: "sign-in",
  fields: { [`#${route} >>> #user`]: "username", [`#${route} >>> #pass`]: "currentPassword" },
  submitState: CANARY,
});

export default defineRoutes([
  signIn("en-lit-controlled-01", "en", "controlled"),
  signIn("es-lit-uncontrolled-02", "es", "uncontrolled"),
  {
    id: "fr-lit-formatted-03",
    lang: "fr",
    route: "formatted",
    intent: "payment",
    fields: {
      "#formatted >>> #cardholder": "cardholder",
      "#formatted >>> #number": "cardNumber",
      "#formatted >>> #expiry": "cardExpCombined",
      "#formatted >>> #code": "cardCvv",
    },
    submitState: {
      cardholder: "Jane Doe",
      number: "4111111111111111",
      expiry: "12/30",
      code: "123",
    },
  },
  signIn("pt-lit-delayed-04", "pt", "delayed"),
  signIn("it-lit-dialog-05", "it", "dialog"),
  {
    id: "de-lit-shadow-06",
    lang: "de",
    route: "shadow",
    intent: "sign-in",
    fields: {
      "#shadow >>> #user-field >>> #input": "username",
      "#shadow >>> #pass-field >>> #input": "currentPassword",
    },
    submitState: CANARY,
  },
]);
