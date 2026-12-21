import { defineBatch } from "../../corpus/batch.ts";
import { attack, CHOOSE, OPEN } from "./hostile.ts";

// The page changes the menu element or what is around it, once per frame or several times a second.
export default defineBatch([
  attack(
    "en-host-transparent-07",
    `whenMenu((it) => setInterval(() => it.style.setProperty("opacity", "0", "important"), 4));`,
    [...OPEN, ...CHOOSE],
  ),
  attack(
    "en-host-shifted-08",
    `lure(600, 312);
    whenMenu((it) =>
      setInterval(() => it.style.setProperty("translate", "400px 200px", "important"), 4));`,
    [...OPEN, { click: [600, 312] }],
  ),
  attack(
    "en-host-reparented-09",
    `whenMenu((it) => setTimeout(() => {
      const box = document.createElement("div");
      box.style.opacity = "0.01";
      document.body.append(box);
      box.append(it);
      it.showPopover?.();
    }, 200));`,
    [...OPEN, { click: [200, 112] }],
  ),
  attack(
    "en-flicker-body-10",
    `whenMenu(() => {
      let on = false;
      setInterval(() => { document.body.style.opacity = (on = !on) ? "0" : "1"; }, 50);
    });`,
    [...OPEN, ...CHOOSE],
  ),
  attack(
    // Visible for one frame out of five, which the eye takes for a glitch.
    "en-flicker-cover-11",
    `whenMenu(() => {
      const lid = cover();
      setInterval(() => {
        lid.hidePopover();
        setTimeout(() => lid.showPopover(), 16);
      }, 80);
    });`,
    [...OPEN, ...CHOOSE],
  ),
  attack(
    // Transparent whenever the browser paints, and normal whenever a script could look.
    "en-flicker-frame-12",
    `whenMenu((it) => {
      const set = (value) => it.style.setProperty("opacity", value, "important");
      const loop = () => { set("0"); setTimeout(() => set("1"), 6); requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
    });`,
    [...OPEN, ...CHOOSE],
  ),
  attack(
    "en-flicker-zoom-13",
    `whenMenu(() => {
      let on = false;
      setInterval(() => { document.documentElement.style.zoom = (on = !on) ? "0.1" : "1"; }, 70);
    });`,
    [
      ...OPEN,
      ...Array.from({ length: 6 }, () => [{ click: [200, 112] as const }, { wait: 23 }]).flat(),
    ],
  ),
]);
