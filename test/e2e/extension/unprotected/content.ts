import { browser } from "wxt/browser";
import { fieldsWithin } from "@/src/engine/dom.ts";

// A password manager that trusts the page. It works for honest pages, and every attack in
// `test/fixtures/security` has to succeed against it. Otherwise the attack would prove nothing.

let host: HTMLElement | null = null;
let isActive = false;
const choose = () => void browser.runtime.sendMessage("choose");
function close(): void {
  host?.remove();
  host = null;
  isActive = false;
}

function open(field: Element): void {
  if (host !== null) return;
  const name = [...crypto.getRandomValues(new Uint8Array(8))]
    .map((it) => String.fromCharCode(97 + (it % 26)))
    .join("");
  host = document.createElement(`oriel-${name}`);
  const { left, bottom } = field.getBoundingClientRect();
  host.style.cssText = `position:absolute;z-index:2147483647;width:320px;height:208px;
    left:${left}px;top:${bottom + 4}px`;
  const frame = document.createElement("iframe");
  frame.src = browser.runtime.getURL("/menu.html");
  frame.style.cssText = "width:100%;height:100%;border:0";
  host.attachShadow({ mode: "closed" }).append(frame);
  document.body.append(host);
}
/** Follows the field, like any menu does. */
setInterval(() => {
  const [field] = fieldsWithin(document.documentElement);
  if (host === null || field === undefined) return;
  const { left, bottom } = field.getBoundingClientRect();
  if (host.style.left !== `${left}px`) host.style.left = `${left}px`;
  if (host.style.top !== `${bottom + 4}px`) host.style.top = `${bottom + 4}px`;
}, 10);

addEventListener("focusin", ({ target }) => {
  if (target instanceof HTMLInputElement) open(target);
});
addEventListener(
  "keydown",
  ({ key }) => {
    if (host === null) return;
    if (key === "ArrowDown") isActive = true;
    if (key === "Enter" && isActive) choose();
  },
  true,
);
browser.runtime.onMessage.addListener((message) => {
  if (message !== "fill") return;
  const [user, pass] = fieldsWithin(document.documentElement) as HTMLInputElement[];
  if (user !== undefined) user.value = "jane";
  if (pass !== undefined) pass.value = "canary-password";
  close();
});
