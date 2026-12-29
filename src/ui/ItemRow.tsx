import { Show } from "solid-js";
import type { ItemSummary } from "@/src/protocol/messages.ts";
import { Icon } from "./Icon.tsx";
import { t } from "./i18n.ts";

export interface ItemRowProps {
  readonly item: ItemSummary;
  readonly isActive: boolean;
  readonly position: number;
  /** Of the whole list, also of rows that are not rendered. */
  readonly count: number;
  /** While several are being picked: whether this one is. */
  readonly isPicked?: boolean | undefined;
  /** Shown instead of the user name. */
  readonly labels?: string | undefined;
  /** What choosing it does, if that is not to show it. */
  readonly action?: string;
  readonly onChoose: (itemId: string) => void;
  readonly onHover: (itemId: string) => void;
}
export const rowId = (itemId: string): string => `item-${itemId}`;

/** One item in a list. The list has the focus, see `list-keys.ts`. */
export function ItemRow(props: ItemRowProps) {
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: The list handles the keys.
    <div
      id={rowId(props.item.itemId)}
      role="option"
      tabindex={-1}
      class="row"
      aria-selected={props.isActive}
      aria-checked={props.isPicked}
      aria-posinset={props.position}
      aria-setsize={props.count}
      // Keeps the focus where it is.
      onMouseDown={(event) => event.preventDefault()}
      onMouseMove={() => props.onHover(props.item.itemId)}
      onClick={({ detail }) => {
        // The second click of a double click may have been meant for what was here before.
        if (props.action === undefined || detail < 2) props.onChoose(props.item.itemId);
      }}
    >
      {/* What can be filled here is nearly always a login, so the kind says nothing. */}
      <Show when={props.action === undefined}>
        <Show
          when={props.isPicked !== undefined}
          fallback={<Icon name={`item.${props.item.itemType}`} />}
        >
          <span class="box">
            <Show when={props.isPicked}>
              <Icon name="action.confirm" />
            </Show>
          </span>
        </Show>
      </Show>
      <span class="row-text">
        <span class="row-title">{props.item.name}</span>
        <Show when={props.labels || props.item.subtitle}>
          {(text) => <span class="row-subtitle">{text()}</span>}
        </Show>
        <Show when={props.item.savedHost}>
          {(host) => <span class="row-warning">{t("popup.savedFor", { host: host() })}</span>}
        </Show>
      </span>
      <Show when={props.action}>
        <span class="row-action" aria-hidden="true">
          {props.action}
        </span>
      </Show>
    </div>
  );
}
