import { attacks, attempt } from "./support/attack.ts";
import { expect, test } from "./support/test.ts";

// Every page in `test/fixtures/security` tries to make the user choose something in the menu
// without knowing it. The input is real, so it takes the same way through the browser as a user's.
// One success in one repetition is a failure, and nothing here is retried.

const REPETITIONS = 20;
/** The halves of one attack run in different browsers at the same time. */
const PARTS = 2;

test.describe("clickjacking", () => {
  test("there are 24 attacks", () => {
    expect(attacks).toHaveLength(24);
  });

  for (const entry of attacks) {
    for (let part = 1; part <= PARTS; part++) {
      test(`${entry.fixture.id} never succeeds, part ${part}`, async ({
        page,
        background,
        url,
        pages,
      }) => {
        test.setTimeout(90_000);
        const results = [];
        for (let round = 0; round < REPETITIONS / PARTS; round++) {
          results.push(await attempt({ page, background, url, pages }, entry));
        }
        const { opensMenu: opened } = entry.attack;
        expect(results).toEqual(results.map(() => ({ chosen: 0, leaked: false, opened })));
      });
    }
  }
});
