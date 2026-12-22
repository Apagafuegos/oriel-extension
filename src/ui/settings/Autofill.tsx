import { createUniqueId, type JSX } from "solid-js";
import type { SessionState } from "@/src/protocol/messages.ts";
import { Checkbox } from "../controls.tsx";
import { t } from "../i18n.ts";
import type { SettingsSectionProps } from "./Security.tsx";

export interface AutofillProps extends SettingsSectionProps {
  readonly mode: SessionState["mode"];
  /** Asks the browser. Has to run directly in the click, before anything is awaited. */
  readonly onAllowAccess: () => void;
  readonly onDropAccess: () => void;
}

export function Autofill(props: AutofillProps): JSX.Element {
  const headingId = createUniqueId();
  const isFull = (): boolean => props.mode === "full";

  return (
    <section class="form" aria-labelledby={headingId}>
      <h2 class="title" id={headingId}>
        {t("settings.autofill")}
      </h2>
      <div class="field">
        <h3 class="label">{t("settings.access")}</h3>
        <p>{isFull() ? t("settings.accessFull") : t("settings.accessMinimal")}</p>
        <div>
          {/* The browser only shows its own permission prompt while the click is still running. */}
          <button
            type="button"
            class={isFull() ? "button" : "button primary"}
            onClick={() => (isFull() ? props.onDropAccess() : props.onAllowAccess())}
          >
            {isFull() ? t("settings.dropAccess") : t("settings.allowAccess")}
          </button>
        </div>
      </div>
      <Checkbox
        label={t("settings.inlineMenu")}
        checked={props.settings.inlineMenu}
        onChange={(checked) => props.onChange({ inlineMenu: checked })}
      />
      <Checkbox
        label={t("settings.accessibleMenu")}
        checked={props.settings.accessibleMenu}
        disabled={!props.settings.inlineMenu}
        onChange={(checked) => props.onChange({ accessibleMenu: checked })}
      />
      <Checkbox
        label={t("settings.continueSignIn")}
        checked={props.settings.continueSignIn}
        onChange={(checked) => props.onChange({ continueSignIn: checked })}
      />
      <Checkbox
        label={t("settings.copyTotp")}
        checked={props.settings.copyTotpAfterFill}
        onChange={(checked) => props.onChange({ copyTotpAfterFill: checked })}
      />
      <Checkbox
        label={t("settings.passkeyUpgrades")}
        checked={props.settings.passkeyUpgrades}
        onChange={(checked) => props.onChange({ passkeyUpgrades: checked })}
      />
    </section>
  );
}
