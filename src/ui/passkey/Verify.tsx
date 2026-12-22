import type { JSX } from "solid-js";
import type { Proof } from "@/src/protocol/messages.ts";
import { ConfirmPassword } from "../ConfirmPassword.tsx";
import { t } from "../i18n.ts";

export interface VerifyProps {
  readonly onSubmit: (password: string) => Promise<Proof>;
  readonly onConfirmed: () => void;
  readonly onCancel: () => void;
}

/** The master password again, before a passkey is used. */
export function Verify(props: VerifyProps): JSX.Element {
  return (
    <>
      <h1>{t("item.confirm")}</h1>
      <ConfirmPassword
        hint={t("passkey.verifyHint")}
        onSubmit={props.onSubmit}
        onConfirmed={props.onConfirmed}
        onCancel={props.onCancel}
      />
    </>
  );
}
