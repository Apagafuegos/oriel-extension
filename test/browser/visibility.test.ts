import { describe, expect, it } from "vitest";
import { checkGate, isRendered } from "@/src/engine/visibility.ts";
import { $, render } from "./support/page.ts";

/** Tests run in a frame of the test runner, which the frame check would measure. */
const gate = (selector = "#p") => checkGate($(selector), async () => true);
const FIELD = '<input id="p" type="password">';

describe("fields that the user can see", () => {
  it.each([
    ["a plain field", FIELD],
    ["slightly transparent", `<div style="opacity:.5">${FIELD}</div>`],
    ["below the fold", `<div style="height:3000px"></div>${FIELD}<div style="height:900px"></div>`],
    ["right of the fold", `<div style="width:4000px;padding-left:3000px">${FIELD}</div>`],
    [
      "scrolled away in a list",
      `<div style="height:100px;overflow:auto"><div style="height:900px"></div>${FIELD}</div>`,
    ],
    [
      "in a scroller below the fold",
      `<div style="height:2000px"></div><div style="height:90px;overflow:auto"><div style="height:900px"></div>${FIELD}</div>`,
    ],
    [
      "inside rounded clipping",
      `<div style="overflow:hidden;border-radius:8px;width:300px">${FIELD}</div>`,
    ],
    [
      "with a rounded clip path",
      `<div style="clip-path:inset(0 round 6px);width:300px">${FIELD}</div>`,
    ],
    [
      "in a scaled dialog",
      `<div style="position:fixed;top:50px;left:50px;transform:scale(.9)">${FIELD}</div>`,
    ],
    [
      "in a fixed dialog under a clipping parent",
      `<div style="height:0;overflow:hidden"><div style="position:fixed;top:10px;left:10px">${FIELD}</div></div>`,
    ],
    [
      "positioned outside a clipping parent",
      `<div style="height:0;overflow:hidden"><div style="position:absolute;top:200px">${FIELD}</div></div>`,
    ],
    [
      "under its own floating label",
      `<div style="position:relative;width:200px">${FIELD}<label for="p" style="position:absolute;inset:0">Password</label></div>`,
    ],
    [
      "with a reveal button",
      `<div style="position:relative;width:200px"><input id="p" type="password" style="width:200px"><button style="position:absolute;right:0;top:0;width:30px">x</button></div>`,
    ],
    [
      "right to left",
      `<div dir="rtl" style="width:300px;height:60px;overflow:auto"><div style="width:900px"><input id="p" style="margin-right:600px"></div></div>`,
    ],
  ])("%s", async (_, html) => {
    render(html);
    expect(isRendered($("#p"))).toBe(true);
    expect(await gate()).toBeNull();
  });

  it("allows a dialog on a page that cannot scroll", async () => {
    render(`<div style="height:3000px"></div><div style="position:fixed;inset:0;overflow:auto">
      <div style="height:1500px"></div>${FIELD}</div>`);
    document.body.style.overflow = "hidden";
    expect(await gate()).toBeNull();
  });
});

describe("fields that the user cannot see", () => {
  it.each([
    ["no opacity", `<div style="opacity:0">${FIELD}</div>`],
    [
      "opacity multiplied to nearly nothing",
      `<div style="opacity:.3"><div style="opacity:.3">${FIELD}</div></div>`,
    ],
    ["an opacity filter", `<div style="filter:opacity(5%)">${FIELD}</div>`],
    ["a strong blur", `<div style="filter:blur(20px)">${FIELD}</div>`],
    ["not displayed", `<div style="display:none">${FIELD}</div>`],
    ["visibility", `<div style="visibility:hidden">${FIELD}</div>`],
    ["hidden content", `<div style="content-visibility:hidden">${FIELD}</div>`],
    ["left of the page", `<div style="position:absolute;left:-9999px">${FIELD}</div>`],
    ["above the page", `<div style="position:absolute;top:-500px">${FIELD}</div>`],
    ["fixed below the window", `<div style="position:fixed;top:200vh">${FIELD}</div>`],
    ["fixed right of the window", `<div style="position:fixed;left:200vw">${FIELD}</div>`],
    ["moved away by a transform", `<div style="transform:translateX(-5000px)">${FIELD}</div>`],
    ["one pixel", '<input id="p" style="width:1px;height:1px;padding:0;border:0">'],
    ["scaled to a pixel", `<div style="transform:scale(.01)">${FIELD}</div>`],
    [
      "a pixel-sized clipping parent",
      `<div style="width:1px;height:1px;overflow:hidden">${FIELD}</div>`,
    ],
    [
      "pushed out of a clipping parent",
      `<div style="width:200px;height:20px;overflow:hidden"><div style="height:50px"></div>${FIELD}</div>`,
    ],
    [
      "left of a scroller's start",
      `<div style="width:300px;overflow:auto;position:relative"><div style="position:absolute;left:-400px">${FIELD}</div><p>x</p></div>`,
    ],
    ["a legacy clip", `<div style="position:absolute;clip:rect(0,0,0,0)">${FIELD}</div>`],
    ["a clip path", `<div style="clip-path:inset(50%)">${FIELD}</div>`],
    ["a clip path on the field", '<input id="p" style="clip-path:circle(2px)">'],
    ["a mask", `<div style="mask-image:linear-gradient(transparent,transparent)">${FIELD}</div>`],
    [
      "an opaque cover",
      `<div style="position:relative;width:300px">${FIELD}<div style="position:absolute;inset:0;background:#fff"></div></div>`,
    ],
    [
      "a cover in the top layer",
      `${FIELD}<div style="position:fixed;inset:0;background:#fff;z-index:99"></div>`,
    ],
    [
      "behind the page",
      `<div style="background:#fff;position:relative;z-index:0"><div style="position:relative;z-index:-1">${FIELD}</div><div style="position:absolute;inset:0;background:#fff"></div></div>`,
    ],
    [
      "a transparent slot",
      `<x-a><template shadowrootmode="open"><div style="opacity:0"><slot></slot></div></template>${FIELD}</x-a>`,
    ],
    ["no slot at all", `<x-a><template shadowrootmode="open"><p>x</p></template>${FIELD}</x-a>`],
    [
      "a transparent host",
      `<x-a id="h" style="opacity:0"><template shadowrootmode="open">${FIELD}</template></x-a>`,
      "#h >>> #p",
    ],
  ])("%s", async (_, html, selector = "#p") => {
    render(html);
    expect(await gate(selector)).toBe("NotVisible");
  });

  it("notices a cover that appears when the page scrolls", async () => {
    render(`<div style="height:3000px"></div><div style="position:relative">${FIELD}
      <div id="cover" hidden style="position:absolute;inset:0;background:#fff"></div></div>
      <div style="height:900px"></div>`);
    addEventListener("scroll", () => $<HTMLElement>("#cover").removeAttribute("hidden"), {
      once: true,
    });
    expect(await gate()).toBe("NotVisible");
  });
});

it("names the reason when the field itself refuses input", async () => {
  render('<input id="d" disabled><input id="r" readonly><input id="g">');
  const gone = $("#g");
  gone.remove();
  expect(await gate("#d")).toBe("Disabled");
  expect(await gate("#r")).toBe("ReadOnly");
  expect(await checkGate(gone)).toBe("FieldGone");
});

it("checks the frame last, and the field again after waiting for it", async () => {
  render(FIELD);
  expect(await checkGate($("#p"), async () => false)).toBe("NotVisible");
  const disabling = async (field: Element) => {
    (field as HTMLInputElement).disabled = true;
    return true;
  };
  expect(await checkGate($("#p"), disabling)).toBe("Disabled");
});
