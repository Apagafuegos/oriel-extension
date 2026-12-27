import {
  createEffect,
  createSignal,
  createUniqueId,
  type JSX,
  onCleanup,
  onMount,
  Show,
} from "solid-js";
import type { DesktopProblem, DesktopView } from "@/src/protocol/messages.ts";
import { type Client, codeOf } from "../client.ts";
import { errorText, t } from "../i18n.ts";
import { Pairing } from "./Pairing.tsx";

// The section of the options page for the connection to the desktop app.

export interface DesktopProps {
  readonly client: Pick<Client, "send" | "onDesktopChanged">;
  /** Asks the browser. Has to be called directly in the click, before anything is awaited. */
  readonly requestAccess: () => Promise<boolean>;
}

/** The messages of this section that carry nothing. */
type DesktopMessage =
  "desktop/pair" | "desktop/connect" | "desktop/confirm" | "desktop/disconnect" | "desktop/unpair";

/** The text for a problem, or `null` when the state already says enough. */
function problemText(problem: DesktopProblem, isPaired: boolean): string | null {
  switch (problem) {
    case "not-installed":
      return t("desktop.notInstalled");
    case "not-running":
      return t("desktop.notRunning");
    case "not-allowed":
      return t("desktop.notAllowed");
    case "identity-changed":
      return t("desktop.changed");
    case "failed":
      return t("desktop.failed");
    case "closed":
      // Once paired, "Not connected" stands there. Otherwise, a pairing has ended.
      return isPaired ? null : t("desktop.failed");
  }
}

export function Desktop(props: DesktopProps): JSX.Element {
  let section: HTMLElement | undefined;
  const headingId = createUniqueId();
  const [view, setView] = createSignal<DesktopView | null>(null);
  const [failure, setFailure] = createSignal<unknown>(null);
  const [isDenied, setDenied] = createSignal(false);
  const [isBusy, setBusy] = createSignal(false);
  // A change that arrived first is newer than the answer of the load.
  let hasView = false;

  const show = (next: DesktopView): void => {
    hasView = true;
    setFailure(null);
    setDenied(false);
    setView(next);
  };

  onMount(() => {
    onCleanup(props.client.onDesktopChanged(show));
    void (async () => {
      try {
        const answer = await props.client.send("desktop/state", {});
        if (!hasView) show(answer);
      } catch (problem) {
        setFailure(problem);
      }
    })();
  });

  /** Sends one request, asking the browser first when the host needs its permission. */
  async function send(type: DesktopMessage, needsAccess = false): Promise<void> {
    setBusy(true);
    setFailure(null);
    setDenied(false);
    try {
      // The browser only shows its own prompt while the click is still running.
      if (needsAccess && !(await props.requestAccess())) {
        setDenied(true);
        return;
      }
      await props.client.send(type, {});
    } catch (problem) {
      setFailure(problem);
    } finally {
      setBusy(false);
    }
  }

  const status = (): string | null => view()?.state.status ?? null;
  const isPaired = (): boolean => view()?.isPaired ?? false;
  const problemOf = (): DesktopProblem | null => {
    const current = view()?.state;
    return current?.status === "off" ? current.problem : null;
  };
  const comparing = (): Extract<DesktopView["state"], { status: "comparing" }> | null => {
    const current = view()?.state;
    return current?.status === "comparing" ? current : null;
  };

  // The extension has started again in the middle of connecting, and opened this page at the top.
  createEffect(() => {
    const isGoingOn = status() === "connecting" || status() === "comparing";
    if (isGoingOn && location.hash === "#desktop") section?.scrollIntoView({ block: "center" });
  });

  /** The one line that is wrong, or `null`. */
  const alertText = (): string | null => {
    if (failure() !== null) return errorText(codeOf(failure()));
    if (isDenied()) return t("desktop.notAllowed");
    const problem = problemOf();
    return problem === null ? null : problemText(problem, isPaired());
  };

  return (
    <section ref={section} class="form" aria-labelledby={headingId}>
      <h2 class="title" id={headingId}>
        {t("desktop.title")}
      </h2>
      <Show when={alertText()}>
        {(text) => (
          <p class="error" role="alert">
            {text()}
          </p>
        )}
      </Show>
      <Show when={view() !== null}>
        <Show when={status() === "off"}>
          <Show
            when={!isPaired()}
            fallback={
              <>
                <p>{t("desktop.notConnected")}</p>
                <button
                  type="button"
                  class="button"
                  disabled={isBusy()}
                  onClick={() =>
                    void send(
                      problemOf() === "identity-changed" ? "desktop/pair" : "desktop/connect",
                      true,
                    )
                  }
                >
                  {t(problemOf() === "identity-changed" ? "desktop.connect" : "desktop.tryAgain")}
                </button>
                <button
                  type="button"
                  class="button"
                  disabled={isBusy()}
                  onClick={() => void send("desktop/unpair")}
                >
                  {t("desktop.remove")}
                </button>
              </>
            }
          >
            <p>{t("desktop.about")}</p>
            <button
              type="button"
              class="button"
              disabled={isBusy()}
              onClick={() => void send("desktop/pair", true)}
            >
              {t("desktop.connect")}
            </button>
          </Show>
        </Show>
        <Show when={status() === "connecting"}>
          <p role="status">{t("desktop.connecting")}</p>
          <button
            type="button"
            class="button"
            disabled={isBusy()}
            onClick={() => void send("desktop/disconnect")}
          >
            {t("action.cancel")}
          </button>
        </Show>
        <Show when={comparing()}>
          {(current) => (
            <Pairing
              words={current().words}
              isConfirmed={current().isConfirmed}
              onConfirm={() => void send("desktop/confirm")}
              onCancel={() => void send("desktop/disconnect")}
            />
          )}
        </Show>
        <Show when={status() === "connected"}>
          <p>{t("desktop.connected")}</p>
          <button
            type="button"
            class="button"
            disabled={isBusy()}
            onClick={() => void send("desktop/unpair")}
          >
            {t("desktop.remove")}
          </button>
        </Show>
      </Show>
    </section>
  );
}
