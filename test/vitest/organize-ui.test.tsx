import { createSignal } from "solid-js";
import { afterEach, beforeAll, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import type { ItemLabels } from "@/src/protocol/messages.ts";
import { Arrange } from "@/src/ui/Arrange.tsx";
import { loadTexts } from "@/src/ui/i18n.ts";
import { Organize } from "@/src/ui/Organize.tsx";
import { type Picks, Search } from "@/src/ui/Search.tsx";
import { expectAccessible, fakeClient, mount, unmount } from "./support/ui.ts";
import "@/src/ui/app.css";

beforeAll(() => loadTexts("en"));
afterEach(unmount);

const LABELS: readonly ItemLabels[] = [
  { itemId: "a", name: "Airbnb", folderId: "f1", tags: ["travel", "home"], favorite: false },
  { itemId: "b", name: "Bank", folderId: null, tags: ["travel"], favorite: false },
];
const LISTED = {
  folders: [{ id: "f1", name: "Family", count: 1 }],
  tags: [
    { id: "home", name: "home", count: 1 },
    { id: "money", name: "money", count: 1 },
    { id: "travel", name: "travel", count: 2 },
  ],
};
const button = (name: string | RegExp) => page.getByRole("button", { name });

it("picks items in the search, and all that it finds", async () => {
  const { client, payloads } = fakeClient({
    "labels/list": () => LISTED,
    "items/search": () => ({
      total: 2,
      items: LABELS.map(({ itemId, name }) => ({ itemId, name, itemType: "login", subtitle: "" })),
    }),
    "items/labels": () => LABELS,
  });
  const [picks, setPicks] = createSignal<Picks | null>(null);
  const opened: string[] = [];
  const host = mount(() => (
    <Search
      client={client}
      onChoose={(id) => opened.push(id)}
      picks={picks()}
      onPicks={setPicks}
      onChange={() => opened.push("change")}
    />
  ));
  await button("Select items").click();
  await expect.element(button("Change")).toBeDisabled();
  await expect.element(page.getByText("Family · travel, home")).toBeVisible();
  await page.getByRole("combobox", { name: "Folders and tags" }).selectOptions("No folder");
  await expect
    .poll(() => payloads("items/search").at(-1))
    .toMatchObject({ within: { kind: "folder", id: "none" } });
  await page.getByRole("option", { name: /Bank/ }).click();
  await expect.element(page.getByText("Selected: 1")).toBeVisible();
  await expectAccessible(host);
  await button("Select all").click();
  await expect.element(page.getByText("Selected: 2")).toBeVisible();
  await userEvent.click(page.getByRole("option", { name: /Airbnb/ }));
  expect([...(picks()?.keys() ?? [])]).toEqual(["b"]);
  await button("Change").click();
  expect(opened).toEqual(["change"]);
  await button("Cancel").click();
  expect(picks()).toBeNull();
  await expect.poll(() => payloads("items/search").at(-1)).not.toHaveProperty("within");
});

it("shows what is about to change, and saves only that", async () => {
  const done: string[] = [];
  const { client, payloads } = fakeClient({
    "items/labels": () => LABELS,
    "labels/list": () => LISTED,
    "items/arrange": () => 2,
    "items/delete-many": () => 2,
  });
  const picks = new Map(LABELS.map(({ itemId, name }) => [itemId, name]));
  const host = mount(() => (
    <Arrange client={client} picks={picks} onBack={() => {}} onDone={(it) => done.push(it)} />
  ));
  await expect.element(button("Save")).toBeDisabled();
  const isPressed = (name: string) =>
    button(new RegExp(`^${name}`))
      .element()
      .getAttribute("aria-pressed");
  expect(["travel", "home", "money"].map(isPressed)).toEqual(["true", "mixed", "false"]);
  await expect.element(button("home 1/2")).toBeVisible();
  await button("travel").click();
  await button("money").click();
  await button(/^Family/).click();
  await page.getByLabelText("New tag").fill("Home");
  await userEvent.keyboard("{Enter}");
  expect(["travel", "home", "money"].map(isPressed)).toEqual(["false", "true", "true"]);
  await expectAccessible(host);
  await button("Save").click();
  await expect.poll(() => done).toEqual(["Items changed: 2"]);
  expect(payloads("items/arrange")).toEqual([
    {
      ...{ itemIds: ["a", "b"], addTags: ["money", "home"], removeTags: ["travel"] },
      folderId: "f1",
    },
  ]);

  await button("Move to trash").click();
  await expect.element(page.getByText("Airbnb, Bank")).toBeVisible();
  expect(payloads("items/delete-many")).toEqual([]);
  await button("Move to trash").click();
  await expect.poll(() => done.length).toBe(2);
});

it("renames, merges and deletes a tag", async () => {
  const { client, payloads } = fakeClient({
    "labels/list": () => LISTED,
    "labels/rename": () => null,
    "labels/delete": () => null,
    "labels/add-folder": () => null,
  });
  const host = mount(() => <Organize client={client} onBack={() => {}} />);
  await button("Rename: money").click();
  await expect.element(page.getByLabelText("Name", { exact: true })).toHaveFocus();
  await userEvent.keyboard("Travel");
  await expect.element(page.getByText("Merge “money” into “travel”?")).toBeVisible();
  await expectAccessible(host);
  await button("Merge").click();
  await expect
    .poll(() => payloads("labels/rename"))
    .toEqual([{ kind: "tag", id: "money", name: "Travel" }]);
  await button("Delete: Family").click();
  await button("Delete").last().click();
  await page.getByLabelText("New folder").fill("Work");
  await button("Add folder").click();
  await expect.poll(() => payloads("labels/add-folder")).toEqual([{ name: "Work" }]);
});
