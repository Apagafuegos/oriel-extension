import type { FieldKind, FormIntent } from "../../../src/protocol/kinds.ts";
import type { Language } from "../../corpus/batch.ts";

/** Every framework has these pages, at `/<framework>/<route>`. The README says what each one is. */
export const ROUTES = [
  ...(["controlled", "uncontrolled", "formatted"] as const),
  ...(["delayed", "dialog", "shadow"] as const),
] as const;
export type Route = (typeof ROUTES)[number];

export const FRAMEWORKS = ["react", "vue", "angular", "svelte", "lit", "stencil"] as const;
export type Framework = (typeof FRAMEWORKS)[number];

/** Default export of every `expect.ts`. */
export interface RouteExpectation {
  /** `<language>-<framework>-<route>-<two digits>`, for example `de-react-dialog-05`. */
  readonly id: string;
  readonly lang: Language;
  readonly route: Route;
  readonly intent: FormIntent;
  /** Every field of the page, as `#id`, or `#host >>> #id` inside a shadow root. */
  readonly fields: Readonly<Record<string, FieldKind | "mustNotFill">>;
  /** What the application must send, see `submit` in `app.ts`. */
  readonly submitState: Readonly<Record<string, string>>;
}
export const defineRoutes = (routes: readonly RouteExpectation[]) => routes;
