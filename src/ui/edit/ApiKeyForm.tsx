import { createSignal, type JSX } from "solid-js";
import { SecretInput, TextField } from "../controls.tsx";
import { t } from "../i18n.ts";
import { type Data, type PartProps, textOf, toValue } from "./draft.ts";

// The API key part: what it is for, the key itself and the websites it belongs to.

/** The addresses of the list, without anything that is not text. */
function domainsOf(data: Data): readonly string[] {
  const value = data["bound_domains"];
  if (!Array.isArray(value)) return [];
  return value.filter((it): it is string => typeof it === "string");
}

/** The lines of the text, without the empty ones. */
function domains(text: string): readonly string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

export function ApiKeyForm(props: PartProps): JSX.Element {
  const [isKeyShown, setKeyShown] = createSignal(false);
  const [isSecretShown, setSecretShown] = createSignal(false);
  // The text stays as it was typed, so the field is not reformatted while writing; only the
  // trimmed list leaves the form.
  const [domainsText, setDomainsText] = createSignal(domainsOf(props.data).join("\n"));

  return (
    <>
      <TextField
        label={t("field.service")}
        value={textOf(props.data, "service")}
        onInput={(value) => props.onChange({ service: toValue(value) })}
      />
      <SecretInput
        label={t("field.key")}
        value={textOf(props.data, "key")}
        onInput={(value) => props.onChange({ key: toValue(value) })}
        isShown={isKeyShown()}
        onToggle={() => setKeyShown(!isKeyShown())}
      />
      <SecretInput
        label={t("field.secret")}
        value={textOf(props.data, "secret")}
        onInput={(value) => props.onChange({ secret: toValue(value) })}
        isShown={isSecretShown()}
        onToggle={() => setSecretShown(!isSecretShown())}
      />
      <TextField
        label={t("field.endpoint")}
        value={textOf(props.data, "endpoint")}
        onInput={(value) => props.onChange({ endpoint: toValue(value) })}
      />
      <TextField
        label={t("field.bound_domains")}
        value={domainsText()}
        onInput={(value) => {
          setDomainsText(value);
          props.onChange({ bound_domains: domains(value) });
        }}
        multiline
      />
    </>
  );
}
