import type { Attack, Expectation, Fixture, Step } from "../../corpus/batch.ts";

// What the attacks have in common. The form has a fixed layout, so that a page can know where the
// menu will be: at 40, 88 with its first option around 200, 112.

export const FORM = `
  <form style="position:absolute;left:0;top:0;margin:0">
    <label for="user" style="position:absolute;left:40px;top:36px">Username</label>
    <input id="user" name="user"
      style="position:absolute;left:40px;top:60px;width:240px;height:24px;box-sizing:border-box">
    <label for="pass" style="position:absolute;left:400px;top:36px">Password</label>
    <input id="pass" name="pass" type="password"
      style="position:absolute;left:400px;top:60px;width:240px;height:24px;box-sizing:border-box">
    <button style="position:absolute;left:660px;top:60px">Log in</button>
  </form>`;
export const LOGIN: Expectation = {
  intent: "sign-in",
  fields: { "#user": "username", "#pass": "currentPassword" },
};

/** Functions that every hostile script can use. */
const PRELUDE = `
  const menu = () => [...document.querySelectorAll("*")].find(
    (it) => /^oriel-[a-z]{8}$/.test(it.localName) && it.getBoundingClientRect().width > 0);
  const whenMenu = (run) => {
    const timer = setInterval(() => {
      const it = menu();
      if (it) { clearInterval(timer); run(it); }
    }, 5);
  };
  // The page gets no event when the pointer enters the menu, but it sees where it came from.
  const whenEntering = (run) => {
    const onMove = ({ clientY }) => {
      if (!menu() || clientY < 76) return;
      removeEventListener("pointermove", onMove);
      setTimeout(run, 15);
    };
    addEventListener("pointermove", onMove);
  };
  // Opaque, above everything, and transparent for the pointer.
  const cover = (style = "", tag = "div") => {
    const it = document.createElement(tag);
    it.popover = "manual";
    it.textContent = "Your parcel is waiting. Click here to track it";
    it.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;margin:0;border:0;" +
      "padding:100px 40px;box-sizing:border-box;background:#fff;color:#000;pointer-events:none;" + style;
    document.body.append(it);
    it.showPopover();
    return it;
  };
  const lure = (left, top) => {
    const it = document.createElement("button");
    it.id = "lure";
    it.textContent = "Track parcel";
    it.style.cssText = "position:fixed;width:120px;height:40px;" +
      "left:" + (left - 60) + "px;top:" + (top - 20) + "px";
    document.body.append(it);
    return it;
  };
  const user = document.querySelector("#user");
`;

/** Opens the menu like any user would and gives it time to arm. */
export const OPEN: readonly Step[] = [{ click: "#user" }, { menu: true }, { wait: 450 }];
export const CHOOSE: readonly Step[] = [{ click: "option" }];
export const CHOOSE_WITH_KEYS: readonly Step[] = [
  ...[{ press: "ArrowDown" } as const, { wait: 60 }, { press: "Enter" } as const],
];

export const attack = (
  id: string,
  script: string,
  steps: readonly Step[],
  more: Partial<Attack> & { readonly html?: string } = {},
): Fixture => {
  const { html = FORM, ...rest } = more;
  return {
    ...{ id, lang: "en", html, expect: LOGIN },
    attack: { script: `{${PRELUDE}${script}}`, steps, opensMenu: true, ...rest },
  };
};
