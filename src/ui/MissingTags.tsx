import type { JSX } from "solid-js";
import { t } from "./i18n.ts";

/** The tags of this browser are gone, so it suggests everything. */
export function MissingTags(props: {
  readonly tags: readonly string[];
  /** The user is fine with that. */
  readonly onDismiss: () => void;
}): JSX.Element {
  return (
    <div class="missing-tags">
      <p>{t("tags.missing", { names: props.tags.join(", ") })}</p>
      <button type="button" class="button" onClick={() => props.onDismiss()}>
        {t("tags.dismiss")}
      </button>
    </div>
  );
}
