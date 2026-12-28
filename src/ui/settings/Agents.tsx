import { createSignal, createUniqueId, type JSX, Show } from "solid-js";
import { Checkbox } from "../controls.tsx";
import { t } from "../i18n.ts";
import type { SettingsSectionProps } from "./Security.tsx";

// Lets the user turn on fills for agents. What such a fill cannot prevent comes first, and has to be
// acknowledged. Turning it off takes one click.

export interface AgentsProps extends SettingsSectionProps {
  /** Asks the browser, so it has to be called during the click. */
  readonly requestRecords?: (() => Promise<boolean>) | undefined;
}

export function Agents(props: AgentsProps): JSX.Element {
  const headingId = createUniqueId();
  const [isReading, setReading] = createSignal(false);
  const [isUnderstood, setUnderstood] = createSignal(false);
  const close = (): void => {
    setReading(false);
    setUnderstood(false);
  };
  async function turnOn(): Promise<void> {
    const isAllowed = (await props.requestRecords?.().catch(() => false)) ?? true;
    if (!isAllowed) return;
    close();
    props.onChange({ agentFill: true });
  }
  const limits = () => (
    <>
      <p>{t("agents.limit")}</p>
      <p>{t("agent.fill.exposure")}</p>
      <p>{t("agents.account")}</p>
      <p>{t("agent.fill.separateProfile")}</p>
    </>
  );

  return (
    <section class="form" aria-labelledby={headingId}>
      <h2 class="title" id={headingId}>
        {t("agents.title")}
      </h2>
      <Show
        when={!props.settings.agentFill}
        fallback={
          <>
            <p>{t("agents.on")}</p>
            {limits()}
            <div>
              <button
                type="button"
                class="button"
                onClick={() => props.onChange({ agentFill: false })}
              >
                {t("agents.turnOff")}
              </button>
            </div>
          </>
        }
      >
        <p>{t("agents.about")}</p>
        <Show
          when={isReading()}
          fallback={
            <div>
              <button type="button" class="button" onClick={() => setReading(true)}>
                {t("agents.turnOn")}
              </button>
            </div>
          }
        >
          {limits()}
          <Checkbox
            label={t("agents.understood")}
            checked={isUnderstood()}
            onChange={setUnderstood}
          />
          <div class="actions">
            <button type="button" class="button" onClick={close}>
              {t("action.cancel")}
            </button>
            <button
              type="button"
              class="button primary"
              disabled={!isUnderstood()}
              onClick={() => void turnOn()}
            >
              {t("agents.turnOn")}
            </button>
          </div>
        </Show>
      </Show>
    </section>
  );
}
