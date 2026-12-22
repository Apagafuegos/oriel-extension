import { createSignal, type JSX } from "solid-js";
import { IconButton, SecretInput, Select, TextField } from "../controls.tsx";
import { t } from "../i18n.ts";
import { type PartProps, textOf, toValue } from "./draft.ts";

// The SSH key part: the algorithm, the two keys, their fingerprint and the passphrase.

const KNOWN: readonly (readonly [string, string])[] = [
  ["ed25519", "Ed25519"],
  ["rsa", "RSA"],
  ["ecdsa", "ECDSA"],
];

const algorithmOf = (data: PartProps["data"]): string => textOf(data, "algorithm");

/** An algorithm that the form does not know stays as an option with its own text. */
function algorithmOptions(algorithm: string): readonly (readonly [string, string])[] {
  return KNOWN.some(([value]) => value === algorithm) ? KNOWN : [...KNOWN, [algorithm, algorithm]];
}

export function SshKeyForm(props: PartProps): JSX.Element {
  const [isPrivateKeyShown, setPrivateKeyShown] = createSignal(false);
  const [isPassphraseShown, setPassphraseShown] = createSignal(false);

  return (
    <>
      <Select
        label={t("field.algorithm")}
        value={algorithmOf(props.data)}
        options={algorithmOptions(algorithmOf(props.data))}
        onChange={(value) => props.onChange({ algorithm: value })}
      />
      <TextField
        label={t("field.public_key")}
        value={textOf(props.data, "public_key")}
        onInput={(value) => props.onChange({ public_key: value })}
        multiline
      />
      <TextField
        label={t("field.fingerprint")}
        value={textOf(props.data, "fingerprint")}
        onInput={(value) => props.onChange({ fingerprint: value })}
      />
      {/* A hidden key still needs its line breaks, so it stays a textarea and is concealed with
          the style instead of with the input type. */}
      <div
        class={isPrivateKeyShown() ? undefined : "concealed"}
        style={isPrivateKeyShown() ? undefined : "-webkit-text-security: disc"}
      >
        <TextField
          label={t("field.private_key")}
          value={textOf(props.data, "private_key")}
          onInput={(value) => props.onChange({ private_key: value })}
          multiline
        >
          <IconButton
            icon={isPrivateKeyShown() ? "action.conceal" : "action.reveal"}
            label={`${isPrivateKeyShown() ? t("action.conceal") : t("action.reveal")}: ${t(
              "field.private_key",
            )}`}
            onClick={() => setPrivateKeyShown(!isPrivateKeyShown())}
          />
        </TextField>
      </div>
      <SecretInput
        label={t("field.passphrase")}
        value={textOf(props.data, "passphrase")}
        onInput={(value) => props.onChange({ passphrase: toValue(value) })}
        isShown={isPassphraseShown()}
        onToggle={() => setPassphraseShown(!isPassphraseShown())}
      />
    </>
  );
}
