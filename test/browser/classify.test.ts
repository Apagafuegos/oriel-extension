import { describe, expect, it } from "vitest";
import { defaultClassifier } from "@/src/engine/classify.ts";
import { explain, readForm } from "@/src/engine/form.ts";
import { $, render } from "./support/page.ts";

const classifier = defaultClassifier();
/** Kind and intent of every named field, read from the form of the first one. */
function read(...selectors: string[]) {
  const form = readForm($(selectors[0] as string), classifier);
  const kinds = selectors.map(
    (it) => form.entries.find(({ element }) => element === $(it))?.kind ?? null,
  );
  return { intent: form.intent, kinds, size: form.fields.length };
}

describe("labels", () => {
  it.each([
    ["a label", '<label for="a">Username</label><input id="a">'],
    ["a wrapping label", '<label><span>Username</span> <input id="a"></label>'],
    ["aria-labelledby", '<b id="l">Username</b><i></i><input id="a" aria-labelledby="l">'],
    ["the cell before", '<table><tr><td>Username<td><input id="a"></table>'],
    ["a caption after the field", '<div><input id="a"><span>Username</span></div>'],
    ["text between fields", 'Phone <input id="x"> Username <input id="a">'],
  ])("reads %s", (_, html) => {
    render(`<form>${html} <input id="p" type="password"><button>Log in</button></form>`);
    expect(read("#a", "#p").kinds).toEqual(["username", "currentPassword"]);
  });

  it("reads labels that follow every field", () => {
    render(`<form><h2>Log in</h2><div><input id="a"><span>Username</span>
      <input id="p" type="password"><span>Password</span></div><button>Log in</button></form>`);
    expect(read("#a", "#p").kinds).toEqual(["username", "currentPassword"]);
  });

  it("ignores links, buttons and hidden notes inside a label", () => {
    render(`<form><label>Username <a href="#">Forgot your email address?</a>
      <span hidden>Enter a valid email address</span><input id="a"></label>
      <input id="p" type="password"><button>Log in</button></form>`);
    expect(read("#a").kinds).toEqual(["username"]);
  });

  it("reads a label that the host of a shadow root has", () => {
    render(`<form><label for="h">Username</label>
      <x-input id="h"><template shadowrootmode="open"><input id="a"></template></x-input>
      <x-input id="g" label="Password"><template shadowrootmode="open">
        <input id="p" type="password"></template></x-input>
      <button>Log in</button></form>`);
    expect(read("#h >>> #a", "#g >>> #p").kinds).toEqual(["username", "currentPassword"]);
  });

  it("reads a slotted label", () => {
    render(`<form><x-input id="h"><template shadowrootmode="open"><label for="a"><slot></slot></label>
      <input id="a"></template>Username</x-input>
      <input id="p" type="password"><button>Log in</button></form>`);
    expect(read("#h >>> #a").kinds).toEqual(["username"]);
  });
});

describe("grouping", () => {
  it("keeps two forms apart", () => {
    render(`<form><input id="a" name="email"><input id="p" type="password"><button>Sign in</button></form>
      <form><input id="b" name="email"><input id="r" type="password"><button>Sign up</button></form>`);
    expect(read("#a", "#p")).toMatchObject({ intent: "sign-in", size: 2 });
    expect(read("#b", "#r")).toMatchObject({
      ...{ intent: "sign-up", kinds: ["email", "newPassword"] },
    });
  });

  it("includes fields that name the form from elsewhere", () => {
    render(`<form id="f"><input id="a" name="username"><button>Log in</button></form>
      <input id="p" type="password" form="f">`);
    expect(read("#a", "#p")).toMatchObject({ size: 2, kinds: ["username", "currentPassword"] });
  });

  it("groups loose fields without the search box and the newsletter around them", () => {
    render(`<header><input id="s" placeholder="Find"><button>Go</button></header>
      <main><h1>Welcome</h1>
        <div><label for="a">Username</label><input id="a"></div>
        <div><label for="p">Password</label><input id="p" type="password"><button>Show</button></div>
        <button>Log in</button></main>
      <footer><input id="n" type="email" placeholder="Email"><button>Subscribe</button></footer>`);
    for (const start of ["#a", "#p"]) {
      expect(readForm($(start), classifier).fields.map(({ id }) => id)).toEqual(["a", "p"]);
    }
    expect(read("#n")).toMatchObject({ size: 1, intent: null });
  });

  it("finds one group from every field when only one is next to the button", () => {
    render(`<main><p><label>Username <input id="a"></label></p>
      <p><label>Password <input id="p" type="password"></label><button>Log in</button></p></main>`);
    for (const start of ["#a", "#p"]) {
      expect(readForm($(start), classifier).fields.map(({ id }) => id)).toEqual(["a", "p"]);
    }
  });

  it("does not take a whole page with more than 40 loose fields as one form", () => {
    const cells = Array.from({ length: 60 }, (_, i) => `<div><input name="cell${i}"></div>`);
    render(`<div id="sheet">${cells.join("")}</div><button>Log in</button>`);
    expect(readForm($("[name=cell7]"), classifier).fields.length).toBeLessThanOrEqual(40);
  });

  it("bounds the work on a huge page", () => {
    render(`<form>${"<div><span>text</span></div>".repeat(20_000)}
      <label>Username <input id="a"></label></form>`);
    // The first layout is the browser's own work.
    expect($("#a").offsetHeight).toBeGreaterThan(0);
    const start = performance.now();
    readForm($("#a"), classifier);
    const duration = performance.now() - start;
    expect(duration).toBeLessThan(200);
  });
});

describe("intent", () => {
  it.each([
    ["one-time-code", '<label>Verification code <input id="a"></label><button>Verify</button>'],
    ["sign-in", '<label>Email <input id="a"></label><button>Next</button>'],
    ["sign-in", '<label>Username <input id="a"></label><button>OK</button>'],
    ["sign-up", '<label>Email <input id="a"></label><button>Create account</button>'],
    [null, '<label>Email <input id="a"></label><button>OK</button>'],
    [null, '<label>City <input id="a"></label><label>ZIP code <input></label>'],
  ])("%s", (intent, html) => {
    render(`<form>${html}</form>`);
    expect(read("#a").intent).toBe(intent);
  });

  it("treats a code next to a password as part of signing in", () => {
    render(`<form><label>Username <input id="a"></label><input id="p" type="password">
      <label>Authenticator code <input id="c"></label><button>Log in</button></form>`);
    expect(read("#a", "#p", "#c")).toEqual({
      ...{ intent: "sign-in", size: 3, kinds: ["username", "currentPassword", "totp"] },
    });
  });

  it("does not see an address form with a phone number as signing in", () => {
    render(`<form><label>Email <input id="a"></label><label>Phone <input></label>
      <label>City <input></label><label>ZIP code <input></label><button>Next</button></form>`);
    expect(read("#a").intent).toBe("identity");
  });
});

describe("fields that stay empty", () => {
  const login = (extra: string) =>
    render(`<form>${extra}<label>Username <input id="a"></label>
      <label>Password <input id="p" type="password"></label><button>Log in</button></form>`);

  it.each([
    ["disabled", '<label>Email <input id="x" disabled></label>'],
    ["in a disabled fieldset", '<fieldset disabled><label>Email <input id="x"></label></fieldset>'],
    ["read-only", '<label>Email <input id="x" readonly></label>'],
    ["off-screen", '<label style="position:absolute;left:-5000px">Email <input id="x"></label>'],
    ["a captcha", '<label>Enter the characters in the image <input id="x"></label>'],
  ])("%s", (_, html) => {
    login(html);
    expect(read("#a", "#p", "#x").kinds).toEqual(["username", "currentPassword", null]);
  });

  it("does not let hidden password fields turn a sign-in into something else", () => {
    login('<div style="opacity:0"><input type="password"><input type="password"></div>');
    expect(read("#p")).toMatchObject({ intent: "sign-in", kinds: ["currentPassword"] });
  });

  it("offers a hidden password once it is shown", () => {
    login("");
    $("#p").style.display = "none";
    expect(read("#a", "#p").kinds).toEqual(["username", null]);
    $("#p").style.display = "";
    expect(read("#a", "#p").kinds).toEqual(["username", "currentPassword"]);
  });
});

it("recognizes 4 to 8 boxes as one code, and no other number of them", () => {
  for (const [count, isCode] of [
    ...([
      [3, false],
      [4, true],
      [6, true],
      [8, true],
      [9, false],
    ] as const),
  ]) {
    render(`<form>${'<input maxlength="1">'.repeat(count)}<button>OK</button></form>`);
    const { entries, intent } = readForm($("input"), classifier);
    expect(entries.map(({ codeIndex }) => codeIndex)).toEqual(
      entries.map((_, index) => (isCode ? index : undefined)),
    );
    expect(intent).toBe(isCode ? "one-time-code" : null);
  }
});

it("explains a result without quoting the page or the value", () => {
  render(
    `<form><label>Username <input id="a" name="username"></label><button>Log in</button></form>`,
  );
  $("#a").value = "jane-canary";
  const explanation = explain($("#a"), classifier);
  expect(explanation).toMatchObject({ kind: "username", intent: "sign-in", veto: null });
  expect(explanation?.signals.map(({ signal }) => signal)).toEqual([
    ...["labelStrong", "nameOrIdStrong", "submitActionMatch"],
  ]);
  expect(JSON.stringify(explanation)).not.toMatch(/canary|Log in/);
});
