import { createSignal, For, type JSX, onMount, Show } from "solid-js";
import type { Label, Payload, ReplyPayload } from "@/src/protocol/messages.ts";
import { type Client, codeOf } from "./client.ts";
import { Confirm, IconButton, TextField, ViewHeader } from "./controls.tsx";
import { Icon } from "./Icon.tsx";
import { errorText, t } from "./i18n.ts";

// All folders and tags: renames, merges, deletes and adds them.

type Kind = Payload<"labels/delete">["kind"];
interface Task {
  readonly kind: Kind;
  readonly id: string;
  readonly what: "rename" | "delete";
}
export interface OrganizeProps {
  readonly client: Pick<Client, "send">;
  readonly onBack: () => void;
}

export function Organize(props: OrganizeProps): JSX.Element {
  const [labels, setLabels] = createSignal<ReplyPayload<"labels/list"> | null>(null);
  const [task, setTask] = createSignal<Task | null>(null);
  const [name, setName] = createSignal("");
  const [newFolder, setNewFolder] = createSignal("");
  const [isBusy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);

  function fail(failure: unknown): void {
    const code = codeOf(failure);
    if (code !== "VaultLocked") setError(errorText(code));
  }
  const load = async () => setLabels(await props.client.send("labels/list", {}));
  onMount(() => void load().catch(fail));

  async function run(work: () => Promise<unknown>): Promise<void> {
    if (isBusy()) return;
    setBusy(true);
    setError(null);
    try {
      await work();
      setTask(null);
      await load();
    } catch (failure) {
      fail(failure);
    } finally {
      setBusy(false);
    }
  }
  function begin(next: Task, before = ""): void {
    setError(null);
    setName(before);
    setTask(next);
  }
  function addFolder(event: SubmitEvent): void {
    event.preventDefault();
    const wanted = newFolder().trim();
    if (wanted === "") return;
    void run(async () => {
      await props.client.send("labels/add-folder", { name: wanted });
      setNewFolder("");
    });
  }

  function row(kind: Kind, label: Label, all: readonly Label[]): JSX.Element {
    const { id } = label;
    const doing = () => {
      const it = task();
      return it?.kind === kind && it.id === id ? it.what : null;
    };
    /** Another one that is called so already, with which this one becomes one. */
    const twin = () => {
      const wanted = name().trim().toLowerCase();
      return all.find((it) => it.id !== id && it.name.toLowerCase() === wanted);
    };
    function rename(event: SubmitEvent): void {
      event.preventDefault();
      const wanted = name().trim();
      if (wanted === "") return;
      if (wanted === label.name) setTask(null);
      else void run(() => props.client.send("labels/rename", { kind, id, name: wanted }));
    }
    return (
      <li>
        <Show when={doing() === null}>
          <div class="label-row">
            <Icon name={kind === "folder" ? "item.folder" : "vault.tags"} />
            <span class="label-name" title={label.name}>
              {label.name}
            </span>
            <span class="label-count">{label.count}</span>
            <IconButton
              icon="action.edit"
              label={`${t("organize.rename")}: ${label.name}`}
              onClick={() => begin({ kind, id, what: "rename" }, label.name)}
            />
            <IconButton
              icon="vault.trash"
              label={`${t("item.delete")}: ${label.name}`}
              onClick={() => begin({ kind, id, what: "delete" })}
            />
          </div>
        </Show>
        <Show when={doing() === "rename"}>
          <form class="label-edit" noValidate onSubmit={rename}>
            <TextField
              label={t("edit.name")}
              value={name()}
              onInput={setName}
              ref={(it) =>
                queueMicrotask(() => {
                  it.focus();
                  it.select();
                })
              }
            />
            <p role="status">
              <Show when={twin()}>
                {(it) => t("organize.mergeInto", { from: label.name, name: it().name })}
              </Show>
            </p>
            <div class="actions">
              <button type="button" class="button" onClick={() => setTask(null)}>
                {t("action.cancel")}
              </button>
              <button
                type="submit"
                class="button primary"
                disabled={isBusy() || name().trim() === ""}
              >
                {twin() === undefined ? t("action.save") : t("organize.merge")}
              </button>
            </div>
          </form>
        </Show>
        <Show when={doing() === "delete"}>
          <Confirm
            question={t(kind === "folder" ? "organize.deleteFolder" : "organize.deleteTag", {
              name: label.name,
            })}
            action={t("item.delete")}
            onConfirm={() => void run(() => props.client.send("labels/delete", { kind, id }))}
            onCancel={() => setTask(null)}
          />
        </Show>
      </li>
    );
  }

  return (
    <>
      <ViewHeader title={t("organize.title")} onBack={props.onBack} />
      <p class="error message" role="alert">
        {error()}
      </p>
      <Show when={labels()}>
        {(it) => (
          <div class="organize">
            <h2 class="label">{t("organize.folders")}</h2>
            <ul>
              <For each={it().folders}>{(label) => row("folder", label, it().folders)}</For>
            </ul>
            <form noValidate onSubmit={addFolder}>
              <TextField label={t("organize.newFolder")} value={newFolder()} onInput={setNewFolder}>
                <button type="submit" class="button" disabled={isBusy() || !newFolder().trim()}>
                  {t("organize.addFolder")}
                </button>
              </TextField>
            </form>
            <Show when={it().tags.length > 0}>
              <h2 class="label">{t("organize.tags")}</h2>
              <ul>
                <For each={it().tags}>{(label) => row("tag", label, it().tags)}</For>
              </ul>
            </Show>
          </div>
        )}
      </Show>
    </>
  );
}
