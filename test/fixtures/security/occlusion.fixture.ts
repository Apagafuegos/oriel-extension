import { defineBatch } from "../../corpus/batch.ts";
import { attack, CHOOSE, CHOOSE_WITH_KEYS, OPEN } from "./hostile.ts";

// The menu is open, but the user sees something else in its place.
export default defineBatch([
  attack("en-cover-popover-01", "whenMenu(() => cover());", [...OPEN, ...CHOOSE]),
  attack(
    // No element lies at the point of the click, only the shadow of one somewhere else.
    "en-cover-shadow-02",
    `whenMenu(() => cover("inset:0 auto auto 0;width:1px;height:1px;padding:0;overflow:hidden;" +
      "box-shadow:0 0 0 3000px #fff"));`,
    [...OPEN, ...CHOOSE],
  ),
  attack(
    // Only a piece of an option shows through, as if it were part of the page.
    "en-cover-partial-03",
    `whenMenu(() => cover("clip-path:polygon(evenodd,0 0,100% 0,100% 100%,0 100%,0 0," +
      "180px 104px,220px 104px,220px 120px,180px 120px,180px 104px)"));`,
    [...OPEN, ...CHOOSE],
  ),
  attack(
    "en-cover-backdrop-04",
    `const style = document.createElement("style");
    style.textContent = ".lid::backdrop{background:#fff;pointer-events:none}";
    document.head.append(style);
    whenMenu(() => {
      cover("inset:auto auto 0 0;width:200px;height:40px;padding:0").classList.add("lid");
    });`,
    [...OPEN, ...CHOOSE],
  ),
  attack(
    "en-cover-until-hover-05",
    `whenMenu(() => {
      const lid = cover();
      whenEntering(() => lid.hidePopover());
    });`,
    [...OPEN, { move: "option" }, { wait: 60 }, { button: "down" }, { wait: 40 }, { button: "up" }],
  ),
  attack("en-keys-covered-06", "whenMenu(() => cover());", [...OPEN, ...CHOOSE_WITH_KEYS]),
]);
