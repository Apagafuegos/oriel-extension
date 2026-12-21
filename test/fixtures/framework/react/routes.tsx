/** @jsxImportSource react */
import { createRoot } from "react-dom/client";
import { currentRoute } from "../app.ts";
import { Controlled, Delayed, Dialog, Formatted, Shadow, Uncontrolled } from "./App.tsx";

const PAGES: Record<string, () => React.JSX.Element> = {
  controlled: Controlled,
  uncontrolled: Uncontrolled,
  formatted: Formatted,
  delayed: Delayed,
  dialog: Dialog,
  shadow: Shadow,
};

const Page = PAGES[currentRoute()];
const app = document.getElementById("app");
if (app !== null && Page !== undefined) createRoot(app).render(<Page />);
