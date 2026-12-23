import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { ProtocolError } from "@/src/protocol/errors.ts";
import { loadTexts, t } from "@/src/ui/i18n.ts";
import { CreateAccount } from "@/src/ui/onboarding/CreateAccount.tsx";
import { Permissions } from "@/src/ui/onboarding/Permissions.tsx";
import { SecondFactor } from "@/src/ui/onboarding/SecondFactor.tsx";
import { Server } from "@/src/ui/onboarding/Server.tsx";
import { SignIn } from "@/src/ui/onboarding/SignIn.tsx";
import { type Answers, expectAccessible, fails, fakeClient, mount, unmount } from "./support/ui.ts";

beforeAll(() => loadTexts("en"));
afterEach(unmount);

/** The control of the label with this text. */
function field<T extends HTMLElement>(root: ParentNode, label: string): T {
  const control = [...root.querySelectorAll<HTMLLabelElement>("label")].find(
    (it) => it.textContent === label,
  )?.control;
  if (control === undefined || control === null) throw new Error(`No field: ${label}`);
  return control as T;
}

function clickText(host: HTMLElement, text: string): void {
  const button = [...host.querySelectorAll("button")].find((it) => it.textContent === text);
  if (button === undefined) throw new Error(`No button: ${text}`);
  button.click();
}

const alertText = (host: HTMLElement): string | null =>
  host.querySelector("[role=alert]")?.textContent ?? null;

const password = (host: HTMLElement): HTMLInputElement =>
  field<HTMLInputElement>(host, t("unlock.masterPassword"));

describe("onboarding: server", () => {
  it("asks the browser in the click and continues with the normalised origin", async () => {
    const asked: string[] = [];
    const next: string[] = [];
    const host = mount(() => (
      <Server
        initial=""
        requestAccess={(origin) => {
          asked.push(origin);
          return Promise.resolve(true);
        }}
        onNext={(origin) => next.push(origin)}
      />
    ));
    await userEvent.fill(field<HTMLInputElement>(host, t("setup.server")), "vault.example.com");
    clickText(host, t("action.continue"));
    // Checked without awaiting: the browser only allows this during the click.
    expect(asked).toEqual(["https://vault.example.com"]);
    await expect.poll(() => next).toEqual(["https://vault.example.com"]);
    await expectAccessible(host);
  });

  it("explains a refusal, a failure, an invalid and an insecure address", async () => {
    const refused = mount(() => (
      <Server
        initial="vault.example.com"
        requestAccess={() => Promise.resolve(false)}
        onNext={() => {}}
      />
    ));
    clickText(refused, t("action.continue"));
    await expect.poll(() => alertText(refused)).toBe(t("setup.accessNeeded"));
    await expectAccessible(refused);
    unmount();

    const rejected = mount(() => (
      <Server
        initial="vault.example.com"
        requestAccess={() => Promise.reject(new Error("no"))}
        onNext={() => {}}
      />
    ));
    clickText(rejected, t("action.continue"));
    await expect.poll(() => alertText(rejected)).toBe(t("setup.accessNeeded"));
    unmount();

    const invalid = mount(() => (
      <Server initial="not a url" requestAccess={() => Promise.resolve(true)} onNext={() => {}} />
    ));
    clickText(invalid, t("action.continue"));
    expect(alertText(invalid)).toBe(t("setup.invalidServer"));
    await expectAccessible(invalid);
    unmount();

    const insecure = mount(() => (
      <Server
        initial="http://vault.example.com"
        requestAccess={() => Promise.resolve(true)}
        onNext={() => {}}
      />
    ));
    clickText(insecure, t("action.continue"));
    expect(alertText(insecure)).toBe(t("setup.insecureServer"));
  });
});

function signIn(answers: Answers, initialEmail = "jane@example.com") {
  const fake = fakeClient(answers);
  const next: string[] = [];
  const host = mount(() => (
    <SignIn
      client={fake.client}
      server="https://vault.example.com"
      initialEmail={initialEmail}
      onBack={() => {}}
      onCreate={(email) => next.push(`create ${email}`)}
      onNext={(value) => next.push(value)}
    />
  ));
  return { host, fake, next };
}

describe("onboarding: create an account", () => {
  const PASSWORD = "velvet anchor mosaic thunder";
  function create(answers: Answers) {
    const fake = fakeClient(answers);
    const done: number[] = [];
    const host = mount(() => (
      <CreateAccount
        client={fake.client}
        server="https://vault.example.com"
        initialEmail="jane@example.com"
        onBack={() => {}}
        onDone={() => done.push(1)}
      />
    ));
    const type = async (first: string, second: string) => {
      await userEvent.fill(field<HTMLInputElement>(host, t("unlock.masterPassword")), first);
      await userEvent.fill(field<HTMLInputElement>(host, t("account.repeat")), second);
    };
    return { host, fake, done, type };
  }

  it("is offered next to signing in, and keeps the email", () => {
    const { host, next } = signIn({});
    clickText(host, t("account.create"));
    expect(next).toEqual(["create jane@example.com"]);
  });

  it("wants the same password twice", async () => {
    const { host, fake, done, type } = create({ "auth/register": () => null });
    await type(PASSWORD, "velvet");
    clickText(host, t("account.create"));
    expect(host.textContent).toContain(t("account.mismatch"));
    expect(fake.sent).toEqual([]);
    await expectAccessible(host);
    await type(PASSWORD, PASSWORD);
    expect(host.textContent).not.toContain(t("account.mismatch"));
    clickText(host, t("account.create"));
    await expect.poll(() => done).toEqual([1]);
    expect(fake.payloads("auth/register")).toEqual([
      { serverUrl: "https://vault.example.com", email: "jane@example.com", password: PASSWORD },
    ]);
  });

  it("wants an email address", async () => {
    const { host, fake, type } = create({});
    await userEvent.fill(field<HTMLInputElement>(host, t("setup.email")), "jane");
    await type(PASSWORD, PASSWORD);
    clickText(host, t("account.create"));
    expect(host.textContent).toContain(t("account.emailNeeded"));
    expect(fake.sent).toEqual([]);
  });

  it("signs in to the new account when the changes of the previous one may go", async () => {
    const { host, fake, done, type } = create({
      "auth/register": fails("UnsavedChanges"),
      "auth/sign-in": () => ({ next: "done" }),
    });
    await type(PASSWORD, PASSWORD);
    clickText(host, t("account.create"));
    await expect.poll(() => host.textContent).toContain(t("setup.unsaved"));
    clickText(host, t("setup.discard"));
    await expect.poll(() => done).toEqual([1]);
    expect(fake.payloads("auth/sign-in")).toMatchObject([{ discardUnsaved: true }]);
  });

  it("says why it did not work", async () => {
    for (const [code, text] of [
      ["WeakPassword", t("account.weak")],
      ["AccountExists", t("account.exists")],
      ["RegistrationClosed", t("account.closed")],
    ] as const) {
      const { host, type } = create({ "auth/register": fails(code) });
      await type(PASSWORD, PASSWORD);
      clickText(host, t("account.create"));
      await expect.poll(() => host.textContent).toContain(text);
      unmount();
    }
  });
});

describe("onboarding: sign in", () => {
  it("sends the email and the password, and empties the password on success", async () => {
    const { host, fake, next } = signIn({ "auth/sign-in": () => ({ next: "done" }) });
    await userEvent.fill(field<HTMLInputElement>(host, t("setup.email")), "jane@example.com");
    await userEvent.fill(password(host), "hunter2");
    clickText(host, t("setup.signIn"));
    await expect.poll(() => next).toEqual(["done"]);
    expect(fake.payloads("auth/sign-in")).toEqual([
      { serverUrl: "https://vault.example.com", email: "jane@example.com", password: "hunter2" },
    ]);
    expect(password(host).value).toBe("");
  });

  it("sends once when the form is submitted twice", async () => {
    const { host, fake, next } = signIn({ "auth/sign-in": () => ({ next: "done" }) });
    await userEvent.fill(password(host), "hunter2");
    const button = host.querySelector<HTMLButtonElement>("button[type=submit]");
    button?.click();
    button?.click();
    await expect.poll(() => next).toEqual(["done"]);
    expect(fake.payloads("auth/sign-in")).toHaveLength(1);
  });

  it("does nothing while a field is empty", async () => {
    const { host, fake } = signIn({}, "");
    clickText(host, t("setup.signIn"));
    expect(fake.sent).toEqual([]);
    await userEvent.fill(field<HTMLInputElement>(host, t("setup.email")), "jane@example.com");
    clickText(host, t("setup.signIn"));
    expect(fake.sent).toEqual([]);
  });

  it("reports a wrong password and selects the field", async () => {
    const { host } = signIn({ "auth/sign-in": fails("AuthenticationFailed") });
    await userEvent.fill(password(host), "wrong");
    clickText(host, t("setup.signIn"));
    await expect.poll(() => alertText(host)).toBe(t("setup.wrongPassword"));
    expect(document.activeElement).toBe(password(host));
    await expectAccessible(host);
  });

  it("offers to discard unsaved changes and repeats the request", async () => {
    const { host, fake, next } = signIn({
      "auth/sign-in": (payload) => {
        if (payload.discardUnsaved !== true) throw new ProtocolError("UnsavedChanges");
        return { next: "done" };
      },
    });
    await userEvent.fill(password(host), "hunter2");
    clickText(host, t("setup.signIn"));
    await expect.poll(() => alertText(host)).toBe(t("setup.unsaved"));
    await expectAccessible(host);
    clickText(host, t("setup.discard"));
    await expect.poll(() => next).toEqual(["done"]);
    expect(fake.payloads("auth/sign-in")).toEqual([
      { serverUrl: "https://vault.example.com", email: "jane@example.com", password: "hunter2" },
      {
        serverUrl: "https://vault.example.com",
        email: "jane@example.com",
        password: "hunter2",
        discardUnsaved: true,
      },
    ]);
  });

  it("hides the discard button as soon as the user types", async () => {
    const { host } = signIn({
      "auth/sign-in": () => {
        throw new ProtocolError("UnsavedChanges");
      },
    });
    await userEvent.fill(password(host), "hunter2");
    clickText(host, t("setup.signIn"));
    await expect.poll(() => host.textContent).toContain(t("setup.discard"));
    await userEvent.type(field<HTMLInputElement>(host, t("setup.email")), "x");
    expect(host.textContent).not.toContain(t("setup.discard"));
  });
});

function secondFactor(answers: Answers) {
  const fake = fakeClient(answers);
  const done: number[] = [];
  const restarts: number[] = [];
  const host = mount(() => (
    <SecondFactor
      client={fake.client}
      onDone={() => done.push(1)}
      onRestart={() => restarts.push(1)}
    />
  ));
  return { host, fake, done, restarts };
}

describe("onboarding: second factor", () => {
  it("sends the code without spaces for both methods", async () => {
    const totp = secondFactor({ "auth/second-factor": () => null });
    await userEvent.fill(field<HTMLInputElement>(totp.host, t("setup.totp")), "123 456");
    clickText(totp.host, t("action.continue"));
    await expect.poll(() => totp.done).toEqual([1]);
    expect(totp.fake.payloads("auth/second-factor")).toEqual([{ method: "totp", code: "123456" }]);
    unmount();

    const recovery = secondFactor({ "auth/second-factor": () => null });
    clickText(recovery.host, t("setup.useRecoveryCode"));
    await userEvent.fill(
      field<HTMLInputElement>(recovery.host, t("setup.recoveryCode")),
      "abc 123",
    );
    clickText(recovery.host, t("action.continue"));
    await expect.poll(() => recovery.done).toEqual([1]);
    expect(recovery.fake.payloads("auth/second-factor")).toEqual([
      { method: "recovery-code", code: "abc123" },
    ]);
  });

  it("does nothing with an empty code", async () => {
    const { host, fake } = secondFactor({});
    clickText(host, t("action.continue"));
    expect(fake.sent).toEqual([]);
  });

  it("switches the method and empties the field", async () => {
    const { host } = secondFactor({});
    await userEvent.fill(field<HTMLInputElement>(host, t("setup.totp")), "123456");
    clickText(host, t("setup.useRecoveryCode"));
    expect(field<HTMLInputElement>(host, t("setup.recoveryCode")).value).toBe("");
    clickText(host, t("setup.useTotp"));
    expect(field<HTMLInputElement>(host, t("setup.totp")).value).toBe("");
  });

  it("reports a wrong code", async () => {
    const { host } = secondFactor({ "auth/second-factor": fails("AuthenticationFailed") });
    await userEvent.fill(field<HTMLInputElement>(host, t("setup.totp")), "000000");
    clickText(host, t("action.continue"));
    await expect.poll(() => alertText(host)).toBe(t("setup.wrongCode"));
    await expectAccessible(host);
  });

  it("asks to sign in again when the sign-in expired", async () => {
    const { host, restarts } = secondFactor({ "auth/second-factor": fails("SignInNeeded") });
    await userEvent.fill(field<HTMLInputElement>(host, t("setup.totp")), "000000");
    clickText(host, t("action.continue"));
    await expect.poll(() => alertText(host)).toBe(t("setup.expired"));
    await expectAccessible(host);
    clickText(host, t("setup.signIn"));
    expect(restarts).toEqual([1]);
  });
});

describe("onboarding: permissions", () => {
  it("asks the browser in the click and goes on when it is allowed", async () => {
    const asked: number[] = [];
    const done: number[] = [];
    const host = mount(() => (
      <Permissions
        requestAccess={() => {
          asked.push(1);
          return Promise.resolve(true);
        }}
        onDone={() => done.push(1)}
      />
    ));
    clickText(host, t("settings.allowAccess"));
    // Checked without awaiting: the browser only allows this during the click.
    expect(asked).toEqual([1]);
    await expect.poll(() => done).toEqual([1]);
  });

  it("stays when it is refused, and goes on with later", async () => {
    const done: number[] = [];
    const host = mount(() => (
      <Permissions requestAccess={() => Promise.resolve(false)} onDone={() => done.push(1)} />
    ));
    clickText(host, t("settings.allowAccess"));
    expect(done).toEqual([]);
    expect(host.querySelector("[role=alert]")).toBeNull();
    clickText(host, t("setup.later"));
    expect(done).toEqual([1]);
  });
});

describe("onboarding: secrets and accessibility", () => {
  it("never puts the password in the markup", async () => {
    const { host } = signIn({ "auth/sign-in": fails("AuthenticationFailed") });
    await userEvent.fill(password(host), "hunter2");
    clickText(host, t("setup.signIn"));
    await expect.poll(() => alertText(host)).toBe(t("setup.wrongPassword"));
    expect(host.innerHTML).not.toContain("hunter2");
  });

  it("is accessible, also with an error shown", async () => {
    const server = mount(() => (
      <Server initial="not a url" requestAccess={() => Promise.resolve(true)} onNext={() => {}} />
    ));
    clickText(server, t("action.continue"));
    expect(alertText(server)).toBe(t("setup.invalidServer"));
    await expectAccessible(server);
    unmount();

    const signedIn = signIn({ "auth/sign-in": fails("AuthenticationFailed") }).host;
    await userEvent.fill(password(signedIn), "wrong");
    clickText(signedIn, t("setup.signIn"));
    await expect.poll(() => alertText(signedIn)).toBe(t("setup.wrongPassword"));
    await expectAccessible(signedIn);
    unmount();

    const second = secondFactor({ "auth/second-factor": fails("AuthenticationFailed") });
    await userEvent.fill(field<HTMLInputElement>(second.host, t("setup.totp")), "000000");
    clickText(second.host, t("action.continue"));
    await expect.poll(() => alertText(second.host)).toBe(t("setup.wrongCode"));
    await expectAccessible(second.host);
    unmount();

    const permissions = mount(() => (
      <Permissions requestAccess={() => Promise.resolve(false)} onDone={() => {}} />
    ));
    await expectAccessible(permissions);
  });
});
