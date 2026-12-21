import { browser } from "wxt/browser";

const option = document.createElement("div");
option.textContent = "shop.pk.test jane";
option.style.cssText = "position:fixed;inset:0;background:#fff;color:#000";
option.addEventListener("pointerup", () => void browser.runtime.sendMessage("choose"));
document.body.append(option);
