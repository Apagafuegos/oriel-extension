import { createSignal, onCleanup, Show } from "solid-js";
import { IconButton } from "../controls.tsx";
import { Icon } from "../Icon.tsx";
import { t } from "../i18n.ts";

// One secret of an item: hidden until the user asks for it, and hidden again by itself.

export interface SecretFieldProps {
  readonly label: string;
  /** Rejects with a `ProtocolError` when the vault does not give the value. */
  readonly reveal: () => Promise<string>;
  readonly onCopy: () => void;
  readonly onError: (error: unknown) => void;
}

/** Long enough to read the value, short enough that it does not stay on a shared screen. */
const SHOWN_MS = 30_000;
/** Always the same length, so that it does not tell how long the secret is. */
const HIDDEN = "••••••••";

export function SecretField(props: SecretFieldProps) {
  const [value, setValue] = createSignal<string | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const hide = () => {
    clearTimeout(timer);
    timer = undefined;
    // Forgetting the value here is what takes it out of the DOM again.
    setValue(null);
  };
  onCleanup(() => clearTimeout(timer));
  async function show(): Promise<void> {
    try {
      const revealed = await props.reveal();
      setValue(revealed);
      clearTimeout(timer);
      timer = setTimeout(hide, SHOWN_MS);
    } catch (failure) {
      props.onError(failure);
    }
  }
  const isShown = () => value() !== null;
  return (
    <>
      <Show
        when={value()}
        fallback={
          <code class="value" aria-hidden="true">
            {HIDDEN}
          </code>
        }
      >
        {(shown) => <code class="value">{shown()}</code>}
      </Show>
      {/* The toggle needs `aria-pressed`, which `IconButton` does not carry. */}
      <button
        type="button"
        class="icon-button"
        aria-label={`${t(isShown() ? "action.conceal" : "action.reveal")}: ${props.label}`}
        aria-pressed={isShown()}
        onClick={() => {
          if (isShown()) hide();
          else void show();
        }}
      >
        <Icon name={isShown() ? "action.conceal" : "action.reveal"} />
      </button>
      <IconButton
        icon="action.copy"
        label={`${t("action.copy")}: ${props.label}`}
        onClick={() => props.onCopy()}
      />
    </>
  );
}
