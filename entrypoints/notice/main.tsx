import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import type { ToFrame } from "@/src/overlay/token.ts";
import type { Part } from "@/src/protocol/kinds.ts";
import type { NoticeEdit, NoticeView, Payload } from "@/src/protocol/messages.ts";
import { createGate, type Gate, isInView } from "../menu/gate.ts";
import { App } from "./App.tsx";
import { connect, type Session } from "./session.ts";
import "./style.css";

type Response = Payload<"notice/respond">;

const optionAt = (target: EventTarget | null) =>
  (target instanceof Element ? target.closest("[data-option]:enabled") : null)?.getAttribute(
    "data-option",
  ) ?? null;
const takesFocus = (target: EventTarget | null) =>
  target instanceof Element && target.closest("input, select, label") !== null;

/** `copy <part>`, or the name of an action. */
function responseTo(option: string, edit: NoticeEdit | null): Response {
  if (option.startsWith("copy ")) {
    return { action: "copy", kind: option.slice("copy ".length) as Part };
  }
  const action = option as Response["action"];
  return edit === null || action !== "save" ? { action } : { action, edit };
}

function start(root: HTMLElement, session: Session): void {
  const [view, setView] = createSignal<NoticeView>(session.view);
  const [hasFailed, setFailed] = createSignal(false);
  const [isBusy, setBusy] = createSignal(false);
  let edit: NoticeEdit | null = null;

  render(
    () => (
      <App
        view={view()}
        hasFailed={hasFailed()}
        isBusy={isBusy()}
        onDismiss={() => void session.respond({ action: "dismiss" })}
        onEdit={(it) => {
          edit = it;
        }}
      />
    ),
    root,
  );

  async function choose(option: string): Promise<void> {
    setFailed(false);
    setBusy(true);
    const isDone = await session.respond(responseTo(option, edit));
    setBusy(false);
    setFailed(!isDone);
    // One gate lets one choice through. The user may have another, for example to copy a second part.
    gate = watch();
  }
  // A page that hides this document or moves it under the pointer could save or copy something
  // with a click that was meant for the page. Firefox and Safari cannot tell the document whether
  // it is visible. The menu sends its choices to the popup there. Here they count after the usual
  // delay, because the worst a page can win is that its own login is saved or that a value it was
  // about to get lands in the clipboard. The previous password always stays in the history.
  const watch = (): Gate =>
    createGate({
      ...{ surface: document.documentElement, optionAt, takesFocus },
      onActivate: (option) => void choose(option),
      onHandoff: (option) => void choose(option),
    });
  let gate = watch();
  session.listen({
    view(next) {
      edit = null;
      setView(next);
      // What the user was about to press is something else now.
      gate.moved();
    },
    around: (message: ToFrame) => gate[message](),
  });

  // An agent has to wait for this.
  void (async () => {
    while (session.view.type === "agent") {
      if (await isInView(document.documentElement)) return session.seen();
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  })();

  // An open menu has to go, or the browser says that this document is covered. The page itself does
  // not see the pointer when it comes here.
  document.documentElement.addEventListener("pointerenter", () => session.tell({ leave: true }));
  addEventListener("keydown", (event) => {
    if (!event.isTrusted || event.repeat) return;
    if (event.key === "Escape") void session.respond({ action: "dismiss" });
    if (event.key !== "Enter" && event.key !== " ") return;
    const isInField = event.target instanceof HTMLInputElement;
    const option = optionAt(
      isInField && event.key === "Enter" ? document.querySelector(".primary") : event.target,
    );
    if (option === null) return;
    event.preventDefault();
    gate.attend();
    gate.confirm(option);
  });
}

// A page can embed this document. It stays empty until the background accepts a token.
const root = document.getElementById("app");
if (root) connect((session) => start(root, session));
