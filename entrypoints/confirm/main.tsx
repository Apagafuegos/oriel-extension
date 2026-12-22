import { createSignal, Show } from "solid-js";
import { render } from "solid-js/web";
import { browser } from "wxt/browser";
import { client } from "@/src/ui/client.ts";
import { loadTexts } from "@/src/ui/i18n.ts";
import { App } from "./App.tsx";
import { Passkey } from "./Passkey.tsx";
import "@/src/ui/base.css";
import "./style.css";

// A window of the extension. Web pages cannot open or embed it.

const id = location.hash.slice(1);
/** More often than the browser suspends an idle background, which would forget the question. */
const PING_MS = 20_000;

const root = document.getElementById("app");
if (root) {
  const claim = () => client.send("confirm/claim", { id }).catch(() => null);
  const [first] = await Promise.all([claim(), loadTexts(browser.i18n.getUILanguage())]);
  const [question, setQuestion] = createSignal(first);
  setInterval(() => {
    void claim().then((it) => {
      if (it === null) setQuestion(null);
    });
  }, PING_MS);
  const passkey = () => {
    const it = question();
    return it && "passkey" in it ? it : null;
  };
  // The background closes this window as soon as it has the answer.
  const answer = (allow: boolean) =>
    void client.send("confirm/answer", { id, allow }).catch(() => setQuestion(null));
  render(
    () => (
      <Show
        when={passkey()}
        fallback={
          <App
            question={question()}
            onAnswer={answer}
            onPassword={(password) => client.send("confirm/prove", { id, password })}
          />
        }
      >
        {(it) => (
          <main class="question">
            <Passkey id={id} question={it()} send={client.send} onGone={() => setQuestion(null)} />
          </main>
        )}
      </Show>
    ),
    root,
  );
  document.querySelector<HTMLElement>("[autofocus]")?.focus();
  addEventListener("keydown", (event) => {
    if (event.key === "Escape") answer(false);
  });
}
