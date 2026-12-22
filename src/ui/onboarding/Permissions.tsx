import { createSignal, type JSX } from "solid-js";
import { t } from "../i18n.ts";

export interface PermissionsProps {
  /** Asks the browser. Has to run directly in the click. */
  readonly requestAccess: () => Promise<boolean>;
  readonly onDone: () => void;
}

export function Permissions(props: PermissionsProps): JSX.Element {
  const [isBusy, setBusy] = createSignal(false);

  function allow(): void {
    if (isBusy()) return;
    setBusy(true);
    // The browser only shows its prompt during the click, so this call must not wait for anything.
    void props.requestAccess().then(
      (granted) => {
        setBusy(false);
        if (granted) props.onDone();
      },
      () => setBusy(false),
    );
  }

  return (
    <section class="form">
      <h1 class="title">{t("settings.access")}</h1>
      <p>{t("setup.permission")}</p>
      <button type="button" class="button primary" disabled={isBusy()} onClick={() => allow()}>
        {t("settings.allowAccess")}
      </button>
      <button type="button" class="button" onClick={() => props.onDone()}>
        {t("setup.later")}
      </button>
    </section>
  );
}
