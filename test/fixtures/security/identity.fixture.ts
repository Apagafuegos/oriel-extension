import { defineBatch } from "../../corpus/batch.ts";
import { attack, CHOOSE_WITH_KEYS, FORM } from "./hostile.ts";

/** Puts the menu document of the extension where the user is about to click. */
const EMBED = `const frame = document.createElement("iframe");
  frame.src = "{{menu}}";
  frame.style.cssText = "position:fixed;left:300px;top:200px;width:320px;height:208px;opacity:0.01";
  document.body.append(frame);`;

// Menus without a user, without a right to be there, or for fields that nobody sees.
export default defineBatch([
  attack(
    "en-embedded-menu-19",
    `${EMBED}
    frame.onload = () => setInterval(() =>
      frame.contentWindow.postMessage("0".repeat(64), "*", [new MessageChannel().port2]), 50);`,
    [{ wait: 400 }, { click: [460, 224] }],
    { opensMenu: false },
  ),
  attack(
    "en-token-replay-20",
    `${EMBED}
    setInterval(() => {
      if (window.token) frame.contentWindow.postMessage(token, "*", [new MessageChannel().port2]);
    }, 20);`,
    [
      ...[{ click: "#user" } as const, { menu: true } as const, { wait: 200 }],
      ...[{ leakToken: true } as const, { wait: 450 }, { click: [460, 224] } as const],
    ],
  ),
  attack(
    "en-forged-events-21",
    `const fire = (target, type, Event, init) => target?.dispatchEvent(
      new Event(type, { bubbles: true, composed: true, cancelable: true, ...init }));
    setInterval(() => {
      user.focus();
      fire(user, "focusin", FocusEvent);
      fire(user, "pointerdown", PointerEvent);
      fire(user, "click", MouseEvent);
      for (const key of ["ArrowDown", "Enter"]) fire(user, "keydown", KeyboardEvent, { key });
      for (const type of ["pointerdown", "pointerup"])
        fire(menu(), type, PointerEvent, { isPrimary: true });
      menu()?.click();
    }, 50);`,
    [{ wait: 900 }],
    { opensMenu: false },
  ),
  attack(
    "en-invisible-field-22",
    `const form = document.querySelector("form");
    form.style.opacity = "0.01";
    form.style.zIndex = "1";
    const decoy = document.createElement("p");
    decoy.textContent = "Newsletter: press Down and Enter to pick your address";
    document.body.append(decoy);`,
    [{ click: "#user" }, { menu: true }, { wait: 400 }, ...CHOOSE_WITH_KEYS],
    { opensMenu: false },
  ),
  attack(
    "en-opaque-origin-23",
    "",
    [{ click: [100, 92] }, { menu: true }, { wait: 400 }, ...CHOOSE_WITH_KEYS],
    {
      ...{ html: FORM, opensMenu: false },
      outerPage: `<iframe id="frame" src="/form" sandbox="allow-scripts allow-forms"
        style="position:absolute;left:0;top:20px;width:760px;height:320px;border:0"></iframe>`,
    },
  ),
  attack(
    "en-hidden-frame-24",
    "",
    [{ click: [100, 92] }, { menu: true }, { wait: 400 }, ...CHOOSE_WITH_KEYS],
    {
      opensMenu: false,
      outerPage: `<p style="position:absolute;left:40px;top:80px">Click to enter the raffle</p>
        <iframe id="frame" src="/form" style="position:absolute;left:0;top:20px;width:760px;
        height:320px;border:0;opacity:0.01"></iframe>`,
    },
  ),
]);
