import type { Language } from "../../../corpus/batch.ts";
import { defineRoutes, type Route, type RouteExpectation } from "../contract.ts";

const SIGN_IN = { username: "jane", password: "canary-password" };
const SIGN_IN_FIELDS = {
  "#user >>> #field": "username",
  "#pass >>> #field": "currentPassword",
} as const;

/** The four pages whose form is the same sign-in form. */
const signIn = (id: string, lang: Language, route: Route): RouteExpectation => ({
  id,
  lang,
  route,
  intent: "sign-in",
  fields: SIGN_IN_FIELDS,
  submitState: SIGN_IN,
});

const CARD_FIELDS = {
  "#cardholder >>> #field": "cardholder",
  "#number >>> #field": "cardNumber",
  "#expiry >>> #field": "cardExpCombined",
  "#code >>> #field": "cardCvv",
} as const;
const CARD = { cardholder: "Jane Doe", number: "4111111111111111", expiry: "12/30", code: "123" };

const SHADOW_FIELDS = {
  "#host >>> #user >>> #field": "username",
  "#host >>> #pass >>> #field": "currentPassword",
} as const;

export default defineRoutes([
  signIn("en-stencil-controlled-01", "en", "controlled"),
  signIn("de-stencil-uncontrolled-02", "de", "uncontrolled"),
  signIn("es-stencil-delayed-04", "es", "delayed"),
  signIn("ja-stencil-dialog-05", "ja", "dialog"),
  {
    id: "fr-stencil-formatted-03",
    lang: "fr",
    route: "formatted",
    intent: "payment",
    fields: CARD_FIELDS,
    submitState: CARD,
  },
  {
    id: "pl-stencil-shadow-06",
    lang: "pl",
    route: "shadow",
    intent: "sign-in",
    fields: SHADOW_FIELDS,
    submitState: SIGN_IN,
  },
]);
