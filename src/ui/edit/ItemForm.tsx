import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  type JSX,
  onMount,
  Show,
} from "solid-js";
import { Dynamic } from "solid-js/web";
import type { ErrorCode } from "@/src/protocol/errors.ts";
import type { ItemSummary, Payload } from "@/src/protocol/messages.ts";
import { ConfirmPassword } from "../ConfirmPassword.tsx";
import { type Client, codeOf } from "../client.ts";
import { Checkbox, Confirm, Select, TextField, ViewHeader } from "../controls.tsx";
import { errorText, t } from "../i18n.ts";
import { ApiKeyForm } from "./ApiKeyForm.tsx";
import { CardForm } from "./CardForm.tsx";
import { CustomFields, isEmptyField } from "./CustomFields.tsx";
import { type Data, type Draft, listOf, type PartProps, textOf } from "./draft.ts";
import { IdentityForm } from "./IdentityForm.tsx";
import { LoginForm } from "./LoginForm.tsx";
import { SshKeyForm } from "./SshKeyForm.tsx";

// The form of one item: the fields that every kind has, and the part that only some kinds have.

export type ItemType = ItemSummary["itemType"];
export interface ItemFormProps {
  readonly client: Pick<Client, "send">;
  /** `null` for a new item. */
  readonly itemId: string | null;
  /** Only for a new item. */
  readonly itemType: ItemType;
  /** Values of a new item, for example the address of the current page. */
  readonly initial?: { readonly name?: string; readonly data?: Data };
  readonly onBack: () => void;
  readonly onSaved: (itemId: string) => void;
}

const PARTS: Partial<Record<string, Component<PartProps>>> = {
  login: LoginForm,
  payment_card: CardForm,
  identity: IdentityForm,
  api_key: ApiKeyForm,
  ssh_key: SshKeyForm,
};

/** The key of `data` for each kind of item. */
const DATA_KEY: Readonly<Record<ItemType, string>> = {
  login: "login",
  apiKey: "api_key",
  paymentCard: "payment_card",
  identity: "identity",
  secureNote: "secure_note",
  sshKey: "ssh_key",
};

/** A new SSH key starts with the modern algorithm and empty keys. */
const SSH_START: Data = {
  algorithm: "ed25519",
  private_key: "",
  public_key: "",
  fingerprint: "",
};

/** A new item only has what the caller filled in, under the key of its kind. */
function newDraft(itemType: ItemType, initial: ItemFormProps["initial"]): Draft {
  const base = itemType === "sshKey" ? SSH_START : {};
  const data = { ...base, ...(initial?.data ?? {}) };
  return { name: initial?.name ?? "", data: { [DATA_KEY[itemType]]: data } };
}

/** Websites without an address are not worth keeping. */
function withoutEmptyWebsites(draft: Draft): Draft {
  const [key] = Object.keys(draft.data);
  const part = key === undefined ? undefined : draft.data[key];
  if (key !== "login" || part === undefined) return draft;
  const kept = listOf(part, "uris").filter((it) => textOf(it, "uri").trim() !== "");
  if (part["uris"] === undefined) return draft;
  return { ...draft, data: { [key]: { ...part, uris: kept } } };
}

/** Custom fields without a name and a value say nothing, so they are left out. */
function withoutEmptyFields(draft: Draft): Draft {
  if (draft["fields"] === undefined) return draft;
  const kept = listOf(draft, "fields").filter((it) => !isEmptyField(it));
  return { ...draft, fields: kept };
}

/** An SSH key needs all three parts; the first missing one is named. */
function sshError(draft: Draft): string | null {
  const [key] = Object.keys(draft.data);
  if (key !== "ssh_key") return null;
  const part = draft.data[key] ?? {};
  const needed: readonly (readonly [string, string])[] = [
    ["private_key", t("field.private_key")],
    ["public_key", t("field.public_key")],
    ["fingerprint", t("field.fingerprint")],
  ];
  for (const [field, label] of needed) {
    if (textOf(part, field).trim() === "") return `${label}: ${t("edit.needed")}`;
  }
  return null;
}

function errorFor(code: ErrorCode): string {
  if (code === "NotFound") return t("item.notFound");
  return errorText(code);
}

export function ItemForm(props: ItemFormProps): JSX.Element {
  let nameField: HTMLInputElement | HTMLTextAreaElement | undefined;
  let didFocus = false;
  const [draft, setDraft] = createSignal<Draft | null>(
    props.itemId === null ? newDraft(props.itemType, props.initial) : null,
  );
  const [revision, setRevision] = createSignal(0);
  const [folders, setFolders] = createSignal<readonly { id: string; name: string }[]>([]);
  const [error, setError] = createSignal<string | null>(null);
  const [nameError, setNameError] = createSignal<string | null>(null);
  const [isBusy, setBusy] = createSignal(false);
  /** The user has to confirm who they are before this item can be loaded or saved. */
  const [isClosed, setClosed] = createSignal(false);
  const [isDirty, setDirty] = createSignal(false);
  const [isDiscarding, setDiscarding] = createSignal(false);
  const [conflictId, setConflictId] = createSignal<string | null>(null);

  const partKey = createMemo(() => {
    const current = draft();
    return current === null ? undefined : Object.keys(current.data)[0];
  });
  const partData = createMemo<Data>(() => {
    const key = partKey();
    const current = draft();
    if (key === undefined || current === null) return {};
    return current.data[key] ?? {};
  });

  function fail(failure: unknown): void {
    const code = codeOf(failure);
    if (code === "ConfirmationNeeded") setClosed(true);
    else setError(errorFor(code));
  }

  async function loadItem(): Promise<void> {
    if (props.itemId === null) return;
    try {
      const answer = await props.client.send("items/edit", { itemId: props.itemId });
      setDraft(JSON.parse(answer.item) as Draft);
      setRevision(answer.revision);
    } catch (failure) {
      fail(failure);
    }
  }

  async function loadFolders(): Promise<void> {
    try {
      setFolders(await props.client.send("items/folders", {}));
    } catch {
      // Without a list there is nothing to choose from, so the field stays hidden.
      setFolders([]);
    }
  }

  onMount(() => {
    void loadItem();
    void loadFolders();
  });

  // The name is where typing starts, once the item is there.
  createEffect(() => {
    if (draft() !== null && !didFocus) {
      didFocus = true;
      queueMicrotask(() => nameField?.focus());
    }
  });

  /** The common fields change in place; unknown keys are copied along. */
  function change(patch: Data): void {
    setDirty(true);
    setDraft((current) => (current === null ? current : { ...current, ...patch }));
  }

  function changePart(patch: Data): void {
    const key = partKey();
    if (key === undefined) return;
    setDirty(true);
    setDraft((current) => {
      if (current === null) return current;
      return { ...current, data: { [key]: { ...(current.data[key] ?? {}), ...patch } } };
    });
  }

  function back(): void {
    if (isDirty()) setDiscarding(true);
    else props.onBack();
  }

  async function save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const current = draft();
    if (current === null || isBusy() || conflictId() !== null) return;
    if (current.name.trim() === "") {
      setNameError(t("edit.nameNeeded"));
      nameField?.focus();
      return;
    }
    setNameError(null);
    const missing = sshError(current);
    if (missing !== null) {
      setError(missing);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const item = JSON.stringify(withoutEmptyFields(withoutEmptyWebsites(current)));
      // A new item has no revision to check against.
      const payload: Payload<"items/save"> =
        props.itemId === null
          ? { item }
          : { itemId: props.itemId, expectedRevision: revision(), item };
      const answer = await props.client.send("items/save", payload);
      if (answer.conflictCopyId === undefined) props.onSaved(answer.itemId);
      else {
        // Everything is stored. Saving again would only make another copy.
        setDirty(false);
        setConflictId(answer.itemId);
      }
    } catch (failure) {
      // What was typed stays on the page.
      fail(failure);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ViewHeader title={props.itemId === null ? t("item.new") : t("item.edit")} onBack={back} />
      <Show when={isClosed() && props.itemId}>
        {(itemId) => (
          <ConfirmPassword
            hint={t("item.protected")}
            onSubmit={(password) =>
              props.client.send("items/confirm", { itemId: itemId(), password })
            }
            onConfirmed={() => {
              setClosed(false);
              // Otherwise it was about saving, which the user can do now.
              if (draft() === null) void loadItem();
            }}
          />
        )}
      </Show>
      <form class="form" noValidate onSubmit={(event) => void save(event)}>
        <Show when={isDiscarding()}>
          <Confirm
            question={t("edit.discardConfirm")}
            action={t("edit.discard")}
            onConfirm={() => props.onBack()}
            onCancel={() => setDiscarding(false)}
          />
        </Show>
        <p class="error" role="alert">
          {error()}
        </p>
        <Show when={draft()}>
          {(current) => (
            <>
              <TextField
                label={t("edit.name")}
                value={current().name}
                onInput={(value) => {
                  setNameError(null);
                  change({ name: value });
                }}
                error={nameError()}
                ref={(it) => {
                  nameField = it;
                }}
              />
              <Show when={folders().length > 0}>
                <Select
                  label={t("edit.folder")}
                  value={current().folder_id ?? ""}
                  options={[
                    ["", t("edit.noFolder")],
                    ...folders().map((it) => [it.id, it.name] as const),
                  ]}
                  onChange={(value) => change({ folder_id: value === "" ? null : value })}
                />
              </Show>
              <Show when={partKey()}>
                {(key) => (
                  <Show when={PARTS[key()]}>
                    {(Form) => (
                      <Dynamic component={Form()} data={partData()} onChange={changePart} />
                    )}
                  </Show>
                )}
              </Show>
              <CustomFields
                fields={listOf(current(), "fields")}
                onChange={(fields) => change({ fields })}
              />
              <TextField
                label={t("field.notes")}
                value={current().notes ?? ""}
                onInput={(value) => change({ notes: value === "" ? null : value })}
                multiline
              />
              <Checkbox
                label={t("edit.reprompt")}
                checked={current().reprompt === true}
                onChange={(checked) => change({ reprompt: checked })}
              />
            </>
          )}
        </Show>
        <Show
          when={conflictId()}
          fallback={
            <Show when={draft()}>
              <div class="form-foot">
                <button type="submit" class="button primary" disabled={isBusy()}>
                  {t("action.save")}
                </button>
              </div>
            </Show>
          }
        >
          {(id) => (
            <>
              <p role="status">{t("edit.conflict")}</p>
              <button type="button" class="button" onClick={() => props.onSaved(id())}>
                {t("action.continue")}
              </button>
            </>
          )}
        </Show>
      </form>
    </>
  );
}
