import { createMemo, createSignal } from "solid-js";

// The keyboard model of every list. The focus stays on one element, the list itself or the search
// field above it, and `aria-activedescendant` names the current row. So typing and moving work at
// the same time, and rows that are not rendered need no focus.

export interface ListKeysOptions {
  /** IDs of all rows in the order in which they are shown. */
  readonly ids: () => readonly string[];
  /** Enter, or a click on a row. */
  readonly onChoose: (id: string) => void;
  /** Rows that Page Up and Page Down move by. */
  readonly page?: number;
}

export function createListKeys({ ids, onChoose, page = 8 }: ListKeysOptions) {
  const [chosen, setActive] = createSignal<string | null>(null);
  /** The first row until the user moves, and again when the current one is gone. */
  const active = createMemo(() => {
    const all = ids();
    const current = chosen();
    return current !== null && all.includes(current) ? current : (all[0] ?? null);
  });

  function onKeyDown(event: KeyboardEvent): void {
    // Enter also ends the input of Japanese, Chinese and Korean text.
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const all = ids();
    const current = active();
    if (current === null) return;
    const at = all.indexOf(current);
    const last = all.length - 1;
    const isTyping = event.currentTarget instanceof HTMLInputElement;
    let next: number;
    if (event.key === "ArrowDown") next = at === last ? 0 : at + 1;
    else if (event.key === "ArrowUp") next = at === 0 ? last : at - 1;
    else if (event.key === "PageDown") next = Math.min(last, at + page);
    else if (event.key === "PageUp") next = Math.max(0, at - page);
    // They belong to the text in a search field.
    else if (event.key === "Home" && !isTyping) next = 0;
    else if (event.key === "End" && !isTyping) next = last;
    else {
      if (event.key !== "Enter" || event.repeat) return;
      event.preventDefault();
      onChoose(current);
      return;
    }
    event.preventDefault();
    setActive(all[next] ?? null);
  }
  return { active, setActive, onKeyDown };
}
export type ListKeys = ReturnType<typeof createListKeys>;
