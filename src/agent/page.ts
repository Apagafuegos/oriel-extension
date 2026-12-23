import type { browser } from "wxt/browser";
import type { ContentSender } from "@/src/protocol/sender.ts";

// What an agent fill needs in the page beyond a fill. The background puts these functions there
// only for such a fill, so the content script of all other pages does not carry them. They share
// its global object, which the page cannot see. Each has to stand on its own, without imports.

/** How long a secret may stay in the page if the form does not go away. */
export const CLEAR_MS = 2_000;
/** Longer than any answer takes, unless the page hangs. */
const ANSWER_MS = CLEAR_MS + 3_000;

/** A hint and no proof, because only honest tools set it. */
export const isAutomated = (): boolean => navigator.webdriver === true;

/** Submits what was just filled, and returns whether the form went away. If not, clears it. */
export async function submitAndClear(selector: string | null, clearMs: number): Promise<boolean> {
  interface Filled {
    readonly field: HTMLInputElement;
    readonly kind: string;
    readonly boxes?: readonly HTMLInputElement[];
  }
  const scope = globalThis as { orielFilled?: readonly Filled[] };
  const filled = scope.orielFilled;
  delete scope.orielFilled;
  // Another document has taken the place of the one that was filled.
  if (filled === undefined) return true;
  const secrets = filled.filter(({ kind }) => kind !== "username");
  const last = (secrets.at(-1) ?? filled.at(-1))?.field;
  if (last === undefined) return false;

  // A page can give its fields names like `submit`, which then hide the functions of the form.
  const { form } = last;
  const buttons = [...document.querySelectorAll<HTMLButtonElement>("button, input")];
  const button = buttons.find(
    (it) => form !== null && it.form === form && /^(?:submit|image)$/.test(it.type) && !it.disabled,
  );
  const own = selector === null ? null : document.querySelector<HTMLElement>(selector);
  if (own !== null) own.click();
  else if (form !== null) HTMLFormElement.prototype.requestSubmit.call(form, button);
  else {
    // Any button nearby could do something else, so this is all that is safe without a form.
    const init = { key: "Enter", code: "Enter", keyCode: 13, bubbles: true, cancelable: true };
    for (const type of ["keydown", "keypress", "keyup"]) {
      last.dispatchEvent(new KeyboardEvent(type, init));
    }
  }

  await new Promise((resolve) => setTimeout(resolve, clearMs));
  const inputs = (secrets.length > 0 ? secrets : filled).flatMap(({ field, boxes }) => [
    ...(boxes ?? [field]),
  ]);
  const left = inputs.filter((it) => it.isConnected);
  if (secrets.length > 0) {
    for (const input of left) {
      input.value = "";
      for (const type of ["input", "change"]) {
        input.dispatchEvent(new Event(type, { bubbles: true }));
      }
    }
  }
  return left.length === 0;
}

type Scripting = Pick<typeof browser.scripting, "executeScript">;

export function createAgentPage(scripting: Scripting) {
  /** `undefined` if the document is gone. */
  async function run<Args extends unknown[], T>(
    { tabId, frameId, documentId }: ContentSender,
    func: (...args: Args) => T | Promise<T>,
    args: Args,
  ): Promise<T | undefined> {
    const target =
      documentId === undefined
        ? { tabId, frameIds: [frameId] }
        : { tabId, documentIds: [documentId] };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), ANSWER_MS);
    });
    const work = scripting.executeScript({ target, func, args } as Parameters<
      Scripting["executeScript"]
    >[0]);
    const results = await Promise.race([work.catch(() => undefined), late]);
    clearTimeout(timer);
    return results?.[0]?.result as T | undefined;
  }
  return {
    isAutomated: async (sender: ContentSender) => (await run(sender, isAutomated, [])) === true,
    /** `undefined` if the document went away before it could tell. */
    submitAndClear: (sender: ContentSender, selector: string | null) =>
      run(sender, submitAndClear, [selector, CLEAR_MS]),
  };
}
export type AgentPage = ReturnType<typeof createAgentPage>;
