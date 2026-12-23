import { For, Show } from "solid-js";
import type { MenuView } from "@/src/protocol/messages.ts";
import { Mark } from "@/src/ui/Mark.tsx";
import { Option } from "./Option.tsx";
import { EMPTY_TITLE, Empty, LOCKED_TITLE, Locked, NOMATCH_TITLE, NoMatch } from "./States.tsx";

export interface AppProps {
  readonly view: MenuView;
  readonly activeId: string | null;
  /** False where the browser cannot prove that the menu is visible. Choices then go to the popup. */
  readonly canFill: boolean;
  readonly listboxId: string;
}

const count = (n: number) => `${n} suggestion${n === 1 ? "" : "s"} available`;

/** Shows what it is given. Pointer and keys are handled in `gate.ts` and `main.tsx`. */
export function App(props: AppProps) {
  const status = () =>
    props.view.state === "locked"
      ? LOCKED_TITLE
      : props.view.state === "empty"
        ? EMPTY_TITLE
        : props.view.options.length === 0
          ? NOMATCH_TITLE
          : count(props.view.options.length);

  return (
    <main class="menu">
      <div class="body">
        <Show
          when={props.view.state === "ready"}
          fallback={props.view.state === "locked" ? <Locked /> : <Empty />}
        >
          <Show when={props.view.options.length > 0} fallback={<NoMatch />}>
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
                    count={props.view.options.length}
                  />
                )}
              </For>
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
