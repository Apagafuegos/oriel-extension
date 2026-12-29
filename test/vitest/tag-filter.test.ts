import { expect, it } from "vitest";
import { createTagFilter } from "../../src/vault/tag-filter.ts";
import { memoryArea, sealer } from "./support/background.ts";

it("keeps the tags of this browser sealed, and follows a new name", async () => {
  const area = memoryArea();
  const filter = createTagFilter({ ...sealer, area });
  expect(await filter.get()).toEqual([]);
  await filter.set(["Work", "Team"]);
  expect(await filter.get()).toEqual(["Work", "Team"]);
  expect(area.text()).not.toContain("Work");
  await filter.renamed("Other", "Else");
  await filter.renamed("Work", "Team");
  expect(await filter.get()).toEqual(["Team"]);
  await filter.set([]);
  expect(area.text()).toBe("[]");
});

it("suggests everything if the tags cannot be read", async () => {
  const area = memoryArea();
  await createTagFilter({ ...sealer, area }).set(["Work"]);
  const open = async () => {
    throw new Error("Another key");
  };
  expect(await createTagFilter({ ...sealer, open, area }).get()).toEqual([]);
});
