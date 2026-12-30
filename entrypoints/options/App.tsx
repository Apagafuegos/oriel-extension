import {
  createEffect,
  createResource,
  createSignal,
  type JSX,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
  untrack,
} from "solid-js";
import type { Payload, SessionState } from "@/src/protocol/messages.ts";
import { type Client, codeOf } from "@/src/ui/client.ts";
import { errorText, t } from "@/src/ui/i18n.ts";
import { Mark } from "@/src/ui/Mark.tsx";
import { CreateAccount } from "@/src/ui/onboarding/CreateAccount.tsx";
import { Permissions } from "@/src/ui/onboarding/Permissions.tsx";
import { SecondFactor } from "@/src/ui/onboarding/SecondFactor.tsx";
import { Server } from "@/src/ui/onboarding/Server.tsx";
import { SignIn } from "@/src/ui/onboarding/SignIn.tsx";
import { Agents } from "@/src/ui/settings/Agents.tsx";
import { Autofill } from "@/src/ui/settings/Autofill.tsx";
import { Desktop } from "@/src/ui/settings/Desktop.tsx";
import { Devices } from "@/src/ui/settings/Devices.tsx";
import { MasterPassword } from "@/src/ui/settings/MasterPassword.tsx";
import { type ClipboardAccess, Security } from "@/src/ui/settings/Security.tsx";
import { Sites } from "@/src/ui/settings/Sites.tsx";
import { Tags } from "@/src/ui/settings/Tags.tsx";
import { TwoStep } from "@/src/ui/settings/TwoStep.tsx";
import { Unlock } from "@/src/ui/Unlock.tsx";

/** What only the browser can allow. Each call has to be the direct answer to a click. */
export interface Access {
  requestServer(origin: string): Promise<boolean>;
  requestFull(): Promise<boolean>;
  dropFull(server: string | undefined): Promise<void>;
  /** Missing where the desktop app cannot be reached, which is Safari. */
  requestNative?(): Promise<boolean>;
  /** Whether the records of agent fills may name websites. */
  requestAgentRecords?(): Promise<boolean>;
  /** Missing in Safari too. */
  readonly clipboard?: ClipboardAccess;
}
export interface AppProps {
  readonly client: Client;
  readonly state: SessionState;
  readonly access: Access;
}

type Step =
  | { readonly name: "server" | "second-factor" | "permissions" | "settings" }
  | { readonly name: "sign-in" | "create"; readonly server: string; readonly email?: string };

/** The settings, and before them the way to the first sign-in. */
export function App(props: AppProps): JSX.Element {
  const { client, access } = props;
  const [state, setState] = createSignal(props.state);
  const [step, setStep] = createSignal<Step>({
    name: props.state.status === "signed-out" ? "server" : "settings",
  });
  const [isNew, setNew] = createSignal(false);
  // Signed out here or on another device, so there is nothing left to set.
  createEffect(() => {
    if (state().status !== "signed-out" || untrack(step).name !== "settings") return;
    setNew(false);
    setStep({ name: "server" });
  });
  onMount(() => onCleanup(client.onSessionChanged(setState)));

  const load = <T,>(request: () => Promise<T>) =>
    request().catch((failure) => {
      setError(errorText(codeOf(failure)));
      return null;
    });
  const [error, setError] = createSignal<string | null>(null);
  const [notice, setNotice] = createSignal<string | null>(null);
  const [account, { refetch }] = createResource(() => load(() => client.send("account/get", {})));
  const [settings, { mutate, refetch: reload }] = createResource(() =>
    load(() => client.send("settings/get", {})),
  );

  function signedIn(): void {
    void refetch();
    setNew(true);
    setStep({ name: state().mode === "full" ? "settings" : "permissions" });
  }

  async function update(change: Payload<"settings/update">): Promise<void> {
    setError(null);
    setNotice(null);
    // Shown at once. If it fails, what is stored comes back.
    mutate((before) => before && { ...before, ...change });
    try {
      await client.send("settings/update", change);
      setNotice(t("settings.saved"));
    } catch (failure) {
      await reload();
      setError(errorText(codeOf(failure)));
    }
  }
  /** `request` was already called, because the browser only listens during the click. */
  const report = (request: Promise<unknown>) =>
    void request.then(
      () => setError(null),
      (failure) => setError(errorText(codeOf(failure))),
    );

  function currentStep(): JSX.Element {
    const it = step();
    switch (it.name) {
      case "server":
        return (
          <Server
            initial={account()?.server ?? ""}
            requestAccess={access.requestServer}
            onNext={(server) => setStep({ name: "sign-in", server })}
            onBack={
              state().status === "signed-out" ? undefined : () => setStep({ name: "settings" })
            }
          />
        );
      case "sign-in":
        return (
          <SignIn
            client={client}
            server={it.server}
            initialEmail={it.email ?? account()?.email ?? ""}
            onBack={() => setStep({ name: "server" })}
            onCreate={(email) => setStep({ name: "create", server: it.server, email })}
            onNext={(next) => (next === "done" ? signedIn() : setStep({ name: "second-factor" }))}
          />
        );
      case "create":
        return (
          <CreateAccount
            client={client}
            server={it.server}
            initialEmail={it.email ?? ""}
            onBack={() => setStep({ ...it, name: "sign-in" })}
            onDone={signedIn}
          />
        );
      case "second-factor":
        return (
          <SecondFactor
            client={client}
            onDone={signedIn}
            onRestart={() => setStep({ name: "server" })}
          />
        );
      case "permissions":
        return (
          <Permissions
            requestAccess={access.requestFull}
            onDone={() => setStep({ name: "settings" })}
          />
        );
      case "settings":
        return (
          <>
            <header class="page-header">
              <Mark />
              <h1 class="page-title">{t("popup.settings")}</h1>
            </header>
            <Show when={isNew()}>
              <p class="message">{t("setup.done")}</p>
            </Show>
            <Show when={account()}>
              {(it) => (
                <section class="form" aria-labelledby="account-title">
                  <h2 class="title" id="account-title">
                    {t("account.title")}
                  </h2>
                  <div>
                    <p class="value">{it().email}</p>
                    <p class="value note-text">{it().server}</p>
                  </div>
                  <Show when={state().signInNeeded}>
                    <p class="error">{t("error.sessionExpired")}</p>
                  </Show>
                  <div>
                    <button
                      type="button"
                      class={state().signInNeeded ? "button primary" : "button"}
                      onClick={() => setStep({ name: "sign-in", server: it().server })}
                    >
                      {t(state().signInNeeded ? "setup.signIn" : "account.other")}
                    </button>
                  </div>
                </section>
              )}
            </Show>
            <Switch>
              {/* The server only answers a device that is signed in, and the vault has its tokens. */}
              <Match when={state().status === "unlocked" && !state().signInNeeded}>
                <MasterPassword client={client} onStart={() => setNew(false)} />
                <TwoStep client={client} onStart={() => setNew(false)} />
                <Devices client={client} onStart={() => setNew(false)} />
              </Match>
              <Match when={state().status === "locked"}>
                <Unlock client={client} retryAt={state().retryAt} onState={setState} />
              </Match>
            </Switch>
            <Show when={settings()}>
              {(it) => (
                <>
                  <Security
                    settings={it()}
                    onChange={(change) => void update(change)}
                    clipboardAccess={access.clipboard}
                  />
                  <Autofill
                    settings={it()}
                    onChange={(change) => void update(change)}
                    mode={state().mode}
                    onAllowAccess={() => report(access.requestFull())}
                    onDropAccess={() => report(access.dropFull(account()?.server))}
                  />
                </>
              )}
            </Show>
            {/* The tags are encrypted. */}
            <Show when={state().status === "unlocked"}>
              <Tags
                client={client}
                state={state()}
                onStart={() => setNotice(null)}
                onSaved={() => setNotice(t("settings.saved"))}
              />
            </Show>
            <Show when={account() && access.requestNative}>
              {(request) => <Desktop client={client} requestAccess={request()} />}
            </Show>
            {/* Agents reach the browser only through the desktop app. */}
            <Show when={account() && access.requestNative && settings()}>
              {(it) => (
                <Agents
                  settings={it()}
                  requestRecords={access.requestAgentRecords}
                  onChange={(change) => void update(change)}
                />
              )}
            </Show>
            {/* The names of the websites are encrypted. */}
            <Show when={state().status === "unlocked"}>
              <Sites client={client} />
            </Show>
          </>
        );
    }
  }

  return (
    <main class="page">
      <Show when={step().name !== "settings"}>
        <Mark />
      </Show>
      {currentStep()}
      <div role="status" class="toast">
        {notice()}
      </div>
      <Show when={error()}>
        <p class="error message" role="alert">
          {error()}
        </p>
      </Show>
    </main>
  );
}
