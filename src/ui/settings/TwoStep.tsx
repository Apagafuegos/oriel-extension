import {
  createSignal,
  createUniqueId,
  For,
  type JSX,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js";
import type { TwoStepSetup, TwoStep as TwoStepState } from "@/src/protocol/messages.ts";
import { ConfirmPassword } from "../ConfirmPassword.tsx";
import { type Client, codeOf } from "../client.ts";
import { TextField } from "../controls.tsx";
import { errorText, t } from "../i18n.ts";
import { QrCode } from "../QrCode.tsx";

export interface TwoStepProps {
  readonly client: Pick<Client, "send">;
  /** The user has begun something. */
  readonly onStart: () => void;
}

/** What the section asks or shows, instead of its buttons. */
type View =
  | { readonly name: "confirm"; readonly action: "turn-on" | "new-codes" | "turn-off" }
  | { readonly name: "scan"; readonly setup: TwoStepSetup }
  | { readonly name: "codes"; readonly codes: readonly string[] };
const HINTS = {
  "turn-on": "item.confirm",
  "new-codes": "twoStep.newCodesHint",
  "turn-off": "item.confirm",
} as const;

export function TwoStep(props: TwoStepProps): JSX.Element {
  const headingId = createUniqueId();
  let heading: HTMLHeadingElement | undefined;
  const [state, setState] = createSignal<TwoStepState | null>(null);
  const [view, setView] = createSignal<View | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  async function load(): Promise<void> {
    try {
      setState(await props.client.send("two-step/get", {}));
      setError(null);
    } catch (failure) {
      setError(errorText(codeOf(failure)));
    }
  }
  onMount(() => void load());

  function show(next: View | null): void {
    setView(next);
    if (next !== null) props.onStart();
    // What had the focus is gone.
    if (next?.name !== "confirm") heading?.focus();
  }
  async function confirm(
    action: Extract<View, { name: "confirm" }>["action"],
    password: string,
  ): Promise<View | null> {
    const { client } = props;
    if (action === "turn-on") {
      return { name: "scan", setup: await client.send("two-step/start", { password }) };
    }
    if (action === "new-codes") {
      return {
        name: "codes",
        codes: (await client.send("two-step/new-codes", { password })).codes,
      };
    }
    await client.send("two-step/disable", { password });
    return null;
  }
  function done(next: View | null): void {
    show(next);
    if (next?.name !== "scan") void load();
  }

  return (
    <section class="form" aria-labelledby={headingId}>
      <h2 class="title" id={headingId} ref={heading} tabIndex={-1}>
        {t("twoStep.title")}
      </h2>
      <p class="error" role="alert">
        {error()}
      </p>
      <Switch
        fallback={
          <Show when={state()}>
            {(it) => (
              <Show
                when={it().isOn}
                fallback={
                  <>
                    <p>{t("twoStep.off")}</p>
                    <div>
                      <button
                        type="button"
                        class="button"
                        onClick={() => show({ name: "confirm", action: "turn-on" })}
                      >
                        {t("twoStep.turnOn")}
                      </button>
                    </div>
                  </>
                }
              >
                <p>{t("twoStep.on", { count: it().codesLeft })}</p>
                <div class="buttons">
                  <button
                    type="button"
                    class="button"
                    onClick={() => show({ name: "confirm", action: "new-codes" })}
                  >
                    {t("twoStep.newCodes")}
                  </button>
                  <button
                    type="button"
                    class="button danger"
                    onClick={() => show({ name: "confirm", action: "turn-off" })}
                  >
                    {t("twoStep.turnOff")}
                  </button>
                </div>
              </Show>
            )}
          </Show>
        }
      >
        <Match when={asView(view(), "confirm")} keyed>
          {({ action }) => {
            let next: View | null = null;
            return (
              <ConfirmPassword
                hint={t(HINTS[action])}
                onSubmit={async (password) => {
                  next = await confirm(action, password);
                  return { isConfirmed: true, retryAt: null };
                }}
                onConfirmed={() => done(next)}
                onCancel={() => show(null)}
              />
            );
          }}
        </Match>
        <Match when={asView(view(), "scan")} keyed>
          {({ setup }) => (
            <Scan
              {...{ setup, client: props.client }}
              onEnabled={(codes) => done({ name: "codes", codes })}
              onCancel={() => show(null)}
            />
          )}
        </Match>
        <Match when={asView(view(), "codes")} keyed>
          {({ codes }) => <Codes client={props.client} codes={codes} onDone={() => show(null)} />}
        </Match>
      </Switch>
    </section>
  );
}
const asView = <N extends View["name"]>(view: View | null, name: N) =>
  view?.name === name ? (view as Extract<View, { name: N }>) : null;

function Scan(props: {
  readonly client: Pick<Client, "send">;
  readonly setup: TwoStepSetup;
  readonly onEnabled: (codes: readonly string[]) => void;
  readonly onCancel: () => void;
}): JSX.Element {
  let field: HTMLInputElement | HTMLTextAreaElement | undefined;
  const [code, setCode] = createSignal("");
  const [error, setError] = createSignal<string | null>(null);
  const [isBusy, setBusy] = createSignal(false);

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const typed = code().replace(/\s+/g, "");
    if (typed === "") return field?.focus();
    if (isBusy()) return;
    setBusy(true);
    setError(null);
    try {
      const { proof, key } = props.setup;
      const { codes } = await props.client.send("two-step/enable", { proof, key, code: typed });
      props.onEnabled(codes);
    } catch (failure) {
      setError(errorText(codeOf(failure)));
      field?.select();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form class="fields" noValidate onSubmit={(event) => void submit(event)}>
      <p>{t("twoStep.scan")}</p>
      <QrCode text={props.setup.uri} label={t("twoStep.qr")} />
      <div class="field">
        <span class="label">{t("twoStep.key")}</span>
        <code class="value">{props.setup.key.replace(/(.{4})(?=.)/g, "$1 ")}</code>
      </div>
      <TextField
        label={t("setup.totp")}
        autocomplete="one-time-code"
        maxLength={64}
        value={code()}
        onInput={setCode}
        ref={(it) => {
          field = it;
        }}
      />
      <p class="error" role="alert">
        {error()}
      </p>
      <div class="actions">
        <button type="button" class="button" onClick={() => props.onCancel()}>
          {t("action.cancel")}
        </button>
        <button type="submit" class="button primary" disabled={isBusy()}>
          {t("twoStep.turnOn")}
        </button>
      </div>
    </form>
  );
}

function Codes(props: {
  readonly client: Pick<Client, "send">;
  readonly codes: readonly string[];
  readonly onDone: () => void;
}): JSX.Element {
  const [notice, setNotice] = createSignal<string | null>(null);
  const copy = () =>
    props.client.send("clipboard/copy", { text: props.codes.join("\n") }).then(
      () => setNotice(t("clipboard.copied", { label: t("twoStep.codes") })),
      () => setNotice(t("popup.failed")),
    );
  // Nobody can show them again.
  const warn = (event: BeforeUnloadEvent) => event.preventDefault();
  addEventListener("beforeunload", warn);
  onCleanup(() => removeEventListener("beforeunload", warn));
  return (
    <div class="fields">
      <h3 class="label">{t("twoStep.codes")}</h3>
      <p>{t("twoStep.codesHint")}</p>
      <ul class="codes">
        <For each={props.codes}>{(code) => <li>{code}</li>}</For>
      </ul>
      <p class="status" role="status">
        {notice()}
      </p>
      <div class="actions">
        <button type="button" class="button" onClick={() => void copy()}>
          {t("action.copy")}
        </button>
        <button type="button" class="button primary" onClick={() => props.onDone()}>
          {t("twoStep.saved")}
        </button>
      </div>
    </div>
  );
}
