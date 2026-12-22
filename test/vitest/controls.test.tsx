import { createSignal } from "solid-js";
import { afterEach, beforeAll, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import {
  Checkbox,
  Confirm,
  SecretInput,
  Select,
  TextField,
  ViewHeader,
} from "@/src/ui/controls.tsx";
import { loadTexts } from "@/src/ui/i18n.ts";
import { expectAccessible, mount, unmount } from "./support/ui.ts";

beforeAll(() => loadTexts("en"));
afterEach(unmount);

it("belong to their labels, keep the focus while typing, and report changes", async () => {
  const log: unknown[] = [];
  const [name, setName] = createSignal("");
  const [isShown, setShown] = createSignal(false);
  const host = mount(() => (
    <div class="form">
      <ViewHeader title="Title" onBack={() => log.push("back")} />
      <TextField
        label="Name"
        value={name()}
        onInput={setName}
        error={name() === "ab" ? "Too short" : null}
      />
      <TextField label="Notes" value="" onInput={(it) => log.push(it)} multiline hint="Optional" />
      <SecretInput
        label="Password"
        value="secret"
        onInput={() => {}}
        isShown={isShown()}
        onToggle={() => setShown(!isShown())}
      />
      <Select
        label="Kind"
        value="b"
        options={[
          ["a", "First"],
          ["b", "Second"],
        ]}
        onChange={(it) => log.push(it)}
      />
      <Checkbox label="Digits" checked onChange={(it) => log.push(it)} />
      <Confirm
        question="Sure?"
        action="Delete"
        onConfirm={() => log.push("yes")}
        onCancel={() => log.push("no")}
      />
    </div>
  ));
  const field = <T extends HTMLElement>(label: string) => {
    const found = [...host.querySelectorAll("label")].find((it) => it.textContent === label);
    return found?.control as T | undefined;
  };
  await expect.poll(() => document.activeElement?.textContent).toBe("Cancel");
  field("Name")?.focus();
  await userEvent.keyboard("ab");
  expect(name()).toBe("ab");
  expect(field("Name")?.getAttribute("aria-invalid")).toBe("true");
  expect(host.textContent).toContain("Too short");
  await expectAccessible(host);

  expect(field<HTMLInputElement>("Password")?.type).toBe("password");
  host.querySelector<HTMLElement>("[aria-label='Show: Password']")?.click();
  expect(field<HTMLInputElement>("Password")?.type).toBe("text");
  const select = field<HTMLSelectElement>("Kind");
  expect(select?.value).toBe("b");
  await userEvent.selectOptions(select as HTMLSelectElement, "a");
  host.querySelector<HTMLElement>("[type=checkbox]")?.click();
  for (const text of ["Delete", "Cancel"]) {
    [...host.querySelectorAll("button")].find((it) => it.textContent === text)?.click();
  }
  host.querySelector<HTMLElement>("[aria-label=Back]")?.click();
  expect(log).toEqual(["a", false, "yes", "no", "back"]);
});
