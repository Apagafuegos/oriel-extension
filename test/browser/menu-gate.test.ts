import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands } from "vitest/browser";
import {
  ARM_MS,
  canProveVisibility,
  createGate,
  type Gate,
  LOCK_MS,
} from "@/entrypoints/menu/gate.ts";
import { $, render } from "./support/page.ts";

declare module "vitest/browser" {
  interface BrowserCommands {
    mouse(action: "move" | "down" | "up", x?: number, y?: number): Promise<void>;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Enough for a proof to come in, and for nothing to happen where nothing should. */
const SETTLE = ARM_MS + 150;
const FIRST = [100, 25] as const;
const SECOND = [100, 75] as const;

let gate: Gate;
let chosen: string[];

beforeEach(async () => {
  chosen = [];
  await commands.mouse("move", 900, 600);
  render(`<div id="menu" style="position:fixed;left:0;top:0;width:300px;height:100px;background:#fff">
    <div data-option="a" style="height:50px">First</div>
    <div data-option="b" style="height:50px">Second</div></div>`);
  gate = createGate({
    surface: $("#menu"),
    optionAt: (target) =>
      (target as Element).closest?.("[data-option]")?.getAttribute("data-option") ?? null,
    onActivate: (option, via) => chosen.push(`${via} ${option}`),
    onHandoff: (option) => chosen.push(`popup ${option}`),
    onLocal: (option) => option === "more" && chosen.push("more") > 0,
  });
});
afterEach(async () => {
  gate.stop();
  await commands.mouse("up");
});

async function click([x, y]: readonly [number, number]): Promise<void> {
  await commands.mouse("move", x, y);
  await commands.mouse("down");
  await commands.mouse("up");
}
/** Hides the menu from the user but not from the pointer. */
function cover(): HTMLElement {
  const lid = document.createElement("div");
  lid.style.cssText = "position:fixed;inset:0;z-index:9;background:#fff;pointer-events:none";
  document.body.append(lid);
  return lid;
}

// Chromium proves visibility to the frame. Firefox does not, so a choice goes to the popup there.
describe.skipIf(!canProveVisibility())("menu-gate with proof of visibility", () => {
  it("lets a click through after the menu was visible for a while, and only once", async () => {
    await sleep(SETTLE);
    await click(FIRST);
    await click(SECOND);
    await sleep(SETTLE);
    expect(chosen).toEqual(["pointer a"]);
  });

  it("stays open after a choice that only shows more, and waits again before the next", async () => {
    $("[data-option=a]").setAttribute("data-option", "more");
    await sleep(SETTLE);
    await click(FIRST);
    await vi.waitFor(() => expect(chosen).toEqual(["more"]));
    $("[data-option=more]").setAttribute("data-option", "a");
    await click(FIRST);
    await sleep(SETTLE);
    expect(chosen).toEqual(["more"]);
    await click(FIRST);
    await vi.waitFor(() => expect(chosen).toEqual(["more", "pointer a"]));
  });

  it("ignores a click right after the menu appeared", async () => {
    await click(FIRST);
    await sleep(SETTLE);
    expect(chosen).toEqual([]);
  });

  it("ignores a press that begins or ends somewhere else", async () => {
    await sleep(SETTLE);
    await commands.mouse("move", ...FIRST);
    await commands.mouse("down");
    await commands.mouse("move", ...SECOND);
    await commands.mouse("up");
    await commands.mouse("move", 800, 500);
    await commands.mouse("down");
    await commands.mouse("move", ...FIRST);
    await commands.mouse("up");
    await sleep(SETTLE);
    expect(chosen).toEqual([]);
  });

  it("ignores everything while something covers the menu", async () => {
    await sleep(SETTLE);
    cover();
    await sleep(150);
    await click(FIRST);
    gate.confirm("a");
    await sleep(SETTLE);
    expect(chosen).toEqual([]);
  });

  it("ignores a press during which the menu was covered for a moment", async () => {
    await sleep(SETTLE);
    await commands.mouse("move", ...FIRST);
    await sleep(50);
    await commands.mouse("down");
    const lid = cover();
    await sleep(60);
    lid.remove();
    await commands.mouse("up");
    await sleep(SETTLE);
    expect(chosen).toEqual([]);
  });

  it("does not trust a menu that something covers between two looks of the browser", async () => {
    let isOn = true;
    const blink = async () => {
      while (isOn) {
        const lid = cover();
        await sleep(80);
        lid.remove();
        await sleep(20);
      }
    };
    void blink();
    for (let round = 0; round < 5; round++) {
      await sleep(SETTLE);
      await click(FIRST);
    }
    isOn = false;
    expect(chosen).toEqual([]);
  });

  it.each([
    ["moved", ARM_MS],
    ["tampered", LOCK_MS],
  ] as const)("starts to count again when the menu was %s", async (what, delay) => {
    await sleep(SETTLE);
    gate[what]();
    await sleep(delay - 150);
    await click(FIRST);
    await sleep(100);
    expect(chosen).toEqual([]);
    await sleep(SETTLE);
    await click(SECOND);
    await expect.poll(() => chosen).toEqual(["pointer b"]);
  });

  it("wants to see a pointer come in", async () => {
    $("#menu").style.top = "300px";
    await commands.mouse("move", ...FIRST);
    await sleep(SETTLE);
    // The frame of the product moves. Here the pointer leaves and the event of its way in is lost.
    document.documentElement.dispatchEvent(new PointerEvent("pointerleave"));
    $("#menu").style.top = "0";
    await commands.mouse("down");
    await commands.mouse("up");
    await sleep(SETTLE);
    expect(chosen).toEqual([]);
  });

  it("accepts the keyboard under the same conditions", async () => {
    gate.confirm("a");
    await sleep(SETTLE);
    expect(chosen).toEqual([]);
    gate.confirm("b");
    await expect.poll(() => chosen).toEqual(["keyboard b"]);
  });

  it("ignores events that a script made", async () => {
    await sleep(SETTLE);
    const init = { bubbles: true, isPrimary: true, pointerId: 1, button: 0 };
    for (const type of ["pointerdown", "pointerup", "click"]) {
      $("[data-option=a]").dispatchEvent(new PointerEvent(type, init));
    }
    await sleep(SETTLE);
    expect(chosen).toEqual([]);
  });
});

describe.skipIf(canProveVisibility())("menu-gate without proof of visibility", () => {
  it("fills nothing and hands the choice to the popup", async () => {
    // A slow machine needs longer for the click than the gate waits, so its clock stands still.
    const clock = vi.spyOn(performance, "now").mockReturnValue(performance.now());
    gate.moved();
    await click(FIRST);
    expect(chosen).toEqual([]);
    clock.mockRestore();
    await sleep(SETTLE);
    await click(SECOND);
    await expect.poll(() => chosen).toEqual(["popup b"]);
  });

  it("does the same for the keyboard", async () => {
    await sleep(SETTLE);
    gate.confirm("a");
    await expect.poll(() => chosen).toEqual(["popup a"]);
  });
});
