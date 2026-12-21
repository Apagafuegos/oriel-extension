import { render } from "solid-js/web";
import { browser } from "wxt/browser";
import type { ConfirmQuestion, Payload, Reply } from "@/src/protocol/messages.ts";
import { App } from "./App.tsx";
import "./style.css";

// A window of the extension. Web pages cannot open or embed it.

const id = location.hash.slice(1);
const ask = <T extends "confirm/claim" | "confirm/answer">(type: T, payload: Payload<T>) =>
  browser.runtime.sendMessage({ v: 1, id: "q", type, payload });

const root = document.getElementById("app");
if (root) {
  const reply: Reply<ConfirmQuestion> = await ask("confirm/claim", { id });
  const question = reply.ok ? reply.payload : null;
  // The background closes this window as soon as it has the answer.
  const answer = (allow: boolean) => void ask("confirm/answer", { id, allow });
  render(() => <App question={question} onAnswer={answer} />, root);
  document.querySelector<HTMLElement>("[autofocus]")?.focus();
  addEventListener("keydown", (event) => {
    if (event.key === "Escape") answer(false);
  });
}
