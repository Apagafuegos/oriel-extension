import { For, Show } from "solid-js";
import { partLabel } from "@/src/engine/commands.ts";
import type { Part, SkipReason } from "@/src/protocol/kinds.ts";
import type { FillOutcome } from "@/src/protocol/messages.ts";

// Tells what a fill did, in a notice and in the popup. Never shows a value.

type Code = Extract<FillOutcome, { status: "cancelled" }>["code"];

const CANCELLED: Readonly<Record<Code, readonly [title: string, detail: string]>> = {
  NotFound: ["Nothing to fill", "You have no saved item for this site."],
  OriginMismatch: ["Nothing filled", "This item was saved for a different site."],
  InsecurePage: [
    "This page is not secure",
    "Others on the network can read what is sent. You can still fill a login from the toolbar popup.",
  ],
  OpaqueOrigin: ["Nothing filled", "The browser does not say which site this form belongs to."],
  UnknownOrigin: ["Nothing filled", "The browser does not say which site this form belongs to."],
  TargetChanged: ["Nothing filled", "The page changed in the meantime."],
  NotConfirmed: ["Nothing filled", "You did not allow it."],
  NoResponse: ["Nothing filled", "The page did not answer. Reload it and try again."],
};
const REASONS: Readonly<Record<SkipReason, string>> = {
  Vetoed: "this field is for something else",
  NotVisible: "the field is hidden or covered",
  Disabled: "the field is disabled",
  ReadOnly: "the field is read-only",
  TooLong: "the value is too long for the field",
  NoUniqueOption: "no choice in the list fits",
  FieldGone: "the field disappeared",
  TargetChanged: "the page changed",
  ValueRejected: "the page did not accept it",
  NotVerified: "you did not confirm it",
};

const inWords = new Intl.ListFormat("en", { type: "conjunction" });

/** The result in one line. */
export function resultTitle(outcome: FillOutcome): string {
  if (outcome.status === "cancelled") return CANCELLED[outcome.code][0];
  const { filled, skipped, failed } = outcome;
  if (filled.length === 0) return "Nothing filled";
  const isComplete = skipped.length + failed.length === 0;
  return isComplete ? "Filled" : "Filled in part";
}

export interface FillResultProps {
  readonly outcome: FillOutcome;
  /** Parts with a button to copy them. */
  readonly copyable?: readonly Part[];
  /** Attributes that tell the page which part a button copies. */
  readonly copyOption?: (part: Part) => string;
  readonly onCopy?: (part: Part) => void;
}

export function FillResult(props: FillResultProps) {
  const done = () => (props.outcome.status === "done" ? props.outcome : null);
  const missing = () => [...(done()?.skipped ?? []), ...(done()?.failed ?? [])];
  const detail = () => {
    if (props.outcome.status === "cancelled") return CANCELLED[props.outcome.code][1];
    const { filled } = props.outcome;
    if (filled.length > 0) return `Went in: ${inWords.format(filled.map(partLabel))}.`;
    return missing().length === 0 ? "No field on this page fits this item." : null;
  };
  return (
    <div class="result">
      <p class="result-title">{resultTitle(props.outcome)}</p>
      <Show when={detail()}>
        <p class="result-detail">{detail()}</p>
      </Show>
      <Show when={missing().length > 0}>
        <ul class="missing">
          <For each={missing()}>
            {({ kind, reason }) => (
              <li>
                <span class="missing-text">
                  <span class="missing-name">{partLabel(kind)}</span>
                  <span class="missing-reason">{REASONS[reason]}</span>
                </span>
                <Show when={props.copyable?.includes(kind)}>
                  <button
                    type="button"
                    class="button"
                    data-option={props.copyOption?.(kind)}
                    aria-label={`Copy ${partLabel(kind)}`}
                    onClick={() => props.onCopy?.(kind)}
                  >
                    Copy
                  </button>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  );
}
