import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import type { SessionState, Settings, SiteEntry, TagFilter } from "@/src/protocol/messages.ts";
import { errorText, loadTexts, t } from "@/src/ui/i18n.ts";
import { Agents } from "@/src/ui/settings/Agents.tsx";
import { Autofill } from "@/src/ui/settings/Autofill.tsx";
import { Security } from "@/src/ui/settings/Security.tsx";
import { Sites } from "@/src/ui/settings/Sites.tsx";
import { Tags } from "@/src/ui/settings/Tags.tsx";
import { expectAccessible, fails, fakeClient, mount, unmount } from "./support/ui.ts";

// The settings sections of the options page: what each control reports, and how the sites list
// behaves while it reloads.

beforeAll(() => loadTexts("en"));
afterEach(unmount);

const SETTINGS: Settings = {
  lockAfterMinutes: 15,
  clipboardClearSeconds: 30,
  inlineMenu: true,
  accessibleMenu: false,
  continueSignIn: true,
  copyTotpAfterFill: false,
  passkeyUpgrades: true,
  lockWithDesktop: false,
  agentFill: false,
};

/** The control that belongs to the label with this text. */
function fieldOf<T extends HTMLElement>(host: HTMLElement, label: string): T {
  const found = [...host.querySelectorAll("label")].find((it) => it.textContent === label);
  if (found === undefined || found.control === null) throw new Error(`no control for ${label}`);
  return found.control as T;
}

function buttonOf(host: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll("button")].find((it) => it.textContent === text);
}

const legendsOf = (host: HTMLElement): string[] =>
  [...host.querySelectorAll("legend")].map((it) => it.textContent ?? "");

function siteOf(host: HTMLElement, name: string): HTMLFieldSetElement {
  const found = [...host.querySelectorAll("fieldset")].find(
    (it) => it.querySelector("legend")?.textContent === name,
  );
  if (found === undefined) throw new Error(`no site ${name}`);
  return found;
}

function entry(
  host: string,
  extra?: {
    readonly neverSave?: boolean;
    readonly suggestionsOff?: boolean;
    readonly corrections?: SiteEntry["corrections"];
  },
): SiteEntry {
  return {
    host,
    neverSave: extra?.neverSave ?? false,
    suggestionsOff: extra?.suggestionsOff ?? false,
    corrections: extra?.corrections ?? [],
  };
}

describe("options: the tags of this browser", () => {
  const state: SessionState = {
    ...{ status: "unlocked", mode: "full", offline: false, signInNeeded: false, retryAt: null },
  };
  function show(filter: TagFilter, isBroken = false) {
    const fake = fakeClient({
      "tag-filter/get": () => filter,
      "tag-filter/set": isBroken ? fails("Offline") : () => null,
    });
    const done: string[] = [];
    const host = mount(() => (
      <Tags
        client={fake.client}
        state={state}
        onStart={() => done.push("start")}
        onSaved={() => done.push("saved")}
      />
    ));
    const chips = () =>
      [...host.querySelectorAll<HTMLButtonElement>(".chip")].map(
        (it) => `${it.title}:${it.getAttribute("aria-pressed")}`,
      );
    return { ...fake, host, done, chips };
  }

  it("are chosen one by one, and the first one goes to new items", async () => {
    const { host, payloads, chips, done } = show({
      ...{ known: ["Home", "Work"], chosen: ["Work"], missing: [] },
    });
    await expect.poll(chips).toEqual(["Home:false", "Work:true"]);
    expect(host.textContent).toContain(t("tags.new", { name: "Work" }));
    await expectAccessible(host);
    host.querySelector<HTMLButtonElement>("[title=Home]")?.click();
    await expect.poll(chips).toEqual(["Home:true", "Work:true"]);
    host.querySelector<HTMLButtonElement>("[title=Work]")?.click();
    expect(payloads("tag-filter/set")).toEqual([{ tags: ["Work", "Home"] }, { tags: ["Home"] }]);
    await expect.poll(() => done.filter((it) => it === "saved")).toHaveLength(2);
    expect(host.textContent).toContain(t("tags.new", { name: "Home" }));
  });

  it("say what is gone, and take back what could not be stored", async () => {
    const { host, chips } = show({ known: ["Job"], chosen: [], missing: ["Work"] }, true);
    await expect.poll(() => host.textContent).toContain(t("tags.missing", { names: "Work" }));
    host.querySelector<HTMLButtonElement>("[title=Job]")?.click();
    await expect.poll(() => host.textContent).toContain(t("error.offline"));
    expect(chips()).toEqual(["Job:false"]);
  });

  it("are not mentioned in a vault without tags", async () => {
    const { host, payloads } = show({ known: [], chosen: [], missing: [] });
    await expect.poll(() => payloads("tag-filter/get")).toHaveLength(1);
    expect(host.textContent).toBe("");
  });
});

describe("options: the settings sections", () => {
  it("reports only the key that a control changed", async () => {
    const changes: unknown[] = [];
    const host = mount(() => (
      <Security settings={SETTINGS} onChange={(change) => changes.push(change)} />
    ));
    await userEvent.selectOptions(fieldOf<HTMLSelectElement>(host, t("settings.lockAfter")), "60");
    await userEvent.selectOptions(fieldOf<HTMLSelectElement>(host, t("settings.clipboard")), "0");
    fieldOf<HTMLInputElement>(host, t("settings.lockWithDesktop")).click();
    expect(changes).toEqual([
      { lockAfterMinutes: 60 },
      { clipboardClearSeconds: 0 },
      { lockWithDesktop: true },
    ]);

    unmount();
    const autofillChanges: unknown[] = [];
    const autofillHost = mount(() => (
      <Autofill
        settings={SETTINGS}
        mode="full"
        onAllowAccess={() => {}}
        onDropAccess={() => {}}
        onChange={(change) => autofillChanges.push(change)}
      />
    ));
    fieldOf<HTMLInputElement>(autofillHost, t("settings.inlineMenu")).click();
    fieldOf<HTMLInputElement>(autofillHost, t("settings.accessibleMenu")).click();
    fieldOf<HTMLInputElement>(autofillHost, t("settings.continueSignIn")).click();
    fieldOf<HTMLInputElement>(autofillHost, t("settings.copyTotp")).click();
    fieldOf<HTMLInputElement>(autofillHost, t("settings.passkeyUpgrades")).click();
    expect(autofillChanges).toEqual([
      { inlineMenu: false },
      { accessibleMenu: true },
      { continueSignIn: false },
      { copyTotpAfterFill: true },
      { passkeyUpgrades: false },
    ]);
  });

  it("lets agents fill only after the user has acknowledged what that means", async () => {
    const changes: unknown[] = [];
    const onChange = (change: unknown) => changes.push(change);
    const host = mount(() => <Agents settings={SETTINGS} onChange={onChange} />);
    buttonOf(host, t("agents.turnOn"))?.click();
    expect(changes).toEqual([]);
    for (const text of [
      ...(["agents.limit", "agent.fill.exposure"] as const),
      ...(["agents.account", "agent.fill.separateProfile"] as const),
    ]) {
      expect(host.textContent).toContain(t(text));
    }
    expect(buttonOf(host, t("agents.turnOn"))?.disabled).toBe(true);
    await expectAccessible(host);
    // Going back forgets the acknowledgement.
    fieldOf<HTMLInputElement>(host, t("agents.understood")).click();
    buttonOf(host, t("action.cancel"))?.click();
    buttonOf(host, t("agents.turnOn"))?.click();
    expect(buttonOf(host, t("agents.turnOn"))?.disabled).toBe(true);
    fieldOf<HTMLInputElement>(host, t("agents.understood")).click();
    buttonOf(host, t("agents.turnOn"))?.click();
    await expect.poll(() => changes).toEqual([{ agentFill: true }]);
  });

  it("keeps agents off when the browser may not let the records name websites", async () => {
    const changes: unknown[] = [];
    let answer = false;
    let asked = 0;
    const requestRecords = async () => {
      asked++;
      return answer;
    };
    const host = mount(() => (
      <Agents
        settings={SETTINGS}
        requestRecords={requestRecords}
        onChange={(change) => changes.push(change)}
      />
    ));
    buttonOf(host, t("agents.turnOn"))?.click();
    fieldOf<HTMLInputElement>(host, t("agents.understood")).click();
    buttonOf(host, t("agents.turnOn"))?.click();
    await Promise.resolve();
    expect([asked, changes]).toEqual([1, []]);
    answer = true;
    buttonOf(host, t("agents.turnOn"))?.click();
    await expect.poll(() => changes).toEqual([{ agentFill: true }]);
  });

  it("turns agents off with one click", async () => {
    const changes: unknown[] = [];
    const settings = { ...SETTINGS, agentFill: true };
    const host = mount(() => (
      <Agents settings={settings} onChange={(change) => changes.push(change)} />
    ));
    await expectAccessible(host);
    buttonOf(host, t("agents.turnOff"))?.click();
    expect(changes).toEqual([{ agentFill: false }]);
  });

  it("shows a stored value that is not one of the choices, in its place", () => {
    const host = mount(() => (
      <Security
        settings={{ ...SETTINGS, lockAfterMinutes: 7, clipboardClearSeconds: 45 }}
        onChange={() => {}}
      />
    ));
    const lock = fieldOf<HTMLSelectElement>(host, t("settings.lockAfter"));
    expect(lock.value).toBe("7");
    expect([...lock.options].map((it) => it.textContent)).toEqual([
      "1 min",
      "5 min",
      "7 min",
      "15 min",
      "30 min",
      "1 h",
      "4 h",
      "24 h",
    ]);
    const clipboard = fieldOf<HTMLSelectElement>(host, t("settings.clipboard"));
    expect(clipboard.value).toBe("45");
    expect([...clipboard.options].map((it) => it.textContent)).toEqual([
      "Never",
      "10 s",
      "30 s",
      "45 s",
      "60 s",
      "120 s",
    ]);
  });

  it("asks the browser before it clears only what was copied here", async () => {
    let allowed = false;
    let answer = false;
    const access = {
      isAllowed: async () => allowed,
      request: async () => {
        allowed = answer;
        return answer;
      },
      drop: async () => {
        allowed = false;
        return true;
      },
    };
    const host = mount(() => (
      <Security settings={SETTINGS} onChange={() => {}} clipboardAccess={access} />
    ));
    const box = fieldOf<HTMLInputElement>(host, t("settings.onlyOwnClipboard"));
    await expectAccessible(host);
    box.click();
    // The user has refused.
    await expect.poll(() => box.checked).toBe(false);
    answer = true;
    box.click();
    await expect.poll(() => allowed && box.checked).toBe(true);
    box.click();
    await expect.poll(() => allowed || box.checked).toBe(false);

    unmount();
    const never = { ...SETTINGS, clipboardClearSeconds: 0 };
    const neverHost = mount(() => (
      <Security settings={never} onChange={() => {}} clipboardAccess={access} />
    ));
    expect(fieldOf<HTMLInputElement>(neverHost, t("settings.onlyOwnClipboard")).disabled).toBe(
      true,
    );

    unmount();
    // Safari cannot read the clipboard.
    const safariHost = mount(() => <Security settings={SETTINGS} onChange={() => {}} />);
    expect(safariHost.textContent).not.toContain(t("settings.onlyOwnClipboard"));
  });

  it("offers the access button of the mode and runs it during the click", () => {
    let allowed = 0;
    let dropped = 0;
    const fullHost = mount(() => (
      <Autofill
        settings={SETTINGS}
        mode="full"
        onAllowAccess={() => {
          allowed += 1;
        }}
        onDropAccess={() => {
          dropped += 1;
        }}
        onChange={() => {}}
      />
    ));
    expect(buttonOf(fullHost, t("settings.allowAccess"))).toBeUndefined();
    buttonOf(fullHost, t("settings.dropAccess"))?.click();
    // Directly after the click, without awaiting anything.
    expect(dropped).toBe(1);
    expect(allowed).toBe(0);

    unmount();
    const minimalHost = mount(() => (
      <Autofill
        settings={SETTINGS}
        mode="minimal"
        onAllowAccess={() => {
          allowed += 1;
        }}
        onDropAccess={() => {
          dropped += 1;
        }}
        onChange={() => {}}
      />
    ));
    expect(buttonOf(minimalHost, t("settings.dropAccess"))).toBeUndefined();
    buttonOf(minimalHost, t("settings.allowAccess"))?.click();
    expect(allowed).toBe(1);
    expect(dropped).toBe(1);
  });

  it("keeps the accessible menu off while the inline menu is off", () => {
    const host = mount(() => (
      <Autofill
        settings={{ ...SETTINGS, inlineMenu: false }}
        mode="minimal"
        onAllowAccess={() => {}}
        onDropAccess={() => {}}
        onChange={() => {}}
      />
    ));
    expect(fieldOf<HTMLInputElement>(host, t("settings.accessibleMenu")).disabled).toBe(true);
  });
});

describe("options: sites", () => {
  it("lists the sites sorted and sends only the changed key", async () => {
    const fake = fakeClient({
      "sites/list": () => [entry("b.test"), entry("a.test"), entry("c.test")],
      "sites/set": () => null,
      "sites/reset": () => null,
    });
    const host = mount(() => <Sites client={fake.client} />);
    await expect.poll(() => legendsOf(host)).toEqual(["a.test", "b.test", "c.test"]);

    fieldOf<HTMLInputElement>(siteOf(host, "a.test"), t("settings.neverSave")).click();
    await expect
      .poll(() => fake.payloads("sites/set"))
      .toEqual([{ host: "a.test", neverSave: true }]);
    // The list is loaded again after the request.
    await expect.poll(() => fake.payloads("sites/list").length).toBe(2);

    buttonOf(siteOf(host, "a.test"), t("settings.resetSite", { host: "a.test" }))?.click();
    await expect.poll(() => fake.payloads("sites/reset")).toEqual([{ host: "a.test" }]);
    await expect.poll(() => fake.payloads("sites/list").length).toBe(3);
  });

  it("sends the changed key of the suggestions and forgets a corrected field", async () => {
    const fake = fakeClient({
      "sites/list": () => [
        entry("a.test", { corrections: [{ selector: "#user", kind: "username" }] }),
      ],
      "sites/set": () => null,
      "sites/forget-field": () => null,
    });
    const host = mount(() => <Sites client={fake.client} />);
    await expect.poll(() => legendsOf(host)).toEqual(["a.test"]);

    fieldOf<HTMLInputElement>(siteOf(host, "a.test"), t("settings.suggestionsOff")).click();
    await expect
      .poll(() => fake.payloads("sites/set"))
      .toEqual([{ host: "a.test", suggestionsOff: true }]);

    buttonOf(host, t("settings.forgetField"))?.click();
    await expect
      .poll(() => fake.payloads("sites/forget-field"))
      .toEqual([{ host: "a.test", selector: "#user" }]);
  });

  it("keeps the focus in the section when the row of a pressed button goes away", async () => {
    let sites = [entry("a.test")];
    const fake = fakeClient({
      "sites/list": () => sites,
      "sites/reset": () => {
        sites = [];
        return null;
      },
    });
    const host = mount(() => <Sites client={fake.client} />);
    await expect.poll(() => legendsOf(host)).toEqual(["a.test"]);
    const reset = buttonOf(host, t("settings.resetSite", { host: "a.test" }));
    reset?.focus();
    reset?.click();
    await expect.poll(() => document.activeElement?.tagName).toBe("H2");
  });

  it("names a corrected field in the language of the user", async () => {
    const corrections = [
      { selector: "#a", kind: "cardExpCombined" as const },
      { selector: "#b", kind: null },
    ];
    const fake = fakeClient({ "sites/list": () => [entry("a.test", { corrections })] });
    const host = mount(() => <Sites client={fake.client} />);
    await expect
      .poll(() => [...host.querySelectorAll("li span")].map((it) => it.textContent))
      .toEqual(["Expiry month / Expiry year", "Is never filled"]);
  });

  it("says when nothing was changed for a single site", async () => {
    const fake = fakeClient({ "sites/list": () => [] });
    const host = mount(() => <Sites client={fake.client} />);
    await expect.poll(() => host.textContent).toContain(t("settings.noSites"));
  });

  it("keeps the focus on a checkbox while the list reloads", async () => {
    const fake = fakeClient({
      "sites/list": () => [entry("a.test")],
      "sites/set": () => null,
    });
    const host = mount(() => <Sites client={fake.client} />);
    await expect.poll(() => legendsOf(host)).toEqual(["a.test"]);

    const box = fieldOf<HTMLInputElement>(siteOf(host, "a.test"), t("settings.neverSave"));
    box.focus();
    box.click();
    await expect.poll(() => fake.payloads("sites/list").length).toBe(2);
    expect(document.activeElement).toBe(box);
  });

  it("shows an error and the stored state after a failure", async () => {
    const fake = fakeClient({
      "sites/list": () => [entry("a.test", { neverSave: false })],
      "sites/set": fails("Internal"),
    });
    const host = mount(() => <Sites client={fake.client} />);
    await expect.poll(() => legendsOf(host)).toEqual(["a.test"]);

    const box = fieldOf<HTMLInputElement>(siteOf(host, "a.test"), t("settings.neverSave"));
    box.click();
    await expect
      .poll(() => host.querySelector("[role=alert]")?.textContent)
      .toBe(errorText("Internal"));
    expect(box.checked).toBe(false);
    // The failed request did not reload the list.
    expect(fake.payloads("sites/list").length).toBe(1);
  });

  it("clears the error with the next success", async () => {
    let isBroken = true;
    const fake = fakeClient({
      "sites/list": () => [entry("a.test")],
      "sites/set": () => {
        if (isBroken) throw new Error("broken");
        return null;
      },
    });
    const host = mount(() => <Sites client={fake.client} />);
    await expect.poll(() => legendsOf(host)).toEqual(["a.test"]);

    fieldOf<HTMLInputElement>(siteOf(host, "a.test"), t("settings.neverSave")).click();
    await expect.poll(() => host.querySelector("[role=alert]")).not.toBeNull();

    isBroken = false;
    fieldOf<HTMLInputElement>(siteOf(host, "a.test"), t("settings.neverSave")).click();
    await expect.poll(() => host.querySelector("[role=alert]")).toBeNull();
  });

  it("ignores the answer of an older load", async () => {
    const pending: ((list: readonly SiteEntry[]) => void)[] = [];
    const fake = fakeClient({
      "sites/list": () => new Promise<readonly SiteEntry[]>((resolve) => pending.push(resolve)),
      "sites/reset": () => null,
    });
    const host = mount(() => <Sites client={fake.client} />);
    pending[0]?.([entry("a.test"), entry("b.test")]);
    await expect.poll(() => legendsOf(host)).toEqual(["a.test", "b.test"]);

    buttonOf(siteOf(host, "a.test"), t("settings.resetSite", { host: "a.test" }))?.click();
    buttonOf(siteOf(host, "b.test"), t("settings.resetSite", { host: "b.test" }))?.click();
    await expect.poll(() => pending.length).toBe(3);

    // The first reload answers late, with an older list.
    pending[1]?.([entry("a.test")]);
    await Promise.resolve();
    await Promise.resolve();
    expect(legendsOf(host)).toEqual(["a.test", "b.test"]);

    pending[2]?.([entry("b.test"), entry("c.test")]);
    await expect.poll(() => legendsOf(host)).toEqual(["b.test", "c.test"]);
  });

  it("shows a host and a selector as text", async () => {
    const evilHost = "<img src=x onerror=alert(1)>";
    const evilSelector = "<script>alert(1)</script>";
    const fake = fakeClient({
      "sites/list": () => [
        entry(evilHost, { corrections: [{ selector: evilSelector, kind: null }] }),
      ],
    });
    const host = mount(() => <Sites client={fake.client} />);
    await expect.poll(() => legendsOf(host)).toEqual([evilHost]);
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector("script")).toBeNull();
    expect(host.querySelector("code")?.textContent).toBe(evilSelector);
    expect(host.textContent).toContain(t("settings.ignoredField"));
  });
});

describe("options: accessibility", () => {
  it("every section is accessible", async () => {
    await expectAccessible(mount(() => <Security settings={SETTINGS} onChange={() => {}} />));
    unmount();
    await expectAccessible(
      mount(() => (
        <Autofill
          settings={SETTINGS}
          mode="full"
          onAllowAccess={() => {}}
          onDropAccess={() => {}}
          onChange={() => {}}
        />
      )),
    );
    unmount();
    const fake = fakeClient({
      "sites/list": () => [
        entry("a.test", {
          neverSave: true,
          corrections: [{ selector: "#user", kind: "username" }],
        }),
      ],
    });
    const sitesHost = mount(() => <Sites client={fake.client} />);
    await expect.poll(() => legendsOf(sitesHost)).toEqual(["a.test"]);
    await expectAccessible(sitesHost);
  });
});
