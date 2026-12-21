import { mount } from "svelte";
import { currentRoute } from "../app.ts";
import App from "./App.svelte";

/** The route decides the host: everything else renders into `#app`, the shadow page into a shadow root. */
const app = document.getElementById("app");
if (app !== null) {
  const route = currentRoute();
  if (route === "shadow") {
    const host = document.createElement("div");
    host.id = "host";
    app.append(host);
    mount(App, { target: host.attachShadow({ mode: "open" }), props: { route } });
  } else {
    mount(App, { target: app, props: { route } });
  }
}
