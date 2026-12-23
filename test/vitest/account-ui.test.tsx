import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import type { Device, TwoStep as TwoStepState } from "@/src/protocol/messages.ts";
import { loadTexts, t } from "@/src/ui/i18n.ts";
import { Devices } from "@/src/ui/settings/Devices.tsx";
import { MasterPassword } from "@/src/ui/settings/MasterPassword.tsx";
import { TwoStep } from "@/src/ui/settings/TwoStep.tsx";
import "@/entrypoints/options/style.css";
import { type Answers, expectAccessible, fails, fakeClient, mount, unmount } from "./support/ui.ts";

// The sections of the settings that change the account.

beforeAll(() => loadTexts("en"));
afterEach(unmount);

const button = (host: HTMLElement, name: string) =>
  [...host.querySelectorAll<HTMLButtonElement>("button")].find(
    (it) => (it.getAttribute("aria-label") ?? it.textContent) === name,
  );
function press(host: HTMLElement, name: string): void {
  const found = button(host, name);
  if (found === undefined) throw new Error(`no button "${name}"`);
  found.click();
}
const control = (host: HTMLElement, label: string) =>
  [...host.querySelectorAll("label")].find((it) => it.textContent === label)
    ?.control as HTMLInputElement;

describe("master password", () => {
  const NEXT = "velvet anchor mosaic thunder";
  async function open(answers: Answers) {
    const fake = fakeClient(answers);
    const host = mount(() => <MasterPassword client={fake.client} onStart={() => {}} />);
    press(host, t("account.change"));
    await userEvent.fill(control(host, t("account.current")), "old");
    await userEvent.fill(control(host, t("account.new")), NEXT);
    await userEvent.fill(control(host, t("account.repeatNew")), NEXT);
    return { host, ...fake };
  }

  it("is changed, and the fields go away", async () => {
    const { host, payloads } = await open({ "account/change-password": () => null });
    await expectAccessible(host);
    press(host, t("account.change"));
    await expect.poll(() => host.textContent).toContain(t("account.changed"));
    expect(host.querySelector("input")).toBeNull();
    expect(payloads("account/change-password")).toEqual([{ password: "old", next: NEXT }]);
  });

  it("stays open with the reason when it fails", async () => {
    for (const [code, text] of [
      ["AuthenticationFailed", t("unlock.wrongPassword")],
      ["PasswordUncertain", t("account.uncertain")],
      ["WeakPassword", t("account.weak")],
    ] as const) {
      const { host } = await open({ "account/change-password": fails(code) });
      press(host, t("account.change"));
      await expect.poll(() => host.textContent).toContain(text);
      expect(control(host, t("account.current"))).toBeDefined();
      unmount();
    }
  });
});

describe("two-step sign-in", () => {
  const SETUP = { key: "JBSWY3DPEHPK3PXP", uri: "otpauth://totp/x?secret=A", proof: "proof" };
  const CODES = ["AAAA-BBBB-CCCC", "DDDD-EEEE-FFFF"];
  function open(isOn: boolean, answers: Answers = {}) {
    let state: TwoStepState = { isOn, codesLeft: isOn ? 3 : 0 };
    const set = (next: TwoStepState) => {
      state = next;
    };
    const fake = fakeClient({
      "two-step/get": () => state,
      "two-step/start": () => SETUP,
      "two-step/enable": () => {
        set({ isOn: true, codesLeft: 10 });
        return { codes: CODES };
      },
      "clipboard/copy": () => null,
      "two-step/new-codes": () => ({ codes: CODES }),
      "two-step/disable": () => {
        set({ isOn: false, codesLeft: 0 });
        return null;
      },
      ...answers,
    });
    return { host: mount(() => <TwoStep client={fake.client} onStart={() => {}} />), ...fake };
  }
  async function confirm(host: HTMLElement): Promise<void> {
    await expect.poll(() => control(host, t("unlock.masterPassword"))).toBeDefined();
    await userEvent.fill(control(host, t("unlock.masterPassword")), "secret");
    press(host, t("action.continue"));
  }

  it("is turned on with a code, and shows the recovery codes once", async () => {
    const { host, payloads } = open(false);
    await expect.poll(() => button(host, t("twoStep.turnOn"))).toBeDefined();
    press(host, t("twoStep.turnOn"));
    await confirm(host);
    await expect.poll(() => host.querySelector("svg.qr path")).not.toBeNull();
    expect(host.textContent).toContain("JBSW Y3DP EHPK 3PXP");
    await expectAccessible(host);
    await userEvent.fill(control(host, t("setup.totp")), "123 456");
    press(host, t("twoStep.turnOn"));
    await expect.poll(() => host.textContent).toContain(CODES[1]);
    expect(payloads("two-step/enable")).toEqual([
      { proof: "proof", key: SETUP.key, code: "123456" },
    ]);
    await expectAccessible(host);
    press(host, t("action.copy"));
    await expect.poll(() => payloads("clipboard/copy")).toEqual([{ text: CODES.join("\n") }]);
    // Closing the tab now would lose them.
    const isStopped = () => !dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(isStopped()).toBe(true);
    press(host, t("twoStep.saved"));
    expect(isStopped()).toBe(false);
    expect(host.textContent).not.toContain(CODES[1]);
    await expect.poll(() => host.textContent).toContain(t("twoStep.on", { count: 10 }));
  });

  it("lets the user try another code", async () => {
    const { host } = open(false, { "two-step/enable": fails("WrongCode") });
    await expect.poll(() => button(host, t("twoStep.turnOn"))).toBeDefined();
    press(host, t("twoStep.turnOn"));
    await confirm(host);
    await expect.poll(() => control(host, t("setup.totp"))).toBeDefined();
    await userEvent.fill(control(host, t("setup.totp")), "000000");
    press(host, t("twoStep.turnOn"));
    await expect.poll(() => host.textContent).toContain(t("setup.wrongCode"));
  });

  it("is turned off with the password", async () => {
    const { host, payloads } = open(true);
    await expect.poll(() => button(host, t("twoStep.turnOff"))).toBeDefined();
    await expectAccessible(host);
    press(host, t("twoStep.turnOff"));
    await confirm(host);
    await expect.poll(() => host.textContent).toContain(t("twoStep.off"));
    expect(payloads("two-step/disable")).toEqual([{ password: "secret" }]);
  });

  it("keeps everything when the password is wrong or the user gives up", async () => {
    const { host } = open(true, { "two-step/new-codes": fails("AuthenticationFailed") });
    await expect.poll(() => button(host, t("twoStep.newCodes"))).toBeDefined();
    press(host, t("twoStep.newCodes"));
    await confirm(host);
    await expect.poll(() => host.textContent).toContain(t("unlock.wrongPassword"));
    press(host, t("action.cancel"));
    expect(host.textContent).toContain(t("twoStep.on", { count: 3 }));
  });
});

describe("devices", () => {
  const PHONE = { id: "p", name: "Edge, Windows", lastSeenAt: 1_700_000_000_000, isCurrent: false };
  const OWN = { id: "o", name: "Chrome, Linux", lastSeenAt: 1, isCurrent: true };

  it("lists this one first, and signs another one out after a question", async () => {
    let devices: readonly Device[] = [PHONE, OWN];
    const { client, payloads } = fakeClient({
      "devices/list": () => devices,
      "devices/sign-out": ({ deviceId }) => {
        devices = devices.filter((it) => it.id !== deviceId);
        return null;
      },
    });
    const host = mount(() => <Devices client={client} onStart={() => {}} />);
    const names = () => [...host.querySelectorAll(".row-title")].map((it) => it.textContent);
    await expect.poll(names).toEqual([OWN.name, PHONE.name]);
    host.querySelectorAll<HTMLButtonElement>(".devices .button")[1]?.click();
    // Another device may have the same name.
    expect(host.querySelector(".confirm")?.textContent).toMatch(/Edge, Windows, last used Nov \d+/);
    await expectAccessible(host);
    expect(payloads("devices/sign-out")).toEqual([]);
    host.querySelector<HTMLButtonElement>(".confirm .danger")?.click();
    await expect.poll(names).toEqual([OWN.name]);
    expect(payloads("devices/sign-out")).toEqual([{ deviceId: "p" }]);
  });

  it("says when the list cannot be loaded", async () => {
    const { client } = fakeClient({ "devices/list": fails("Offline") });
    const host = mount(() => <Devices client={client} onStart={() => {}} />);
    await expect.poll(() => host.textContent).toContain(t("error.offline"));
  });
});
