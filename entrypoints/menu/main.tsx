import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import type { ToFrame } from "@/src/overlay/token.ts";
import type { MenuOption } from "@/src/protocol/messages.ts";
import { App, SHOW_ALL } from "./App.tsx";
import { canProveVisibility, createGate } from "./gate.ts";
import { connect, type Session } from "./session.ts";
import "./style.css";

const LISTBOX = "options";

/** The option at an event target. The views mark each option with this attribute. */
const optionAt = (target: EventTarget | null) =>
  (target instanceof Element ? target.closest("[data-option]") : null)?.getAttribute(
    "data-option",
  ) ?? null;

const matches = ({ title, subtitle, savedHost = "" }: MenuOption, text: string) =>
  [title, subtitle, savedHost].some((it) => it.toLowerCase().includes(text.toLowerCase()));

function start(root: HTMLElement, session: Session): void {
  const { view } = session;
  const [typed, setTyped] = createSignal("");
  const [isAll, setAll] = createSignal(false);
  const found = () => view.options.filter((it) => matches(it, typed()));
  const options = () => found().filter((it) => isAll() || !it.hidden);
  /** How many more there are without the tags of this browser. */
  const hidden = () => found().length - options().length;
  const [activeId, setActiveId] = createSignal<string | null>(null);

  function setActive(optionId: string | null): void {
    setActiveId(optionId);
    session.tell({ active: optionId !== null });
    document.getElementById(`option-${optionId}`)?.scrollIntoView({ block: "nearest" });
  }
  function move(by: 1 | -1): void {
    const ids = [...options().map((it) => it.optionId), ...(hidden() > 0 ? [SHOW_ALL] : [])];
    const index = ids.indexOf(activeId() ?? "");
    const next = index < 0 ? (by > 0 ? 0 : -1) : (index + by + ids.length) % ids.length;
    setActive(ids.at(next) ?? null);
  }

  render(
    () => (
      <App
        view={{ ...view, options: options() }}
        hidden={hidden()}
        activeId={activeId()}
        canFill={canProveVisibility()}
        listboxId={LISTBOX}
      />
    ),
    root,
  );
  const gate = createGate({
    surface: document.documentElement,
    optionAt,
    onActivate: (optionId, via) => session.activate({ optionId, via }),
    onHandoff: session.handoff,
    onLocal(optionId) {
      if (optionId !== SHOW_ALL) return false;
      setAll(true);
      setActive(null);
      return true;
    },
  });

  function press(key: "ArrowDown" | "ArrowUp" | "Enter"): void {
    gate.attend();
    const active = activeId();
    if (key !== "Enter") move(key === "ArrowDown" ? 1 : -1);
    else if (active !== null) gate.confirm(active);
  }
  session.listen({
    key: press,
    filter(text) {
      setTyped(text);
      setActive(null);
    },
    around: (message: ToFrame) => gate[message](),
  });

  // Only in accessible mode does this document have the focus and see keys itself.
  addEventListener("focus", () => document.getElementById(LISTBOX)?.focus());
  addEventListener("keydown", (event) => {
    if (!event.isTrusted) return;
    const { key } = event;
    if (key === "Escape" || key === "Tab") session.tell({ leave: true });
    else if (key === "ArrowDown" || key === "ArrowUp" || (key === "Enter" && !event.repeat)) {
      press(key);
    } else return;
    event.preventDefault();
  });
}

// A page can embed this document. It stays empty until the background accepts a menu token.
const root = document.getElementById("app");
if (root) connect((session) => start(root, session));
