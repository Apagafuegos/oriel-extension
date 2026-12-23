import { createSignal, onCleanup, onMount, Show } from "solid-js";
import type { Countdown } from "@/src/protocol/messages.ts";
import { IconButton } from "../controls.tsx";
import { t } from "../i18n.ts";

// A one-time code. It changes with the clock, so it asks again when the current one ends.

export interface TotpFieldProps {
  readonly label: string;
  readonly reveal: () => Promise<{ readonly value: string; readonly countdown?: Countdown }>;
  readonly onCopy: () => void;
  readonly onError: (error: unknown) => void;
}

/** Two updates a second keep the shown seconds close to the clock. */
const TICK_MS = 500;

export function TotpField(props: TotpFieldProps) {
  const [code, setCode] = createSignal<string | null>(null);
  const [countdown, setCountdown] = createSignal<Countdown | null>(null);
  const [now, setNow] = createSignal(Date.now());
  const [isAsking, setAsking] = createSignal(false);
  let timer: ReturnType<typeof setInterval> | undefined;
  // `clearInterval` is enough in a page, but a disposed guard also stops a tick that fake timers
  // still deliver, so no request can follow an unmounted view.
  let stopped = false;
  const seconds = () => {
    const left = countdown();
    return left === null ? 0 : Math.max(0, Math.ceil((left.validUntil - now()) / 1000));
  };
  async function ask(): Promise<void> {
    // One request at a time, so a slow answer cannot pile up requests.
    if (isAsking()) return;
    setAsking(true);
    try {
      const reply = await props.reveal();
      setCode(reply.value);
      setNow(Date.now());
      setCountdown(reply.countdown ?? null);
      // Without a countdown there is nothing to wait for, and so nothing to ask again.
      if (reply.countdown === undefined) clearInterval(timer);
    } catch (failure) {
      clearInterval(timer);
      props.onError(failure);
    } finally {
      setAsking(false);
    }
  }
  timer = setInterval(() => {
    if (stopped) return;
    setNow(Date.now());
    if (seconds() === 0) void ask();
  }, TICK_MS);
  onCleanup(() => {
    stopped = true;
    clearInterval(timer);
  });
  onMount(() => void ask());
  return (
    <>
      <Show when={code()}>
        {(shown) => {
          const middle = Math.ceil(shown().length / 2);
          return (
            <span class="value totp">
              <code>
                {shown().slice(0, middle)}
                {/* Only a visual gap: screen readers get the code without it. */}
                <span aria-hidden="true"> </span>
                {shown().slice(middle)}
              </code>
              {/* Not a live region: the countdown would interrupt the user twice a second. */}
              <span class="note-text">{t("totp.expiresIn", { seconds: seconds() })}</span>
            </span>
          );
        }}
      </Show>
      <IconButton
        icon="action.copy"
        label={`${t("action.copy")}: ${props.label}`}
        onClick={() => props.onCopy()}
      />
    </>
  );
}
