import { createSignal, createUniqueId, type JSX, onMount, Show } from "solid-js";
import type { Payload, Settings } from "@/src/protocol/messages.ts";
import { Checkbox, Select } from "../controls.tsx";
import { t } from "../i18n.ts";

// The sections of the options page. The page loads the settings and owns them; a section only
// reports the keys that the user changed.

export interface SettingsSectionProps {
  readonly settings: Settings;
  readonly onChange: (change: Payload<"settings/update">) => void;
}

/** Whether the extension may read the clipboard. Only the browser knows, and the user decides there. */
export interface ClipboardAccess {
  isAllowed(): Promise<boolean>;
  /** Has to run directly in the click, before anything is awaited. */
  request(): Promise<boolean>;
  drop(): Promise<boolean>;
}

/** What the user may pick. Locking has no "never". */
const LOCK_AFTER_MINUTES: readonly number[] = [1, 5, 15, 30, 60, 240, 1440];
const CLIPBOARD_SECONDS: readonly number[] = [0, 10, 30, 60, 120];

/** Adds a stored value that is not one of the choices, in its place among them. */
function choicesOf(defaults: readonly number[], stored: number): readonly number[] {
  const all = defaults.includes(stored) ? [...defaults] : [...defaults, stored];
  return all.sort((left, right) => left - right);
}

const lockText = (minutes: number): string =>
  minutes < 60
    ? t("settings.minutes", { count: minutes })
    : t("settings.hours", { count: minutes / 60 });

const clipboardText = (seconds: number): string =>
  seconds === 0 ? t("settings.never") : t("settings.seconds", { count: seconds });

/**
 * Reading shows whether the clipboard still holds the secret. Without it, clearing removes whatever
 * is there.
 */
function OnlyOwnClipboard(props: {
  readonly access: ClipboardAccess;
  readonly disabled: boolean;
}): JSX.Element {
  // Also reports a value that stays the same, or a refusal would leave the box checked.
  const [isAllowed, setAllowed] = createSignal(false, { equals: false });
  const show = () => props.access.isAllowed().then(setAllowed);
  onMount(() => void show());
  return (
    <Checkbox
      label={t("settings.onlyOwnClipboard")}
      checked={isAllowed()}
      disabled={props.disabled}
      onChange={(checked) =>
        void (checked ? props.access.request() : props.access.drop()).then(show, show)
      }
    />
  );
}

export interface SecurityProps extends SettingsSectionProps {
  /** Missing in Safari, which cannot read the clipboard. */
  readonly clipboardAccess?: ClipboardAccess | undefined;
}

export function Security(props: SecurityProps): JSX.Element {
  const headingId = createUniqueId();
  const optionsOf = (
    defaults: readonly number[],
    stored: number,
    text: (value: number) => string,
  ): readonly (readonly [string, string])[] =>
    choicesOf(defaults, stored).map((value) => [String(value), text(value)] as const);

  return (
    <section class="form" aria-labelledby={headingId}>
      <h2 class="title" id={headingId}>
        {t("settings.security")}
      </h2>
      <Select
        label={t("settings.lockAfter")}
        value={String(props.settings.lockAfterMinutes)}
        options={optionsOf(LOCK_AFTER_MINUTES, props.settings.lockAfterMinutes, lockText)}
        onChange={(value) => props.onChange({ lockAfterMinutes: Number(value) })}
      />
      <Select
        label={t("settings.clipboard")}
        value={String(props.settings.clipboardClearSeconds)}
        options={optionsOf(CLIPBOARD_SECONDS, props.settings.clipboardClearSeconds, clipboardText)}
        onChange={(value) => props.onChange({ clipboardClearSeconds: Number(value) })}
      />
      <Show when={props.clipboardAccess}>
        {(access) => (
          <OnlyOwnClipboard
            access={access()}
            disabled={props.settings.clipboardClearSeconds === 0}
          />
        )}
      </Show>
      <Checkbox
        label={t("settings.lockWithDesktop")}
        checked={props.settings.lockWithDesktop}
        onChange={(checked) => props.onChange({ lockWithDesktop: checked })}
      />
    </section>
  );
}
