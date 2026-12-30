import { For, Show } from "solid-js";
import type { MenuView } from "@/src/protocol/messages.ts";
import { Mark } from "@/src/ui/Mark.tsx";
import { Option } from "./Option.tsx";
import { EMPTY_TITLE, Empty, LOCKED_TITLE, Locked, NOMATCH_TITLE, NoMatch } from "./States.tsx";

/** The row that shows the other items. No item is called so, because the IDs of those are UUIDs. */
export const SHOW_ALL = "show-all";

export interface AppProps {
  readonly view: MenuView;
  /** How many options are left out until the user asks for them. */
  readonly hidden?: number;
  readonly activeId: string | null;
  /** False where the browser cannot prove that the menu is visible. Choices then go to the popup. */
  readonly canFill: boolean;
  readonly listboxId: string;
}

const count = (n: number) => `${n} suggestion${n === 1 ? "" : "s"} available`;

/** Shows what it is given. Pointer and keys are handled in `gate.ts` and `main.tsx`. */
export function App(props: AppProps) {
  const hidden = () => props.hidden ?? 0;
  const rows = () => props.view.options.length + (hidden() > 0 ? 1 : 0);
  const status = () =>
    props.view.state === "locked"
      ? LOCKED_TITLE
      : props.view.state === "empty"
        ? EMPTY_TITLE
        : rows() === 0
          ? NOMATCH_TITLE
          : count(props.view.options.length);

  return (
    <main class="menu">
      <div class="body">
        <Show
          when={props.view.state === "ready"}
          fallback={props.view.state === "locked" ? <Locked /> : <Empty />}
        >
          <Show when={rows() > 0} fallback={<NoMatch />}>
            <div
              id={props.listboxId}
              role="listbox"
              tabindex={-1}
              aria-label="Oriel suggestions"
              aria-activedescendant={
                props.activeId === null ? undefined : `option-${props.activeId}`
              }
            >
              <For each={props.view.options}>
                {(option, index) => (
                  <Option
                    option={option}
                    isActive={option.optionId === props.activeId}
                    position={index() + 1}
                    count={rows()}
                  />
                )}
              </For>
              <Show when={hidden() > 0}>
                <ShowAll
                  hidden={hidden()}
                  isActive={props.activeId === SHOW_ALL}
                  position={rows()}
                />
              </Show>
            </div>
          </Show>
        </Show>
      </div>
      <footer class="footer">
        <Mark />
        {props.canFill ? "Oriel" : "Your choice opens in the toolbar popup"}
      </footer>
      <p class="status" role="status">
        {status()}
      </p>
    </main>
  );
}

function ShowAll(props: {
  readonly hidden: number;
  readonly isActive: boolean;
  readonly position: number;
}) {
  return (
    <div
      id={`option-${SHOW_ALL}`}
      data-option={SHOW_ALL}
      role="option"
      tabindex={-1}
      aria-selected={props.isActive}
      aria-posinset={props.position}
      aria-setsize={props.position}
      class="option more"
    >
      {`Show all (${props.hidden} more)`}
    </div>
  );
}
