/** @jsxImportSource react */
import { createRoot } from "react-dom/client";
import { currentRoute } from "../app.ts";
import { Controlled } from "./App.tsx";

const PAGES: Record<string, () => React.JSX.Element> = { controlled: Controlled };

const Page = PAGES[currentRoute()];
const app = document.getElementById("app");
if (app !== null && Page !== undefined) createRoot(app).render(<Page />);
