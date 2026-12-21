import { ROUTES, type Route } from "./contract.ts";

// The only code that the applications share. Runs in the page.

declare global {
  interface Window {
    /** What the application sent, or `undefined` before that. */
    submitted?: Readonly<Record<string, string>>;
  }
}

/** The page to show. */
export function currentRoute(): Route {
  const name = location.pathname.split("/").filter(Boolean).at(-1);
  const route = ROUTES.find((it) => it === name);
  if (route === undefined) throw new Error(`No route "${name}"`);
  return route;
}

/** Takes the place of a request to a server. Pass the application's own state, not the DOM's. */
export function submit(state: Readonly<Record<string, string>>): void {
  window.submitted = { ...state };
}
