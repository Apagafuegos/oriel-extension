import { createEffect, createSignal, For, type JSX, Show } from "solid-js";
import type { ItemField, ReplyPayload } from "@/src/protocol/messages.ts";
import { TOTP_FIELD } from "@/src/vault/item-fields.ts";
import { ConfirmPassword } from "./ConfirmPassword.tsx";
import { type Client, codeOf } from "./client.ts";
import { Confirm, IconButton, ViewHeader } from "./controls.tsx";
import { SecretField } from "./fields/SecretField.tsx";
import { TotpField } from "./fields/TotpField.tsx";
import { errorText, fieldText, t } from "./i18n.ts";

// Everything that an item holds, with its secrets kept by the background until asked for.

export interface ItemDetailProps {
  readonly client: Pick<Client, "send">;
  readonly itemId: string;
  readonly onBack: () => void;
  readonly onEdit: (itemId: string) => void;
  readonly onDeleted: () => void;
  /** Only where there is a page to fill. */
  readonly onFill?: ((itemId: string) => void) | undefined;
}

/** Label of a field for the user. */
export function labelOf(field: ItemField): string {
  // A field that the user added carries its own name, which may be empty.
  if (field.field.startsWith("/fields/")) {
    return field.label === "" ? t("item.type.customField") : field.label;
  }
  if (field.field === TOTP_FIELD) return t("totp.code");
  return fieldText(field.label) ?? field.label;
}

/** An address without the part that is the same for nearly every website. It is copied in full. */
const shown = (field: string, value: string) =>
  field.includes("/uris/") ? value.replace(/^https:\/\/([^/]+)\/?$/, "$1") : value;

export function ItemDetail(props: ItemDetailProps): JSX.Element {
  const [item, setItem] = createSignal<ReplyPayload<"items/get"> | null>(null);
  const [failure, setFailure] = createSignal<unknown>(null);
  const [notice, setNotice] = createSignal<string | null>(null);
  /** The user has to confirm who they are before the secrets of this item are there. */
  const [isClosed, setClosed] = createSignal(false);
  const [isConfirming, setConfirming] = createSignal(false);

  // A request that fails is answered by hand: `createResource` would rethrow without an error
  // boundary. The generation keeps an older answer from overwriting a newer item.
  let generation = 0;
  function fail(problem: unknown): void {
    // Also after a while, when an earlier answer no longer counts.
    if (codeOf(problem) === "ConfirmationNeeded") setClosed(true);
    else setFailure(problem);
  }
  createEffect(() => {
    const itemId = props.itemId;
    const mine = ++generation;
    setItem(null);
    setFailure(null);
    void props.client.send("items/get", { itemId }).then(
      (loaded) => {
        if (mine !== generation) return;
        setClosed(loaded.needsConfirmation === true);
        setItem(loaded);
      },
      (problem: unknown) => {
        if (mine === generation) setFailure(problem);
      },
    );
  });

  /** What the user is told about a request that failed. */
  const errorMessage = (): string | null => {
    const problem = failure();
    if (problem === null || problem === undefined) return null;
    const code = codeOf(problem);
    if (code === "VaultLocked") return null;
    if (code === "NotFound") return t("item.notFound");
    return errorText(code);
  };

  async function copy(field: ItemField): Promise<void> {
    setFailure(null);
    setNotice(null);
    try {
      await props.client.send("items/copy", { itemId: props.itemId, field: field.field });
      setNotice(t("clipboard.copied", { label: labelOf(field) }));
    } catch (problem) {
      fail(problem);
    }
  }

  async function remove(): Promise<void> {
    const loaded = item();
    if (loaded === null) return;
    setConfirming(false);
    setFailure(null);
    try {
      await props.client.send("items/delete", {
        itemId: props.itemId,
        expectedRevision: loaded.revision,
      });
      props.onDeleted();
    } catch (problem) {
      setFailure(problem);
    }
  }

  const revealText = (field: ItemField) => async (): Promise<string> => {
    const { value } = await props.client.send("items/reveal", {
      itemId: props.itemId,
      field: field.field,
    });
    return value;
  };
  const revealCode = (field: ItemField) => () =>
    props.client.send("items/reveal", { itemId: props.itemId, field: field.field });

  /** The value of one field, hidden when it is a secret. */
  function fieldValue(field: ItemField): JSX.Element {
    const label = labelOf(field);
    if (field.field === TOTP_FIELD) {
      return (
        <TotpField
          label={label}
          reveal={revealCode(field)}
          onCopy={() => void copy(field)}
          onError={fail}
        />
      );
    }
    if (!field.secret) return <span class="value">{shown(field.field, field.value)}</span>;
    return (
      <SecretField
        label={label}
        reveal={revealText(field)}
        onCopy={() => void copy(field)}
        onError={fail}
      />
    );
  }

  return (
    <section class="detail">
      <ViewHeader title={item()?.item.name ?? ""} onBack={() => props.onBack()}>
        <Show when={item()}>
          <IconButton
            icon="action.edit"
            label={t("item.edit")}
            onClick={() => props.onEdit(props.itemId)}
          />
          <IconButton
            icon="vault.trash"
            label={t("item.delete")}
            onClick={() => setConfirming(true)}
          />
        </Show>
      </ViewHeader>
      <Show when={isConfirming()}>
        <Confirm
          question={t("item.deleteConfirm", { name: item()?.item.name ?? "" })}
          action={t("item.delete")}
          onConfirm={() => void remove()}
          onCancel={() => setConfirming(false)}
        />
      </Show>
      <Show when={errorMessage()}>
        {(message) => (
          <p class="error message" role="alert">
            {message()}
          </p>
        )}
      </Show>
      <Show when={isClosed()}>
        <ConfirmPassword
          hint={t("item.protected")}
          onSubmit={(password) =>
            props.client.send("items/confirm", { itemId: props.itemId, password })
          }
          onConfirmed={() => setClosed(false)}
        />
      </Show>
      <Show when={item()}>
        {(loaded) => (
          <dl class="facts">
            <For each={loaded().fields.filter((it) => !(isClosed() && it.secret))}>
              {(field) => (
                <div class="fact">
                  <dt>{labelOf(field)}</dt>
                  <dd class="field-row">
                    {fieldValue(field)}
                    <Show when={!field.secret}>
                      <IconButton
                        icon="action.copy"
                        label={`${t("action.copy")}: ${labelOf(field)}`}
                        onClick={() => void copy(field)}
                      />
                    </Show>
                  </dd>
                </div>
              )}
            </For>
          </dl>
        )}
      </Show>
      <div class="detail-foot">
        {/* Always there, because screen readers only announce changes. */}
        <div role="status" class="toast">
          {notice()}
        </div>
        <Show when={item() !== null && props.onFill}>
          {(fill) => (
            <div class="detail-action">
              <button type="button" class="button primary" onClick={() => fill()(props.itemId)}>
                {t("action.fill")}
              </button>
            </div>
          )}
        </Show>
      </div>
    </section>
  );
}
