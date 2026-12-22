import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultClassifier } from "@/src/engine/classify.ts";
import { type Lifecycle, startLifecycle } from "@/src/engine/lifecycle.ts";
import { createTarget } from "@/src/engine/target.ts";
import { checkGate } from "@/src/engine/visibility.ts";
import type { FieldKind } from "@/src/protocol/kinds.ts";
import { $, render } from "./support/page.ts";

const LOGIN_KINDS = ["username", "currentPassword", "totp"] as const;
const VALUES: Partial<Record<FieldKind, string>> = {
  ...{ username: "jane", currentPassword: "s3cret", totp: "123456", newPassword: "fresh" },
  ...{ confirmPassword: "fresh", email: "jane@pk.test" },
};
interface Message {
  readonly type: string;
  // biome-ignore lint/suspicious/noExplicitAny: Tests look into messages of every type.
  readonly payload: any;
}

let lifecycle: Lifecycle;
let sent: Message[];
let connections: number;
let disconnections: number;
let toDocument: (message: unknown) => void;
let disconnect: (() => void) | undefined;
let onSent: ((message: Message) => void) | undefined;

beforeEach(() => {
  sent = [];
  connections = 0;
  disconnections = 0;
  onSent = undefined;
});
afterEach(() => {
  lifecycle.stop();
  disconnect?.();
});

function start(): void {
  const target = createTarget({
    connect: () => {
      connections++;
      return {
        postMessage: (message) => {
          sent.push(message as Message);
          onSent?.(message as Message);
        },
        disconnect: () => {
          disconnections++;
        },
        onMessage: { addListener: (listener) => (toDocument = listener) },
        onDisconnect: { addListener: (listener) => (disconnect = listener) },
      };
    },
    classifier: defaultClassifier,
    lifecycle: () => lifecycle,
    gate: (field) => checkGate(field, async () => true),
  });
  lifecycle = startLifecycle({
    classifier: defaultClassifier,
    onFocused: target.focused,
    onReleased: target.released,
  });
}
const waitFor = (type: string) =>
  new Promise<Message>((resolve) => {
    onSent = (message) => {
      if (message.type === type || message.type === "fill/result") resolve(message);
    };
  });
let fills = 0;
async function prepare(itemKinds: readonly FieldKind[], more = {}) {
  const fillId = `fill-${++fills}`;
  const answer = waitFor("fill/ready");
  toDocument({
    v: 1,
    id: "b",
    type: "fill/prepare",
    payload: { fillId, itemKinds, mode: "user", ...more },
  });
  return { fillId, ...(await answer) };
}
async function release(
  { fillId, payload }: Awaited<ReturnType<typeof prepare>>,
  change = (it: object[]) => it,
) {
  const answer = waitFor("fill/result");
  const values = payload.fields.map((it: { kind: FieldKind }) => ({
    ...it,
    value: VALUES[it.kind],
  }));
  toDocument({
    v: 1,
    id: "b",
    type: "fill/values",
    payload: { fillId, values: change(values), submit: false },
  });
  return (await answer).payload;
}
const fill = async (itemKinds: readonly FieldKind[], more = {}) => {
  const ready = await prepare(itemKinds, more);
  return ready.type === "fill/ready" ? release(ready) : ready.payload;
};
/** Values of all inputs by their id. */
const values = () =>
  Object.fromEntries([...document.querySelectorAll("input")].map(({ id, value }) => [id, value]));
const focusRef = (selector: string): string => {
  $(selector).focus();
  return sent.at(-1)?.payload.fieldRef;
};

const LOGIN = `<form><label>Username <input id="a"></label>
  <label>Password <input id="p" type="password"></label><button>Log in</button></form>`;

describe("the port", () => {
  it("repeats a focus once that the background may have missed", () => {
    render(LOGIN);
    start();
    $("#a").focus();
    const isFocus = ({ type }: Message) => type === "field/focused";
    expect(sent.filter(isFocus)).toHaveLength(1);
    disconnect?.();
    const [first, second] = sent.filter(isFocus);
    expect(second?.payload).toEqual(first?.payload);
    // The next background fails as well.
    disconnect?.();
    expect(sent.filter(isFocus)).toHaveLength(2);
  });

  it("repeats no focus that is over or long ago", () => {
    render(LOGIN);
    start();
    $("#a").focus();
    const now = performance.now();
    const clock = vi.spyOn(performance, "now").mockReturnValue(now + 1_500);
    const count = sent.length;
    disconnect?.();
    clock.mockRestore();
    expect(sent).toHaveLength(count);
  });

  it("is opened when the user first uses a field, and again after the background restarted", () => {
    render(`${LOGIN}<input id="s" type="search">`);
    start();
    $("#s").focus();
    expect(connections).toBe(0);
    $("#a").focus();
    $("#p").focus();
    expect(connections).toBe(1);
    disconnect?.();
    $("#a").focus();
    expect(connections).toBe(2);
    // One of them is repeated, because it was sent just before the restart.
    expect(sent.map(({ type }) => type)).toEqual(Array(4).fill("field/focused"));
  });

  it("is given up with the page, which may come back from the cache of the back button", () => {
    render(LOGIN);
    start();
    $("#a").focus();
    dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    expect(disconnections).toBe(1);
    $("#p").focus();
    expect(connections).toBe(2);
    // Nothing is left to repeat.
    const clock = vi.spyOn(performance, "now").mockReturnValue(performance.now() + 1_500);
    disconnect?.();
    clock.mockRestore();
    dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    expect(disconnections).toBe(1);
  });

  it("tells what the focused field is, without its value", () => {
    render(LOGIN.replace('id="a"', 'id="a" autocomplete="username webauthn" value="canary"'));
    start();
    $("#a").focus();
    expect(sent[0]?.payload).toMatchObject({
      ...{ intent: "sign-in", webauthn: true, kinds: [{ kind: "username" }] },
    });
    expect(JSON.stringify(sent)).not.toContain("canary");
  });

  it.each([
    null,
    "x",
    {},
    { v: 2, type: "fill/prepare", payload: {} },
    { v: 1, type: "x", payload: 1 },
  ])("ignores the message %j", (message) => {
    render(LOGIN);
    start();
    $("#a").focus();
    expect(() => toDocument(message)).not.toThrow();
    expect(sent).toHaveLength(1);
  });
});

describe("filling", () => {
  it("fills a login and gives the focus back", async () => {
    render(LOGIN);
    start();
    const result = await fill(LOGIN_KINDS, { fieldRef: focusRef("#a") });
    expect(result).toMatchObject({
      filled: ["username", "currentPassword"],
      skipped: [],
      failed: [],
    });
    expect(values()).toEqual({ a: "jane", p: "s3cret" });
    expect(document.activeElement).toBe($("#a"));
    expect(sent.map(({ type }) => type)).toEqual(["field/focused", "fill/ready", "fill/result"]);
  });

  it("puts the user name of a login into the email field of a sign-in form", async () => {
    render(LOGIN.replace("Username", "Email"));
    start();
    await fill(LOGIN_KINDS, { fieldRef: focusRef("#a") });
    expect(values()).toEqual({ a: "jane", p: "s3cret" });
  });

  it("skips hidden fields and says so, also when they appear in the form later", async () => {
    render(LOGIN);
    start();
    const ref = focusRef("#a");
    const cover = document.createElement("div");
    cover.style.cssText = "position:fixed;inset:0;background:#fff";
    // The password is covered between the first and the second check.
    const ready = await prepare(LOGIN_KINDS, { fieldRef: ref });
    expect(ready.payload.fields).toHaveLength(2);
    const { left, top, width, height } = $("#p").getBoundingClientRect();
    cover.style.cssText = `position:fixed;background:#fff;left:${left}px;top:${top}px;width:${width}px;height:${height}px`;
    document.body.append(cover);
    const result = await release(ready);
    expect(result).toMatchObject({
      ...{ filled: ["username"], failed: [{ kind: "currentPassword", reason: "NotVisible" }] },
    });
    expect(values()).toEqual({ a: "jane", p: "" });

    expect(await prepare(LOGIN_KINDS, { fieldRef: ref })).toMatchObject({
      payload: { fields: [{ kind: "username" }] },
    });
  });

  it("offers a saved password only to the first of three fields", async () => {
    render(`<form><h2>Change password</h2><input id="o" type="password"><input id="n" type="password">
      <input id="c" type="password"><button>Save</button></form>`);
    start();
    const ref = focusRef("#o");
    await fill(LOGIN_KINDS, { fieldRef: ref });
    expect(values()).toEqual({ o: "s3cret", n: "", c: "" });
    await fill(["newPassword", "confirmPassword"], { fieldRef: ref });
    expect(values()).toEqual({ o: "s3cret", n: "fresh", c: "fresh" });
  });

  it("chooses the sign-in form next to a sign-up form by itself", async () => {
    render(`<form><label>Username <input id="x"></label><input id="y" type="password">
      <button>Create account</button></form><p tabindex="0" id="z">z</p>${LOGIN}`);
    start();
    $("#a").focus();
    $("#z").focus();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await fill(LOGIN_KINDS);
    expect(values()).toEqual({ x: "", y: "", a: "jane", p: "s3cret" });
  });

  it("fills an uncertain field only when the user started there", async () => {
    // Equal evidence for a user name and an email address.
    render(`<form><input id="a" aria-label="Username" placeholder="Email address">
      <input id="p" type="password"><button>Log in</button></form>`);
    start();
    const ref = focusRef("#a");
    const uncertain = lifecycle.form?.entries[0];
    expect(uncertain?.classification.ambiguous).toBe(true);
    expect((await prepare(LOGIN_KINDS)).payload.fields).toHaveLength(1);
    expect((await prepare(LOGIN_KINDS, { fieldRef: ref })).payload.fields).toHaveLength(2);
  });

  it("fills a code into separate boxes", async () => {
    render(`<form>${Array.from({ length: 6 }, (_, i) => `<input id="d${i}" maxlength="1">`).join("")}
      <button>Verify</button></form>`);
    start();
    const result = await fill(["totp"], { fieldRef: focusRef("#d0") });
    expect(result.filled).toEqual(["totp"]);
    expect(Object.values(values()).join("")).toBe("123456");
  });

  it("fills the replacement when a rendering replaces a field during the fill", async () => {
    render(LOGIN);
    start();
    const ref = focusRef("#a");
    const old = $("#p");
    $("#a").addEventListener(
      "input",
      () => {
        const fresh = old.cloneNode() as HTMLInputElement;
        fresh.value = "";
        old.replaceWith(fresh);
      },
      { once: true },
    );
    const result = await fill(LOGIN_KINDS, { fieldRef: ref });
    expect($("#p")).not.toBe(old);
    expect(values()).toEqual({ a: "jane", p: "s3cret" });
    expect(result).toMatchObject({ filled: ["username", "currentPassword"], failed: [] });
  });

  it("reports a partial result when the replacement is not visible", async () => {
    render(LOGIN);
    start();
    const ref = focusRef("#a");
    const old = $("#p");
    $("#a").addEventListener(
      "input",
      () => {
        const fresh = old.cloneNode() as HTMLInputElement;
        fresh.style.opacity = "0";
        old.replaceWith(fresh);
      },
      { once: true },
    );
    const result = await fill(LOGIN_KINDS, { fieldRef: ref });
    expect(values()).toEqual({ a: "jane", p: "" });
    expect(result).toMatchObject({
      ...{ filled: ["username"], failed: [{ kind: "currentPassword", reason: "FieldGone" }] },
    });
  });
});

describe("values that must not be used", () => {
  const login = () => {
    render(LOGIN);
    start();
    return focusRef("#a");
  };

  it("ignores values for another fill, for fields it did not name, and a second time", async () => {
    const ref = login();
    const old = await prepare(LOGIN_KINDS, { fieldRef: ref });
    const ready = await prepare(LOGIN_KINDS, { fieldRef: ref });
    const stale = old.payload.fields.map((it: object) => ({ ...it, value: "stale" }));
    toDocument({
      v: 1,
      id: "b",
      type: "fill/values",
      payload: { fillId: old.fillId, values: stale },
    });
    const result = await release(ready, (all) => [
      ...all.slice(0, 1),
      { fieldRef: "f99", kind: "currentPassword", value: "stray" },
    ]);
    expect(result.filled).toEqual(["username"]);
    toDocument({
      v: 1,
      id: "b",
      type: "fill/values",
      payload: { fillId: ready.fillId, values: stale },
    });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(values()).toEqual({ a: "jane", p: "" });
  });

  it("forgets a fill when the background goes away", async () => {
    const ready = await prepare(LOGIN_KINDS, { fieldRef: login() });
    const receive = toDocument;
    disconnect?.();
    const all = ready.payload.fields.map((it: object) => ({ ...it, value: "late" }));
    receive({ v: 1, id: "b", type: "fill/values", payload: { fillId: ready.fillId, values: all } });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(values()).toEqual({ a: "", p: "" });
  });

  it("offers nothing when the field of the menu is gone", async () => {
    const ref = login();
    $("#a").remove();
    expect(await prepare(LOGIN_KINDS, { fieldRef: ref })).toMatchObject({
      ...{ type: "fill/result", payload: { filled: [], skipped: [], failed: [] } },
    });
  });

  it("puts no value into any message", async () => {
    await fill(LOGIN_KINDS, { fieldRef: login() });
    expect(JSON.stringify(sent)).not.toMatch(/jane|s3cret/);
  });
});

it("fills two fields within 30 milliseconds after the values arrived", async () => {
  render(LOGIN);
  start();
  const ref = focusRef("#a");
  const durations: number[] = [];
  for (let count = 0; count < 50; count++) {
    const ready = await prepare(LOGIN_KINDS, { fieldRef: ref });
    let done = 0;
    $("#p").addEventListener(
      "change",
      () => {
        done = performance.now();
      },
      { once: true },
    );
    const begin = performance.now();
    await release(ready);
    durations.push(done - begin);
    for (const it of ["#a", "#p"]) $(it).value = "";
  }
  durations.sort((a, b) => a - b);
  expect(durations[47]).toBeLessThan(30);
});
