import { createGate } from "../../entrypoints/menu/gate.ts";

// PROTOTYPE, see page.ts. The menu document. The gate of the product runs here without proof of
// visibility, so its choice only starts the last check on the page side.

export type ToPrototype = "moved" | "tampered";
export type FromPrototype = "entered" | "chosen";

addEventListener("message", ({ ports: [line] }) => {
  if (line === undefined) return;
  const option = document.createElement("div");
  option.textContent = "shop.pk.test jane";
  option.dataset["option"] = "a";
  option.style.cssText = "position:fixed;inset:0;background:#fff;color:#000";
  document.body.append(option);
  const tell = (message: FromPrototype) => line.postMessage(message);
  const gate = createGate({
    surface: option,
    optionAt: () => "a",
    onActivate: () => {},
    onHandoff: () => tell("chosen"),
  });
  line.onmessage = ({ data }: MessageEvent<ToPrototype>) => gate[data]();
  document.documentElement.addEventListener("pointerenter", () => tell("entered"));
});
