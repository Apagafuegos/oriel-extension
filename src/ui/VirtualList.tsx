import { createEffect, createMemo, createSignal, For, type JSX } from "solid-js";

// The long list of a search or a picker. Only the rows around the viewport exist in the DOM, so a
// vault with thousands of items stays fast and the scrollbar still shows the whole list.

export interface VirtualListProps {
  /** ID of the listbox element, so that the field above it can point at it. */
  readonly id: string;
  readonly label: string;
  /** Rows of the whole list, also the ones that are not rendered. */
  readonly count: number;
  /** px, all rows are equal. */
  readonly rowHeight: number;
  /** px, height of the viewport. */
  readonly height: number;
  /** Is always scrolled into view when it changes, -1 for none. */
  readonly activeIndex: number;
  /** Rendered range [from, to), whenever it changes. */
  readonly onRange: (from: number, to: number) => void;
  /** One row. Called only for the rendered range. */
  readonly children: (index: number) => JSX.Element;
}

/** Rows outside the viewport, so that a jump already has a row above and below it. */
const OVERSCAN = 5;

export function VirtualList(props: VirtualListProps): JSX.Element {
  let viewport: HTMLDivElement | undefined;
  const [scrollTop, setScrollTop] = createSignal(0);
  const first = createMemo(() => Math.max(0, Math.floor(scrollTop() / props.rowHeight) - OVERSCAN));
  const last = createMemo(() =>
    Math.min(props.count, Math.ceil((scrollTop() + props.height) / props.rowHeight) + OVERSCAN),
  );
  const indices = createMemo(() => {
    const rows: number[] = [];
    for (let index = first(); index < last(); index += 1) rows.push(index);
    return rows;
  });
  createEffect(() => props.onRange(first(), last()));
  // The current row has to be visible, also after Page Down moved it far away.
  createEffect(() => {
    const index = props.activeIndex;
    if (index < 0 || viewport === undefined) return;
    const top = index * props.rowHeight;
    const bottom = top + props.rowHeight;
    const current = viewport.scrollTop;
    if (top < current) viewport.scrollTop = top;
    else if (bottom > current + props.height) viewport.scrollTop = bottom - props.height;
  });

  return (
    <div
      ref={viewport}
      id={props.id}
      role="listbox"
      aria-label={props.label}
      tabindex={-1}
      class="list"
      style={{ height: `${props.height}px`, "overflow-y": "auto", position: "relative" }}
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
    >
      {/* Presentation, so that the rows stay the owned children of the listbox. */}
      <div
        role="presentation"
        style={{ height: `${props.count * props.rowHeight}px`, position: "relative" }}
      >
        <For each={indices()}>
          {(index) => (
            <div
              role="presentation"
              style={{
                position: "absolute",
                top: `${index * props.rowHeight}px`,
                left: "0",
                right: "0",
                height: `${props.rowHeight}px`,
              }}
            >
              {props.children(index)}
            </div>
          )}
        </For>
      </div>
    </div>
  );
}
