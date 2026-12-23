import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cdp, server, userEvent } from "vitest/browser";
import { defaultClassifier } from "@/src/engine/classify.ts";
import { type Lifecycle, startLifecycle } from "@/src/engine/lifecycle.ts";
import { $, render } from "./support/page.ts";
import { trackResources } from "./support/resources.ts";

const LOGIN = `<form id="f"><label>Username <input id="a"></label>
  <label>Password <input id="p" type="password"></label><button type="button">Log in</button></form>`;
const ALWAYS = { observers: 0, timers: 0, listeners: 3 };

let resources: ReturnType<typeof trackResources>;
let lifecycle: Lifecycle;
let events: string[];
/** How often a form was read. */
let reads: number;
const idOf = (element: Element) => element.id || element.localName;

function start(): void {
  lifecycle = startLifecycle({
    classifier: () => {
      reads++;
      return defaultClassifier();
    },
    onFocused: ({ element, kind }) => events.push(`focused ${idOf(element)} ${kind}`),
    onChanged: ({ entries }) =>
      events.push(`changed ${entries.map(({ kind }) => kind ?? "-").join(" ")}`.trim()),
    onReleased: () => events.push("released"),
    onLikelyLogin: () => events.push("likely login"),
  });
}
const wait = (ms: number) =>
  new Promise((resolve) =>
    requestAnimationFrame(() => {
      const channel = new MessageChannel();
      const end = performance.now() + ms;
      // Not a timer, so that it neither counts as one nor is replaced by fake ones.
      channel.port1.onmessage = () => {
        if (performance.now() < end) channel.port2.postMessage(0);
        else {
          channel.port1.close();
          resolve(undefined);
        }
      };
      channel.port2.postMessage(0);
    }),
  );
/** For what has to happen but may take longer on a busy machine. */
async function lastEventIs(expected: string): Promise<void> {
  const end = performance.now() + 3000;
  while (events.at(-1) !== expected && performance.now() < end) await wait(20);
  expect(events.at(-1)).toBe(expected);
}

beforeEach(() => {
  events = [];
  reads = 0;
  resources = trackResources();
});
afterEach(() => {
  lifecycle.stop();
  expect(resources.counts()).toEqual({ observers: 0, timers: 0, listeners: 0 });
  resources.restore();
  vi.useRealTimers();
});
/** Counts the fake timers, so they have to be in place first. */
function useFakeTimers(options: Parameters<typeof vi.useFakeTimers>[0]): void {
  resources.restore();
  vi.useFakeTimers(options);
  resources = trackResources();
}

describe("while nothing is in use", () => {
  it("has three listeners and nothing else, whatever the page does", async () => {
    render(LOGIN);
    start();
    expect(events).toEqual(["likely login"]);
    const list = document.body.appendChild(document.createElement("ul"));
    for (let count = 0; count < 5000; count++) list.append(document.createElement("li"));
    await wait(100);
    expect(resources.counts()).toEqual(ALWAYS);
    expect(resources.work().busy).toBe(0);
    expect(events).toEqual(["likely login"]);
  });

  it("does not care about fields without a kind", async () => {
    render('<input id="s" type="search"><input id="x" name="foo">');
    start();
    $("#s").focus();
    $("#x").focus();
    await wait(20);
    expect(events).toEqual([]);
    expect(resources.counts()).toEqual(ALWAYS);
  });

  it("starts within a millisecond", () => {
    render(`${"<p>text</p>".repeat(3000)}${LOGIN}`);
    expect(document.body.offsetHeight).toBeGreaterThan(0);
    // Firefox has a clock of whole milliseconds, so one start alone would take 0 or 1.
    const starts = 20;
    const durations = Array.from({ length: 11 }, () => {
      const begin = performance.now();
      for (let count = 0; count < starts; count++) {
        start();
        lifecycle.stop();
      }
      return (performance.now() - begin) / starts;
    }).sort((a, b) => a - b);
    console.info(`start and stop: ${durations[5]?.toFixed(2)} ms`);
    expect(durations[5]).toBeLessThan(1);
  });

  it("ignores focus events that the page makes up", () => {
    render(LOGIN);
    start();
    $("#a").dispatchEvent(new FocusEvent("focusin", { bubbles: true, composed: true }));
    expect(lifecycle.form).toBeNull();
  });
});

describe("activation", () => {
  it("reports each field that gets focus and releases the form when focus leaves", async () => {
    render(`${LOGIN}<input id="other" name="foo">`);
    start();
    $("#a").focus();
    $("#p").focus();
    await wait(20);
    expect(resources.counts().observers).toBe(1);
    $("#other").focus();
    await wait(20);
    expect(events.slice(1)).toEqual([
      ...["focused a username", "focused p currentPassword", "released"],
    ]);
    expect(resources.counts()).toEqual(ALWAYS);
  });

  it("finds a field that had focus before the start", () => {
    render(LOGIN);
    $("#p").focus();
    start();
    expect(events).toEqual(["likely login", "focused p currentPassword"]);
  });

  it("switches between two forms", () => {
    render(`${LOGIN}<form><label>Email <input id="b"></label><button>Sign up</button></form>`);
    start();
    $("#a").focus();
    $("#b").focus();
    expect(events.slice(1)).toEqual(["focused a username", "released", "focused b email"]);
    expect(lifecycle.form?.intent).toBe("sign-up");
  });

  it("notices a field that is reached from a button in the same shadow root", async () => {
    render(`<x-a id="h"><template shadowrootmode="open"><button id="b">Open</button>
      <dialog id="d">${LOGIN}</dialog></template></x-a>`);
    start();
    $("#h >>> #b").addEventListener("click", () => $<HTMLDialogElement>("#h >>> #d").showModal());
    await userEvent.click($("#h >>> #b"));
    // `showModal` moves the focus itself, and the window hears of neither step.
    expect(events).toContain("focused a username");
    await userEvent.keyboard("{Tab}");
    expect(events.at(-1)).toBe("focused p currentPassword");
  });

  it("follows focus inside a shadow root, which the window does not see", async () => {
    render(`<x-a id="h"><template shadowrootmode="open">${LOGIN}</template></x-a>`);
    start();
    $("#h >>> #a").focus();
    $("#h >>> #p").focus();
    expect(events).toEqual(["focused a username", "focused p currentPassword"]);
    $("#h >>> #p").blur();
    await wait(20);
    expect(events.at(-1)).toBe("released");
  });

  it("stays while a menu is open, and while filling moves the focus", async () => {
    render(LOGIN);
    start();
    $("#a").focus();
    const releaseHold = lifecycle.hold();
    $("#a").blur();
    await wait(20);
    expect(lifecycle.form).not.toBeNull();
    const listen = lifecycle.ignoreFocus();
    $("#p").focus();
    $("#p").blur();
    listen();
    releaseHold();
    await wait(20);
    expect(events.slice(1)).toEqual(["focused a username"]);
  });
});

describe("changes of the page", () => {
  it("classifies a password that appears 2 seconds after the username was sent", async () => {
    render(`<div id="app"><label>Username <input id="a"></label>
      <button id="next" type="button">Next</button></div>`);
    start();
    await userEvent.type($("#a"), "jane");
    await userEvent.click($("#next"));
    await wait(2000);
    expect(lifecycle.form).not.toBeNull();
    const password = document.createElement("div");
    password.setHTMLUnsafe('<label>Password <input id="p" type="password"></label>');
    const begin = performance.now();
    let latency = 0;
    vi.spyOn(events, "push").mockImplementation((event) => {
      latency = performance.now() - begin;
      events[events.length] = event;
      return events.length;
    });
    $("#next").before(password);
    await wait(200);
    expect(events.at(-1)).toBe("changed username currentPassword");
    expect(latency).toBeLessThan(150);
  });

  it("finds the next step when a router replaces the whole form", async () => {
    render(`<div id="app"><section><form><label>Email <input id="a"></label>
      <button type="button" id="next">Next</button></form></section></div>`);
    start();
    await userEvent.click($("#a"));
    await userEvent.click($("#next"));
    $("#app").replaceChildren();
    await wait(300);
    expect(events.at(-1)).toBe("focused a email");
    $("#app").setHTMLUnsafe(`<section><form><label>Password <input id="p" type="password"></label>
      <button>Log in</button></form></section>`);
    await wait(200);
    expect(events.at(-1)).toBe("changed currentPassword");
    expect(resources.counts().observers).toBe(1);
  });

  it("gives up on a form that does not come back within 5 seconds", async () => {
    useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    render(`<div id="app">${LOGIN}</div>`);
    start();
    $("#a").focus();
    $("#app").replaceChildren();
    await wait(20);
    vi.advanceTimersByTime(100);
    vi.advanceTimersByTime(4850);
    expect(lifecycle.form).not.toBeNull();
    vi.advanceTimersByTime(200);
    expect(lifecycle.form).toBeNull();
    expect(resources.counts()).toEqual(ALWAYS);
  });

  it("notices a field that becomes visible", async () => {
    render(`<form><label>Username <input id="a"></label><div id="step" style="display:none">
      <label>Password <input id="p" type="password"></label></div><button>Log in</button></form>`);
    start();
    $("#a").focus();
    $("#step").style.display = "block";
    await lastEventIs("changed username currentPassword");
  });

  it("does not read the form for changes that cannot matter", async () => {
    render(`<form id="f"><label>Username <input id="a"></label><p id="hint"></p></form>`);
    start();
    $("#a").focus();
    await wait(120);
    const before = reads;
    expect(before).toBeGreaterThan(0);
    for (let count = 0; count < 50; count++) {
      $("#hint").textContent = `${count}`;
      $("#hint").className = `c${count}`;
      await wait(4);
    }
    expect(resources.counts().timers).toBe(1);
    expect(reads).toBe(before);
  });

  it("re-reads the form after a same-document navigation", async () => {
    render('<form><label id="l">Username <input id="a"></label><button>Next</button></form>');
    start();
    $("#a").focus();
    const address = location.href;
    // New text alone is no reason to look again.
    ($("#l").firstChild as Text).data = "Phone number";
    await wait(150);
    expect(events).toHaveLength(1);
    history.pushState(null, "", "?step=2");
    await wait(150);
    history.replaceState(null, "", address);
    // Without the Navigation API, the next mutation or focus is the first sign.
    if (!("navigation" in globalThis)) $("#a").className = "x";
    await wait(150);
    expect(events.at(-1)).toBe("changed phone");
  });
});

describe("the end of a form", () => {
  it("releases everything after 30 idle seconds, although the field keeps focus", async () => {
    useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    render(LOGIN);
    start();
    $("#a").focus();
    vi.advanceTimersByTime(29_000);
    await userEvent.keyboard("x");
    vi.advanceTimersByTime(29_000);
    expect(resources.counts().observers).toBe(1);
    // Changes of the page are no activity.
    $("#f").className = "busy";
    vi.advanceTimersByTime(2_000);
    expect(events.at(-1)).toBe("released");
    expect(resources.counts()).toEqual(ALWAYS);

    // A click on the field that still has focus causes no focus event.
    await userEvent.click($("#a"));
    expect(events.at(-1)).toBe("focused a username");
  });

  it("does not stay for a click on nothing", async () => {
    render(`${LOGIN}<p id="text" style="height:80px">text</p>`);
    start();
    await userEvent.click($("#a"));
    await userEvent.click($("#text"));
    await wait(20);
    expect(events.at(-1)).toBe("released");
  });
});

it("uses little of the main thread under 5,000 mutations per second", async () => {
  render(`<div id="app">${LOGIN}<ul id="list"></ul></div>`);
  start();
  $("#a").focus();
  await wait(50);
  const before = resources.work().busy;
  const seconds = 2;
  const begin = performance.now();
  let done = 0;
  while (performance.now() - begin < seconds * 1000) {
    const due = ((performance.now() - begin) / 1000) * 5000;
    for (; done < due; done += 3) {
      const item = document.createElement("li");
      item.textContent = `${done}`;
      $("#list").append(item);
      if (done % 90 === 0) $("#f").className = `c${done}`;
      if (done > 300) $("#list").firstChild?.remove();
      $("#list").className = `c${done}`;
    }
    await wait(1);
  }
  const { busy, longest } = resources.work();
  const share = (busy - before) / (performance.now() - begin);
  console.info(`main thread: ${(share * 100).toFixed(2)} %, longest ${longest.toFixed(1)} ms`);
  expect(done).toBeGreaterThan(5000 * seconds - 200);
  expect(share).toBeLessThan(0.02);
  expect(longest).toBeLessThan(50);
});

it.runIf(server.browser === "chromium")(
  "keeps nothing of 200 opened and closed forms",
  async () => {
    render('<div id="app"></div>');
    start();
    const session = cdp() as unknown as {
      send(method: string): Promise<{ usedSize: number }>;
    };
    const heap = async () => {
      await session.send("HeapProfiler.collectGarbage");
      await session.send("HeapProfiler.collectGarbage");
      return (await session.send("Runtime.getHeapUsage")).usedSize;
    };
    const cycle = async () => {
      $("#app").setHTMLUnsafe(LOGIN);
      $("#a").focus();
      $("#p").focus();
      $("#p").blur();
      await wait(0);
      $("#app").replaceChildren();
      await wait(0);
      events.length = 0;
    };
    for (let count = 0; count < 20; count++) await cycle();
    const before = await heap();
    for (let count = 0; count < 200; count++) await cycle();
    await wait(50);
    expect(resources.counts()).toEqual(ALWAYS);
    const growth = (await heap()) - before;
    console.info(`heap growth after 200 forms: ${(growth / 1024).toFixed(0)} KB`);
    expect(growth).toBeLessThan(200 * 1024);
  },
);
