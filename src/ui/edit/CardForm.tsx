import { createSignal, type JSX } from "solid-js";
import { SecretInput, TextField } from "../controls.tsx";
import { t } from "../i18n.ts";
import { type PartProps, textOf, toValue } from "./draft.ts";

// The card part: who holds it, what brand it is, and its numbers.

export function CardForm(props: PartProps): JSX.Element {
  const [isNumberShown, setNumberShown] = createSignal(false);
  const [isCodeShown, setCodeShown] = createSignal(false);

  return (
    <>
      <TextField
        label={t("field.cardholder_name")}
        value={textOf(props.data, "cardholder_name")}
        onInput={(value) => props.onChange({ cardholder_name: toValue(value) })}
      />
      <TextField
        label={t("field.brand")}
        value={textOf(props.data, "brand")}
        onInput={(value) => props.onChange({ brand: toValue(value) })}
      />
      <SecretInput
        label={t("field.number")}
        value={textOf(props.data, "number")}
        onInput={(value) => props.onChange({ number: toValue(value) })}
        isShown={isNumberShown()}
        onToggle={() => setNumberShown(!isNumberShown())}
      />
      <TextField
        label={t("field.exp_month")}
        value={textOf(props.data, "exp_month")}
        onInput={(value) => props.onChange({ exp_month: toValue(value) })}
      />
      <TextField
        label={t("field.exp_year")}
        value={textOf(props.data, "exp_year")}
        onInput={(value) => props.onChange({ exp_year: toValue(value) })}
      />
      <SecretInput
        label={t("field.security_code")}
        value={textOf(props.data, "security_code")}
        onInput={(value) => props.onChange({ security_code: toValue(value) })}
        isShown={isCodeShown()}
        onToggle={() => setCodeShown(!isCodeShown())}
      />
    </>
  );
}
