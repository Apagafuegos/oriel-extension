import { createSignal, createUniqueId, For, type JSX, onMount, Show } from "solid-js";
import type { Device } from "@/src/protocol/messages.ts";
import { type Client, codeOf } from "../client.ts";
import { Confirm } from "../controls.tsx";
import { errorText, t } from "../i18n.ts";

export interface DevicesProps {
  readonly client: Pick<Client, "send">;
  /** The user has begun something. */
  readonly onStart: () => void;
}

const dateText = (milliseconds: number): string =>
  new Intl.DateTimeFormat(document.documentElement.lang, {
    ...{ dateStyle: "medium", timeStyle: "short" },
  }).format(milliseconds);

/** Two devices can have the same name, so the time belongs to it. */
const noteOf = ({ isCurrent, lastSeenAt }: Device): string =>
  isCurrent ? t("devices.thisOne") : t("devices.lastUsed", { date: dateText(lastSeenAt) });
const questionOf = ({ isCurrent, name, lastSeenAt }: Device): string =>
  isCurrent ? t("devices.confirmThis") : t("devices.confirm", { name, date: dateText(lastSeenAt) });

export function Devices(props: DevicesProps): JSX.Element {
  const headingId = createUniqueId();
  let heading: HTMLHeadingElement | undefined;
  const [devices, setDevices] = createSignal<readonly Device[]>([]);
  const [error, setError] = createSignal<string | null>(null);
  const [asked, setAsked] = createSignal<string | null>(null);
  const [isBusy, setBusy] = createSignal(false);

  async function load(): Promise<void> {
    try {
      const list = await props.client.send("devices/list", {});
      setDevices([...list].sort((left, right) => Number(right.isCurrent) - Number(left.isCurrent)));
      setError(null);
    } catch (failure) {
      setError(errorText(codeOf(failure)));
    }
  }
  onMount(() => void load());

  async function signOut(deviceId: string): Promise<void> {
    if (isBusy()) return;
    setBusy(true);
    setAsked(null);
    heading?.focus();
    try {
      await props.client.send("devices/sign-out", { deviceId });
      // This page goes back to the start when it was this device.
      if (!devices().find((it) => it.id === deviceId)?.isCurrent) await load();
    } catch (failure) {
      setError(errorText(codeOf(failure)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section class="form" aria-labelledby={headingId}>
      <h2 class="title" id={headingId} ref={heading} tabIndex={-1}>
        {t("devices.title")}
      </h2>
      <p class="error" role="alert">
        {error()}
      </p>
      <ul class="devices">
        <For each={devices()}>
          {(device) => (
            <li>
              <div class="device">
                <div class="device-text">
                  <span class="row-title">{device.name}</span>
                  <span class="note-text">{noteOf(device)}</span>
                </div>
                <button
                  type="button"
                  class="button"
                  aria-label={`${t("devices.signOut")}: ${device.name}, ${noteOf(device)}`}
                  disabled={isBusy()}
                  onClick={() => {
                    setAsked(device.id);
                    props.onStart();
                  }}
                >
                  {t("devices.signOut")}
                </button>
              </div>
              <Show when={asked() === device.id}>
                <Confirm
                  question={questionOf(device)}
                  action={t("devices.signOut")}
                  onConfirm={() => void signOut(device.id)}
                  onCancel={() => {
                    setAsked(null);
                    heading?.focus();
                  }}
                />
              </Show>
            </li>
          )}
        </For>
      </ul>
    </section>
  );
}
