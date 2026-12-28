import { expect, PASSWORD, test } from "./support/product.ts";

// Many items at once, folders and tags in the shipped extension, without a server.

test("sorts several items, and renames, merges and deletes their labels", async ({ product }) => {
  const { page, baseUrl, send, saveLogin } = product;
  await send("session/unlock", { password: PASSWORD });
  await saveLogin("Airbnb", "https://airbnb.example", {}, { tags: ["travel"] });
  await saveLogin("Bank", "https://bank.example", {}, { tags: ["money"] });
  await saveLogin("Cinema", "https://cinema.example");

  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const open = async () => {
    await page.goto(`${baseUrl}popup.html`);
    await button("Search the vault").click();
  };
  const labels = async () =>
    (await send("items/labels", { query: "" })).map((it) => [it.name, ...it.tags]);
  await open();
  await button("Select items").click();
  await page.getByRole("option", { name: "Airbnb" }).click();
  await page.getByRole("option", { name: "Cinema" }).click();
  await button("Change").click();
  await page.getByLabel("New folder").fill("Leisure");
  await page.getByLabel("New tag").fill("fun");
  await button("Save").click();
  await expect(page.getByText("Items changed: 2")).toBeVisible();
  expect(await labels()).toEqual([
    ["Airbnb", "travel", "fun"],
    ["Bank", "money"],
    ["Cinema", "fun"],
  ]);

  // It is stored here, also without a server.
  await open();
  await button("Folders and tags").click();
  await button("Rename: money").click();
  await page.getByLabel("Name", { exact: true }).fill("Travel");
  await button("Merge").click();
  await expect(button("Rename: money")).toBeHidden();
  await button("Delete: fun").click();
  await button("Delete").click();
  await expect(button("Rename: fun")).toBeHidden();
  expect(await labels()).toEqual([["Airbnb", "travel"], ["Bank", "travel"], ["Cinema"]]);
  const { folders } = await send("labels/list", {});
  expect(folders.map((it) => [it.name, it.count])).toEqual([["Leisure", 2]]);

  await button("Back").click();
  await button("Select items").click();
  await button("Select all").click();
  await button("Change").click();
  await button("Move to trash").click();
  await expect(page.getByText("Airbnb, Bank, Cinema")).toBeVisible();
  await button("Move to trash").click();
  await expect(page.getByText("Items moved to the trash: 3")).toBeVisible();
  expect(await labels()).toEqual([]);
});
