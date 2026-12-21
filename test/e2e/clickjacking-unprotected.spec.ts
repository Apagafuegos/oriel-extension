import { attacks, attempt } from "./support/attack.ts";
import { expect, test } from "./support/test.ts";

// Tests the attacks. Each one has to work against a menu that trusts the page. Some depend on when
// a click meets a flickering menu, so they may try again. The tests of the real menu never do: there,
// a single success is a failure.
const ATTEMPTS = 8;
test.use({ variant: "unprotected" });

test.describe("clickjacking of an unprotected menu", () => {
  for (const entry of attacks) {
    test(`${entry.fixture.id} succeeds`, async ({ page, background, url, pages }) => {
      test.setTimeout(90_000);
      let chosen = 0;
      for (let count = 0; count < ATTEMPTS && chosen === 0; count++) {
        ({ chosen } = await attempt({ page, background, url, pages }, entry));
      }
      expect(chosen).toBeGreaterThan(0);
    });
  }
});
