import { createSignal, createUniqueId, For, Match, Show, Switch } from "solid-js";
import type { NoticeEdit, NoticeView } from "@/src/protocol/messages.ts";
import { FillResult } from "@/src/ui/FillResult.tsx";
import { Mark } from "@/src/ui/Mark.tsx";

export interface AppProps {
  readonly view: NoticeView;
  /** The background could not carry out the latest choice. */
  readonly hasFailed: boolean;
  /** The choice is being carried out. */
  readonly isBusy: boolean;
  readonly onDismiss: () => void;
  /** Called with every change in the form, and with `null` when the user takes them back. */
  readonly onEdit: (edit: NoticeEdit | null) => void;
}
type SaveView = Extract<NoticeView, { type: "save" }>;

const MESSAGES = {
  "not-located": ["Field not recognized", "Click into the field first, then try again."],
  "field-corrected": ["Got it", "This field is treated that way on this site from now on."],
  "field-reset": ["Got it", "This field is detected automatically again."],
  "agent-stopped": ["Agents stopped", "You can turn agent fills on again in the settings."],
  "passkey-removed": ["Passkey removed", "You can also remove it in your account on this site."],
} as const;

/**
 * Buttons with `data-option` do something for good. They have no click handler, because
 * `main.tsx` lets a choice through only if the user could see this document.
 */
export function App(props: AppProps) {
  const of = <T extends NoticeView["type"]>(type: T) =>
    props.view.type === type ? (props.view as Extract<NoticeView, { type: T }>) : undefined;
  const text = (): readonly [string, string?] | undefined => {
    const { view } = props;
    switch (view.type) {
      case "saved":
        return [view.mode === "save" ? "Saved" : "Updated", view.name];
      case "continued":
        return ["Sign-in continued", [view.name, view.username].filter(Boolean).join(" · ")];
      case "code-copied":
        return ["One-time code copied", "Paste it where the site asks for it."];
      case "message":
        return MESSAGES[view.text];
      default:
        return undefined;
    }
  };
  return (
    <main class="notice" aria-label="Oriel">
      <header class="header">
        <span class="brand">
          <Mark />
          Oriel
        </span>
        <Show when={props.view.type !== "agent"}>
          <button type="button" class="close" aria-label="Close" onClick={() => props.onDismiss()}>
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </Show>
      </header>
      <div class="body" role="status">
        <Switch>
          <Match when={of("save")}>{(view) => <Save {...props} view={view()} />}</Match>
          <Match when={of("result")}>
            {(view) => (
              <>
                <FillResult
                  outcome={view().outcome}
                  copyable={view().copyable}
                  copyOption={(part) => `copy ${part}`}
                />
                <Show when={view().isCodeCopied}>
                  <p class="detail">The one-time code is in the clipboard.</p>
                </Show>
              </>
            )}
          </Match>
          <Match when={of("passkey-added")}>
            {(view) => (
              <>
                <p class="title">Passkey added</p>
                <p class="detail">
                  {`Next time you can sign in without a password: ${view().name} · ${view().username}`}
                </p>
                <div class="actions">
                  <button type="button" class="button" data-option="undo" disabled={props.isBusy}>
                    Undo
                  </button>
                </div>
              </>
            )}
          </Match>
          <Match when={of("agent")}>
            {(view) => (
              <>
                <p class="title">Filled by agent via Oriel</p>
                <p class="detail">{view().agent}</p>
                <div class="actions">
                  <button
                    type="button"
                    class="button"
                    data-option="stop-agent"
                    disabled={props.isBusy}
                  >
                    Stop agent
                  </button>
                </div>
              </>
            )}
          </Match>
          <Match when={text()}>
            {(words) => (
              <>
                <p class="title">{words()[0]}</p>
                <p class="detail">{words()[1]}</p>
              </>
            )}
          </Match>
        </Switch>
        <Show when={props.hasFailed}>
          <p class="error" role="alert">
            That did not work. Please try again.
          </p>
        </Show>
      </div>
    </main>
  );
}

const hostOf = (uri: string) => (URL.canParse(uri) ? new URL(uri).host : uri);

function Save(props: Omit<AppProps, "view"> & { readonly view: SaveView }) {
  const [isEditing, setEditing] = createSignal(false);
  const [edit, setEdit] = createSignal<NoticeEdit>();
  const current = () => edit() ?? props.view;
  const isUpdate = () => props.view.mode === "update";
  const title = () =>
    props.view.uncertain
      ? `Did this work? You can ${isUpdate() ? "update the saved" : "save the"} password.`
      : isUpdate()
        ? `Update the password of ${props.view.name}?`
        : "Save this login?";
  const change = (part: Partial<NoticeEdit>) => {
    const { name, username, uri, folderId } = current();
    const changed = {
      ...{ name, username, uri },
      ...(folderId === undefined ? {} : { folderId }),
      ...part,
    };
    if (changed.folderId === "") delete (changed as { folderId?: string }).folderId;
    setEdit(changed);
    props.onEdit(changed);
  };
  const stopEditing = () => {
    setEditing(false);
    setEdit(undefined);
    props.onEdit(null);
  };
  return (
    <div class="save" aria-busy={props.isBusy}>
      <p class="title">{title()}</p>
      <Show
        when={isEditing()}
        fallback={
          <dl class="facts">
            <dt>Name</dt>
            <dd>{props.view.name}</dd>
            <dt>Website</dt>
            <dd class="host">{hostOf(props.view.uri)}</dd>
            <dt>Username</dt>
            <dd>{props.view.username || "None"}</dd>
          </dl>
        }
      >
        <div class="form">
          <Field label="Name" value={current().name} onInput={(name) => change({ name })} />
          <Field
            label="Username"
            value={current().username}
            onInput={(username) => change({ username })}
          />
          <Field label="Website" value={current().uri} onInput={(uri) => change({ uri })} />
          <Show when={props.view.folders.length > 0}>
            <Folders
              folders={props.view.folders}
              value={current().folderId ?? ""}
              onInput={(folderId) => change({ folderId })}
            />
          </Show>
        </div>
      </Show>
      <Show when={props.view.locked}>
        <p class="detail">Oriel is locked and asks you to unlock it first.</p>
      </Show>
      <div class="actions">
        <button
          type="button"
          class="button primary"
          data-option={isUpdate() ? "update" : "save"}
          disabled={props.isBusy}
        >
          {`${props.view.locked ? "Unlock and " : ""}${isUpdate() ? "update" : "save"}`.replace(
            /^./,
            (it) => it.toUpperCase(),
          )}
        </button>
        <Show when={!isUpdate()}>
          <Show
            when={isEditing()}
            fallback={
              <button type="button" class="button" onClick={() => setEditing(true)}>
                Edit
              </button>
            }
          >
            <button type="button" class="button" onClick={stopEditing}>
              Undo changes
            </button>
          </Show>
          <button type="button" class="button" data-option="never" disabled={props.isBusy}>
            Never for this site
          </button>
        </Show>
      </div>
    </div>
  );
}

function Field(props: {
  readonly label: string;
  readonly value: string;
  readonly onInput: (value: string) => void;
}) {
  const id = createUniqueId();
  return (
    <>
      <label for={id}>{props.label}</label>
      <input
        id={id}
        type="text"
        autocomplete="off"
        spellcheck={false}
        maxlength={props.label === "Website" ? 2048 : 256}
        value={props.value}
        onInput={(event) => props.onInput(event.currentTarget.value)}
      />
    </>
  );
}

function Folders(props: {
  readonly folders: SaveView["folders"];
  readonly value: string;
  readonly onInput: (id: string) => void;
}) {
  const id = createUniqueId();
  return (
    <>
      <label for={id}>Folder</label>
      <select id={id} value={props.value} onChange={(it) => props.onInput(it.currentTarget.value)}>
        <option value="">No folder</option>
        <For each={props.folders}>{(it) => <option value={it.id}>{it.name}</option>}</For>
      </select>
    </>
  );
}
