import { afterEach, describe, expect, it } from "vitest";
import { submitAndClear } from "@/src/agent/page.ts";

const scope = globalThis as { orielFilled?: object[] };
const CLEAR_MS = 50;

afterEach(() => {
  document.body.replaceChildren();
  delete scope.orielFilled;
});

/** A page whose fields were just filled. `data-kind` says with what. */
function page(html: string): HTMLInputElement[] {
  document.body.innerHTML = html;
  const fields = [...document.querySelectorAll<HTMLInputElement>("[data-kind]")];
  for (const field of fields) field.value = "canary";
  scope.orielFilled = fields.map((field) => ({ field, kind: field.getAttribute("data-kind") }));
  return fields;
}
const FIELDS = `<input data-kind="username"><input type="password" data-kind="currentPassword">`;
function onSubmit(run: (event: SubmitEvent) => void): void {
  document.querySelector("form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    run(event);
  });
}

describe("agent-page", () => {
  it("submits with the button that Enter would use, and reports that the form went away", async () => {
    page(`<form>${FIELDS}<button type="button">Show</button><button id="go">Log in</button>
      <button>Other</button></form>`);
    let submitter: string | undefined;
    onSubmit((event) => {
      submitter = event.submitter?.id;
      document.body.replaceChildren();
    });
    expect(await submitAndClear(null, CLEAR_MS)).toBe(true);
    expect(submitter).toBe("go");
  });

  it("clears the secret if the form stays, and tells the page", async () => {
    const [name, password] = page(`<form>${FIELDS}<button>Log in</button></form>`);
    onSubmit(() => {});
    const events: string[] = [];
    for (const type of ["input", "change"]) {
      password?.addEventListener(type, () => events.push(type));
    }
    expect(await submitAndClear(null, CLEAR_MS)).toBe(false);
    expect(password?.value).toBe("");
    expect(name?.value).toBe("canary");
    expect(events).toEqual(["input", "change"]);
  });

  it("clears it also if the page does not let the form go", async () => {
    const [, password] = page(`<form>${FIELDS}<input required><button>Log in</button></form>`);
    let count = 0;
    onSubmit(() => count++);
    expect(await submitAndClear(null, CLEAR_MS)).toBe(false);
    expect(count).toBe(0);
    expect(password?.value).toBe("");
  });

  it("is not misled by fields with the names of functions", async () => {
    page(`<form>${FIELDS}<input name="requestSubmit"><input name="elements">
      <button name="submit">Log in</button></form>`);
    let count = 0;
    onSubmit(() => count++);
    await submitAndClear(null, CLEAR_MS);
    expect(count).toBe(1);
  });

  it("uses the button of the rules for the site", async () => {
    page(`<form>${FIELDS}<button id="wrong">Reset</button></form><a id="right">Log in</a>`);
    const pressed: string[] = [];
    document.addEventListener("click", ({ target }) => pressed.push((target as Element).id), {
      once: true,
    });
    await submitAndClear("#right", CLEAR_MS);
    expect(pressed).toEqual(["right"]);
  });

  it("presses no button without a form, only Enter", async () => {
    page(`<div>${FIELDS}<button>Delete account</button></div>`);
    const seen: string[] = [];
    document.querySelector("button")?.addEventListener("click", () => seen.push("click"));
    const onKey = ({ key }: KeyboardEvent) => seen.push(key);
    document.body.addEventListener("keydown", onKey);
    expect(await submitAndClear(null, CLEAR_MS)).toBe(false);
    document.body.removeEventListener("keydown", onKey);
    expect(seen).toEqual(["Enter"]);
  });

  it("touches nothing in a page that was not filled", async () => {
    document.body.innerHTML = `<form><input value="mine"><button>Log in</button></form>`;
    expect(await submitAndClear(null, CLEAR_MS)).toBe(true);
    expect(document.querySelector("input")?.value).toBe("mine");
  });
});
