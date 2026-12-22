import { createSignal, Index, type JSX } from "solid-js";
import { IconButton, SecretInput, Select, TextField } from "../controls.tsx";
import { t } from "../i18n.ts";
import { type Data, listOf, type PartProps, textOf, toValue } from "./draft.ts";

// The login part: the user name, the password, the one-time key and the websites.

const ruleOf = (site: Data): string => {
  const rule = site["match_rule"];
  return typeof rule === "string" ? rule : "base_domain";
};

/** The choices for one website. A rule that the form does not know is offered as it is. */
function ruleOptions(rule: string): readonly (readonly [string, string])[] {
  const known: readonly (readonly [string, string])[] = [
    ["base_domain", t("edit.rule.base_domain")],
    ["host", t("edit.rule.host")],
    ["starts_with", t("edit.rule.starts_with")],
    ["exact", t("edit.rule.exact")],
    ["regex", t("edit.rule.regex")],
    ["never", t("edit.rule.never")],
  ];
  return known.some(([value]) => value === rule) ? known : [...known, [rule, rule]];
}

export function LoginForm(props: PartProps): JSX.Element {
  const [isPasswordShown, setPasswordShown] = createSignal(false);
  const [isTotpShown, setTotpShown] = createSignal(false);

  const sites = () => listOf(props.data, "uris");

  const changeSite = (index: number, change: Data): void => {
    const list = [...sites()];
    const site = list[index];
    if (site === undefined) return;
    list[index] = { ...site, ...change };
    props.onChange({ uris: list });
  };

  const removeSite = (index: number): void => {
    props.onChange({ uris: sites().filter((_, at) => at !== index) });
  };

  const addSite = (): void => {
    props.onChange({ uris: [...sites(), { uri: "" }] });
  };

  return (
    <>
      <TextField
        label={t("field.username")}
        value={textOf(props.data, "username")}
        onInput={(value) => props.onChange({ username: toValue(value) })}
      />
      <SecretInput
        label={t("field.password")}
        value={textOf(props.data, "password")}
        onInput={(value) => props.onChange({ password: toValue(value) })}
        isShown={isPasswordShown()}
        onToggle={() => setPasswordShown(!isPasswordShown())}
      />
      <SecretInput
        label={t("field.totp")}
        value={textOf(props.data, "totp")}
        onInput={(value) => props.onChange({ totp: toValue(value) })}
        isShown={isTotpShown()}
        onToggle={() => setTotpShown(!isTotpShown())}
      />
      <Index each={sites()}>
        {(site, index) => (
          <div class="website">
            <TextField
              label={t("field.uri")}
              value={textOf(site(), "uri")}
              onInput={(value) => changeSite(index, { uri: value })}
            />
            <Select
              label={t("edit.matchRule")}
              value={ruleOf(site())}
              options={ruleOptions(ruleOf(site()))}
              // The default rule is not written out.
              onChange={(value) =>
                changeSite(index, { match_rule: value === "base_domain" ? undefined : value })
              }
            />
            <IconButton
              icon="action.close"
              label={t("edit.remove", { name: textOf(site(), "uri") || t("field.uri") })}
              onClick={() => removeSite(index)}
            />
          </div>
        )}
      </Index>
      <button type="button" class="button" onClick={addSite}>
        {t("edit.addWebsite")}
      </button>
    </>
  );
}
