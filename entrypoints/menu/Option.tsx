import { createSignal, onCleanup, Show } from "solid-js";
import { MIN_LEFT_MS, secondsLeft } from "@/src/engine/totp.ts";
import type { Countdown, MenuOption } from "@/src/protocol/messages.ts";

export interface OptionProps {
  readonly option: MenuOption;
  readonly isActive: boolean;
  readonly position: number;
  readonly count: number;
}

/** One stroked path per kind, drawn in the 16x16 box of the icon. */
const ICONS: Record<MenuOption["kind"], string> = {
  login: "M8 2.4a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2M2.8 13.4a5.2 5.2 0 0 1 10.4 0",
  passkey: "M5.6 7.8a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2M7.5 8.5 13.5 2.5M10.8 5.2 12.8 7.2",
  card: "M3 3.5h10a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 11V5A1.5 1.5 0 0 1 3 3.5M1.5 6.5h13",
  identity: "M2.5 3.5h11v9h-11zM5.5 6.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3M8.5 7h3M8.5 9.5h3",
  totp: "M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2M8 4.6V8l2.4 1.6",
  generated: "M8 2.2 9.4 6.6 13.8 8 9.4 9.4 8 13.8 6.6 9.4 2.2 8 6.6 6.6Z",
};

/** How long the code lasts. The code itself never comes here. */
function TimeLeft(props: { readonly countdown: Countdown }) {
  const [now, setNow] = createSignal(Date.now());
  const timer = setInterval(() => setNow(Date.now()), 1_000);
  onCleanup(() => clearInterval(timer));
  const period = () => props.countdown.periodSeconds * 1_000;
  /** The menu can stay open for longer than one code. */
  const left = () => {
    const { validUntil, periodSeconds } = props.countdown;
    const passed = Math.max(0, Math.ceil((now() - validUntil) / period()));
    return secondsLeft({ validUntil: validUntil + passed * period(), periodSeconds }, now());
  };
  return (
    <span
      class="countdown"
      classList={{ ending: left() * 1_000 <= MIN_LEFT_MS }}
      aria-hidden="true"
    >{`${left()} s`}</span>
  );
}

/** One row. The frame decides about pointer and keys, this only paints. */
export function Option(props: OptionProps) {
  return (
    <div
      id={`option-${props.option.optionId}`}
      data-option={props.option.optionId}
      role="option"
      tabindex={-1}
      aria-selected={props.isActive}
      aria-posinset={props.position}
      aria-setsize={props.count}
      class="option"
    >
      <svg class="icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
        <path d={ICONS[props.option.kind]} />
      </svg>
      <span class="text">
        <span class="title">{props.option.title}</span>
        <span class="subtitle">{props.option.subtitle}</span>
        <Show when={props.option.savedHost}>
          <span class="saved">{`Saved for ${props.option.savedHost}`}</span>
        </Show>
      </span>
      <Show when={props.option.countdown}>
        {(countdown) => <TimeLeft countdown={countdown()} />}
      </Show>
    </div>
  );
}
