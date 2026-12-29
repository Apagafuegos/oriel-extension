import type { JSX } from "solid-js";
import { t } from "./i18n.ts";

/** Brings up what the tags of this browser leave out. */
export function ShowAll(props: {
  /** How many are left out. */
  readonly hidden: number;
  readonly onShowAll: () => void;
}): JSX.Element {
  return (
    <button type="button" class="button quiet show-all" onClick={() => props.onShowAll()}>
      {t("tags.showAll", { count: props.hidden })}
    </button>
  );
}
