// Templates are compiled in the browser, which is why the compiler comes before everything else.
import "@angular/compiler";
import { provideZonelessChangeDetection } from "@angular/core";
import { bootstrapApplication } from "@angular/platform-browser";
import { currentRoute } from "../app.ts";
import {
  ControlledPage,
  DelayedPage,
  DialogPage,
  FormattedPage,
  ShadowPage,
  UncontrolledPage,
} from "./main.ts";

/** Every page has the same selector, because only one of them is bootstrapped. */
const PAGES = {
  controlled: ControlledPage,
  uncontrolled: UncontrolledPage,
  formatted: FormattedPage,
  delayed: DelayedPage,
  dialog: DialogPage,
  shadow: ShadowPage,
} as const;

document.getElementById("app")?.append(document.createElement("oriel-page"));
void bootstrapApplication(PAGES[currentRoute()], {
  providers: [provideZonelessChangeDetection()],
});
