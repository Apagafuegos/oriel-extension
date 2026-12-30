import { expect, PASSWORD, test } from "./support/product.ts";

// A browser that only suggests items with one tag, in the shipped extension.

const FORM = `<!doctype html><title>Sign in</title><form style="padding:40px">
  <input name="user" autocomplete="username"><br><br>
  <input name="pass" type="password" autocomplete="current-password"></form>`;

test("suggests only logins with the tag of this browser, and shows the others on request", async ({
  product,
  page,
  pages,
  url,
}) => {
  const { send, saveLogin, allowSites, baseUrl } = product;
  const shot = async (from: typeof page, name: string) => {
    const directory = process.env["PICTURES"];
    if (directory !== undefined) await from.screenshot({ path: `${directory}/${name}.png` });
  };
  await send("session/unlock", { password: PASSWORD });
  await saveLogin("Office", "https://shop.pk.test", { username: "office" }, { tags: ["Work"] });
  await saveLogin("Private", "https://shop.pk.test", { username: "private" });
  await saveLogin("Family", "https://bank.example", { username: "family" }, { tags: ["Home"] });
  await allowSites();

  const options = await page.context().newPage();
  await options.goto(`${baseUrl}options.html`);
  await options.getByRole("button", { name: "Work", exact: true }).click();
  await expect(options.getByText("New items get the tag “Work”.")).toBeVisible();
  await options.getByRole("button", { name: "Work", exact: true }).scrollIntoViewIfNeeded();
  await shot(options, "options");
  await options.setViewportSize({ width: 390, height: 720 });
  await options.getByRole("button", { name: "Work", exact: true }).scrollIntoViewIfNeeded();
  await shot(options, "options-narrow");
  await options.reload();
  await expect(options.getByRole("button", { name: "Work", exact: true })).toHaveAttribute(
    ...(["aria-pressed", "true"] as const),
  );
  const stored = await options.evaluate(async () => {
    const { chrome } = globalThis as unknown as {
      chrome: { storage: { local: { get(key: string): Promise<object> } } };
    };
    return JSON.stringify(await chrome.storage.local.get("tagFilter"));
  });
  expect(stored).toContain("tagFilter");
  expect(stored).not.toContain("Work");

  // The menu, with the keyboard.
  pages.set("shop.pk.test/login", FORM);
  await page.goto(url("shop.pk.test", "/login"));
  await page.bringToFront();
  await page.locator("[name=user]").click();
  const menu = () => page.frames().find((it) => it.url().includes("menu.html"));
  const rows = async () => (await menu()?.getByRole("option").allInnerTexts())?.length;
  await expect.poll(rows).toBe(2);
  expect(await menu()?.getByText("Private", { exact: true }).count()).toBe(0);
  await page.waitForTimeout(600);
  await shot(page, "menu");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => await menu()?.getByText("Private", { exact: true }).count())
    .toBe(1);
  await expect(page.locator("[name=user]")).toHaveValue("");
  await page.waitForTimeout(600);
  await shot(page, "menu-all");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(page.locator("[name=user]")).toHaveValue("private");

  // The popup.
  const tabId = await product.page.evaluate(async () => {
    const { chrome } = globalThis as unknown as {
      chrome: { tabs: { query(filter: object): Promise<{ id: number; url?: string }[]> } };
    };
    return (await chrome.tabs.query({})).find((it) => it.url?.includes("shop.pk.test"))?.id ?? -1;
  });
  const popup = await page.context().newPage();
  await popup.setViewportSize({ width: 412, height: 560 });
  await popup.goto(`${baseUrl}popup.html?tab=${tabId}`);
  await expect(popup.getByRole("option")).toHaveCount(1);
  await shot(popup, "popup");
  await popup.getByRole("button", { name: "Search the vault" }).click();
  await expect(popup.getByRole("option")).toHaveCount(1);
  await shot(popup, "search");
  await popup.getByRole("combobox").fill("family");
  await expect(popup.getByText("No matches tagged Work")).toBeVisible();
  await shot(popup, "search-none");
  await popup.getByRole("button", { name: "Show all (1 more)" }).click();
  await expect(popup.getByRole("option", { name: "Family" })).toBeVisible();

  // What is new here belongs here, and another name of the tag changes nothing.
  await saveLogin("New", "https://new.example");
  await send("labels/rename", { kind: "tag", id: "Work", name: "Job" });
  expect((await send("items/search", { query: "", offset: 0, limit: 9 })).items).toHaveLength(2);
  const labels = await send("items/labels", { query: "new" });
  expect(labels[0]?.tags).toEqual(["Job"]);
  await send("labels/delete", { kind: "tag", id: "Job" });
  await popup.reload();
  await expect(popup.getByText("Tags no longer in your vault: Job.")).toBeVisible();
  await expect(popup.getByRole("option")).toHaveCount(2);
  await shot(popup, "popup-missing");
});
