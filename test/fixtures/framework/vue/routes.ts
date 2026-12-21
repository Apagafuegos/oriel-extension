import { createApp } from "vue";
import { currentRoute } from "../app.ts";
import App from "./App.vue";

createApp(App, { route: currentRoute() }).mount("#app");
