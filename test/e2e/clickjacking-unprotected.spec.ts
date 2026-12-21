import { attacks, attempt } from "./support/attack.ts";
import { expect, test } from "./support/test.ts";

// Tests the attacks. Each one has to work against a menu that trusts the page.
test.use({ variant: "unprotected" });

test.describe("clickjacking of an unprotected menu", () => {
  for (const entry of attacks) {
    test(`${entry.fixture.id} succeeds`, async ({ page, background, url, pages }) => {
      const { chosen } = await attempt({ page, background, url, pages }, entry);
      expect(chosen).toBeGreaterThan(0);
    });
  }
});
