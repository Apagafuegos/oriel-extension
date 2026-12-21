import { defineRoutes } from "../contract.ts";

export default defineRoutes([
  {
    ...{ id: "en-react-controlled-01", lang: "en", route: "controlled", intent: "sign-in" },
    fields: { "#user": "username", "#pass": "currentPassword" },
    submitState: { username: "jane", password: "canary-password" },
  },
]);
