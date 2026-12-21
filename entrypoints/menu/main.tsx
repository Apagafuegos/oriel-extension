import { render } from "solid-js/web";

// A page can embed this document. It stays empty until the background accepts a menu token.
const root = document.getElementById("app");
if (root) render(() => null, root);
