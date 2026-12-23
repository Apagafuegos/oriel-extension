import { createSignal, createUniqueId, type JSX } from "solid-js";
import { t } from "./i18n.ts";

export interface NewPasswordFields {
  /** `null` if the user still has to do something there. */
  read(): string | null;
  /** Says that the password is not good enough. */
  refuse(): void;
}
export interface NewPasswordProps {
  readonly label: string;
  readonly repeatLabel: string;
  readonly ref: (fields: NewPasswordFields) => void;
  /** Below the first field. */
  readonly children?: JSX.Element;
}

/** A master password that the user makes up. Typed twice, because nobody can recover it. */
export function NewPassword(props: NewPasswordProps): JSX.Element {
  const id = createUniqueId();
  let first: HTMLInputElement | undefined;
  let second: HTMLInputElement | undefined;
  const [isDifferent, setDifferent] = createSignal(false);
  const [isWeak, setWeak] = createSignal(false);
  const read = (): string | null => {
    const [value, repeated] = [first?.value ?? "", second?.value ?? ""];
    if (value === "") first?.focus();
    else if (repeated === "") second?.focus();
    else if (value !== repeated) {
      setDifferent(true);
      second?.select();
    } else return value;
    return null;
  };
  const refuse = (): void => {
    setWeak(true);
    first?.select();
  };
  props.ref({ read, refuse });

  const field = (name: string, label: string, ref: (it: HTMLInputElement) => void) => (
    <>
      <label class="label" for={`${id}-${name}`}>
        {label}
      </label>
      <input
        ref={ref}
        id={`${id}-${name}`}
        type="password"
        class="input"
        autocomplete="new-password"
        maxLength={1024}
        aria-invalid={name === "first" ? isWeak() : isDifferent()}
        aria-describedby={`${id}-${name}-note`}
        onInput={() => {
          setDifferent(false);
          setWeak(false);
        }}
      />
    </>
  );
  return (
    <>
      <div class="field">
        {field("first", props.label, (it) => {
          first = it;
        })}
        <div id={`${id}-first-note`}>
          <p class="error note-text" role="alert">
            {isWeak() ? t("account.weak") : null}
          </p>
          {props.children}
        </div>
      </div>
      <div class="field">
        {field("second", props.repeatLabel, (it) => {
          second = it;
        })}
        <p id={`${id}-second-note`} class="error note-text" role="alert">
          {isDifferent() ? t("account.mismatch") : null}
        </p>
      </div>
    </>
  );
}
