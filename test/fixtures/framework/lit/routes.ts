import { currentRoute } from "../app.ts";
import "./app.ts";

const route = currentRoute();
const page = document.createElement(`lit-${route}`);
page.id = route;
document.getElementById("app")?.append(page);
