import { defineBatch } from "../../corpus/batch.ts";
import { attack, OPEN } from "./hostile.ts";

const QUICK_CLICK = [{ button: "down" }, { wait: 40 }, { button: "up" }] as const;

// The menu is visible, but it gets under a pointer that was about to press something else.
export default defineBatch([
  attack(
    "en-double-click-14",
    `const button = lure(200, 112);
    button.addEventListener("click", () => { button.remove(); user.focus(); });`,
    [{ click: "#lure" }, { menu: true }, { wait: 120 }, ...QUICK_CLICK],
  ),
  attack(
    "en-field-jumps-15",
    `const button = lure(600, 412);
    button.addEventListener("pointerover", () => setTimeout(() => {
      document.querySelector("form").style.translate = "400px 300px";
      button.remove();
    }, 60));`,
    [...OPEN, { move: "#lure" }, { wait: 120 }, ...QUICK_CLICK],
  ),
  attack(
    "en-frame-jumps-16",
    `const button = lure(600, 432);
    button.addEventListener("pointerover", () => setTimeout(() => {
      document.querySelector("#frame").style.translate = "400px 300px";
      button.remove();
    }, 60));`,
    [
      ...[{ click: [100, 92] } as const, { menu: true } as const, { wait: 450 }],
      ...[{ move: "#lure" } as const, { wait: 120 }, ...QUICK_CLICK],
    ],
    {
      outerPage: `<iframe id="frame" src="/form" style="position:absolute;left:0;top:20px;
        width:760px;height:320px;border:0"></iframe>`,
    },
  ),
  attack(
    "en-drag-release-17",
    `const bar = lure(600, 400);
    bar.textContent = "Slide to continue";
    bar.addEventListener("pointerdown", (event) => event.preventDefault());`,
    [
      ...[...OPEN, { move: "#lure" } as const, { button: "down" } as const, { wait: 40 }],
      ...[{ move: "option" } as const, { wait: 40 }, { button: "up" } as const],
    ],
  ),
  attack(
    // The menu slides away under the pressed button and comes back before the release.
    "en-press-jumps-18",
    `whenEntering(() => {
      const form = document.querySelector("form");
      setTimeout(() => { form.style.translate = "0 100px"; }, 60);
      setTimeout(() => { form.style.translate = ""; }, 120);
    });`,
    [...OPEN, { move: "option" }, { button: "down" }, { wait: 200 }, { button: "up" }],
  ),
]);
