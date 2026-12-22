import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  type JSX,
  on,
  Show,
} from "solid-js";
import type { Payload } from "@/src/protocol/messages.ts";
import { type Client, codeOf } from "./client.ts";
import { Checkbox, IconButton, TextField } from "./controls.tsx";
import { errorText, t } from "./i18n.ts";

// The generator view. It asks the background for a password, shows how strong it is, and keeps one
// in the history before it is copied or handed to a form.

type Options = Payload<"generator/generate">["options"];
type Style = Options["style"];

export interface GeneratorProps {
  readonly client: Pick<Client, "send">;
  /** Only when a form asked for a password. Without it, there is no button to use it. */
  readonly onUse?: (password: string) => void;
  readonly onOpenHistory: () => void;
}

/** Bits to the text of a level: below 50 weak, below 70 fair, below 100 strong, otherwise excellent. */
export function levelOf(bits: number): "weak" | "fair" | "strong" | "excellent" {
  if (bits < 50) return "weak";
  if (bits < 70) return "fair";
  if (bits < 100) return "strong";
  return "excellent";
}

/** A meter cannot show more, and nobody can tell the difference above this. */
const MAX_BITS = 128;

export function Generator(props: GeneratorProps): JSX.Element {
  const [style, setStyle] = createSignal<Style>("password");
  const [length, setLength] = createSignal(20);
  const [uppercase, setUppercase] = createSignal(true);
  const [lowercase, setLowercase] = createSignal(true);
  const [digits, setDigits] = createSignal(true);
  const [symbols, setSymbols] = createSignal(true);
  const [words, setWords] = createSignal(6);
  const [separator, setSeparator] = createSignal("-");
  const [capitalize, setCapitalize] = createSignal(false);
  const [value, setValue] = createSignal("");
  const [bits, setBits] = createSignal(0);
  const [error, setError] = createSignal<string | null>(null);
  const [isKeeping, setKeeping] = createSignal(false);
  const [notice, setNotice] = createSignal<string | null>(null);
  const styleGroup = createUniqueId();
  const lengthId = createUniqueId();
  const wordsId = createUniqueId();
  // The newest request. An answer of an older one is dropped, whatever order they arrive in.
  let version = 0;

  const options = createMemo<Options>(() =>
    style() === "password"
      ? {
          style: "password",
          length: length(),
          uppercase: uppercase(),
          lowercase: lowercase(),
          digits: digits(),
          symbols: symbols(),
        }
      : {
          style: "passphrase",
          words: words(),
          separator: separator(),
          capitalize: capitalize(),
        },
  );
  const checkedCount = createMemo(
    () => [uppercase(), lowercase(), digits(), symbols()].filter(Boolean).length,
  );
  // The last rule that is on cannot be switched off, or there would be nothing to build from.
  const isLastRule = (isOn: boolean) => isOn && checkedCount() === 1;
  const level = () => t(`generator.${levelOf(bits())}`);
  const strength = () => t("generator.strength", { level: level() });
  const isReady = () => value() !== "" && !isKeeping();

  /** `VaultLocked` needs no text here: the lock view already explains it. */
  function errorMessage(failure: unknown): string | null {
    const code = codeOf(failure);
    return code === "VaultLocked" ? null : errorText(code);
  }

  function generate(current: Options): void {
    const mine = ++version;
    // It was about the previous password.
    setNotice(null);
    void props.client.send("generator/generate", { options: current }).then(
      (answer) => {
        if (mine !== version) return;
        setValue(answer.value);
        setBits(answer.bits);
        setError(null);
      },
      (failure: unknown) => {
        if (mine !== version) return;
        setError(errorMessage(failure));
      },
    );
  }

  // On mount and after every change of an option. There is no debounce: the view is small.
  createEffect(on(options, (current) => generate(current)));

  /** Stores the password first, so that a used password can never be lost. */
  async function keep(copy: boolean): Promise<void> {
    const password = value();
    if (password === "" || isKeeping()) return;
    setKeeping(true);
    setError(null);
    try {
      await props.client.send("generator/keep", { value: password, copy });
      if (copy) setNotice(t("clipboard.copied", { label: t("generator.password") }));
      else props.onUse?.(password);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setKeeping(false);
    }
  }

  return (
    <div class="generator">
      <div class="view-header">
        <h1 class="view-title">{t("generator.title")}</h1>
        <IconButton
          icon="action.history"
          label={t("generator.history")}
          onClick={() => props.onOpenHistory()}
        />
      </div>
      <div class="form">
        <p class="error" role="alert">
          {error()}
        </p>
        <output class="generated">{value()}</output>
        <div class="field">
          <meter
            min="0"
            max={MAX_BITS}
            value={Math.min(bits(), MAX_BITS)}
            aria-label={strength()}
          />
          <p class="note-text">{strength()}</p>
        </div>
        <div class="actions">
          <button type="button" class="button" onClick={() => generate(options())}>
            {t("generator.again")}
          </button>
          <button
            type="button"
            class="button primary"
            disabled={!isReady()}
            onClick={() => void keep(true)}
          >
            {t("action.copy")}
          </button>
          <Show when={props.onUse !== undefined}>
            <button
              type="button"
              class="button"
              disabled={!isReady()}
              onClick={() => void keep(false)}
            >
              {t("generator.use")}
            </button>
          </Show>
        </div>
        <fieldset class="segments">
          <legend class="visually-hidden">{t("generator.title")}</legend>
          <label class="check">
            <input
              type="radio"
              name={styleGroup}
              checked={style() === "password"}
              onChange={() => setStyle("password")}
            />
            <span>{t("generator.password")}</span>
          </label>
          <label class="check">
            <input
              type="radio"
              name={styleGroup}
              checked={style() === "passphrase"}
              onChange={() => setStyle("passphrase")}
            />
            <span>{t("generator.passphrase")}</span>
          </label>
        </fieldset>
        <Show
          when={style() === "password"}
          fallback={
            <>
              <div class="field">
                <div class="field-row">
                  <label class="label grow" for={wordsId}>
                    {t("generator.words")}
                  </label>
                  <output for={wordsId}>{words()}</output>
                </div>
                <input
                  id={wordsId}
                  type="range"
                  min="3"
                  max="10"
                  value={words()}
                  onInput={(event) => setWords(event.currentTarget.valueAsNumber)}
                />
              </div>
              <TextField
                label={t("generator.separator")}
                value={separator()}
                onInput={(it) => setSeparator(it)}
                maxLength={4}
              />
              <Checkbox
                label={t("generator.capitalize")}
                checked={capitalize()}
                onChange={(isOn) => setCapitalize(isOn)}
              />
            </>
          }
        >
          <div class="field">
            <div class="field-row">
              <label class="label grow" for={lengthId}>
                {t("generator.length")}
              </label>
              <output for={lengthId}>{length()}</output>
            </div>
            <input
              id={lengthId}
              type="range"
              min="8"
              max="64"
              value={length()}
              onInput={(event) => setLength(event.currentTarget.valueAsNumber)}
            />
          </div>
          <Checkbox
            label={t("generator.uppercase")}
            checked={uppercase()}
            disabled={isLastRule(uppercase())}
            onChange={(isOn) => setUppercase(isOn)}
          />
          <Checkbox
            label={t("generator.lowercase")}
            checked={lowercase()}
            disabled={isLastRule(lowercase())}
            onChange={(isOn) => setLowercase(isOn)}
          />
          <Checkbox
            label={t("generator.digits")}
            checked={digits()}
            disabled={isLastRule(digits())}
            onChange={(isOn) => setDigits(isOn)}
          />
          <Checkbox
            label={t("generator.symbols")}
            checked={symbols()}
            disabled={isLastRule(symbols())}
            onChange={(isOn) => setSymbols(isOn)}
          />
        </Show>
      </div>
      <div role="status" class="toast">
        {notice()}
      </div>
    </div>
  );
}
