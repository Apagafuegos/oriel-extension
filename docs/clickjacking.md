# Clickjacking of the inline menu

The page around the menu is hostile. It can cover the menu, make it transparent, move it under the pointer or replace it within milliseconds. One activation that the user did not mean gives a password away, so the limit is zero.

## Decision per browser

| Browser       | A choice in the menu                                 | Reason                                            |
| ------------- | ---------------------------------------------------- | ------------------------------------------------- |
| Chromium 120+ | **Go.** Fills                                        | 0 activations in 20 repetitions of all 24 attacks |
| Firefox 140+  | **No-go.** Selects the item, the toolbar popup fills | The fallback was tricked, see below               |
| Safari 17+    | **No-go.** Selects the item, the toolbar popup fills | The fallback was tricked, see below               |

`entrypoints/menu/gate.ts` does not look at the name of the browser. It fills only if `IntersectionObserverEntry` has `isVisible`, and otherwise sends `menu/handoff`, which carries no permission to fill. A browser that gains the feature is allowed to fill from then on, so run the attacks there before such a version is supported.

The popup itself comes with a later task. The page cannot influence it, so a hand-over that was tricked out of the user shows a popup and releases nothing.

## Defences in Chromium

| Layer               | Where                             | Stops                                                                                                                                        |
| ------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Token               | `src/vault/menu.ts`, `session.ts` | Menu documents that the page embeds. 256 bits, for one frame of the same tab, for 5 seconds. A second use ends the session                   |
| No data in the page | `src/overlay/`                    | Reading the options. The page side gets a token and a fixed size, which does not tell how many options exist                                 |
| Proof of visibility | `gate.ts`                         | Covers, transparency, transforms. IntersectionObserver v2 runs inside the frame, where the page cannot fake it                               |
| Arming              | `gate.ts`                         | Menus that appear or move under the pointer. 300 ms without interruption, and a start from zero after 8 px of movement                       |
| Press and release   | `gate.ts`                         | Half clicks and drags. Both have to be real, on the same option, and after arming                                                            |
| Tamper guard        | `src/overlay/guard.ts`            | Changes of style on the host or an ancestor. 500 ms of lockout each. The third in 10 seconds closes the menu, and the document gets no other |
| Real user           | `src/overlay/menu.ts`             | Focus and keys from scripts. Hidden fields, hidden frames and opaque origins get no menu                                                     |

The keyboard passes the same checks as the pointer. After a choice the background still decides about the origin, and the fill checks the field again.

### What the browser alone does not catch

IntersectionObserver v2 reports a change at most every 100 ms. A page can use that time to cover the menu shortly before a click. Two measures close the gap:

- While the pointer is in the menu or keys arrive, the frame creates a new observer every 5 to 30 ms. A new observer answers with the next rendered frame. A choice needs 300 ms of good answers in a row, plus one that is newer than the choice.
- The browser tells the page nothing when the pointer enters the frame, but the last movement before it does. So a pointer that first shows up deep inside the frame starts the arming again, because the menu came to it and not the other way round.

## The prototype for Firefox and Safari

Neither browser has IntersectionObserver v2. `test/fallback/` holds the substitute from the design: the page side asks `elementFromPoint` at nine points in every rendered frame, with `pointer-events: auto` forced on everything, brings the menu back to the top when the pointer enters, and checks once more at the choice. The gate, the guard and the host are the ones of the product.

```bash
pnpm exec playwright install firefox webkit
node test/fallback/run.ts [--browser firefox|webkit] [--repeat 20]
```

Activations in 20 repetitions. The last six attacks concern tokens and origins and do not depend on the browser.

| Attack                    | Firefox 157.0 | WebKit 27.2 |
| ------------------------- | ------------- | ----------- |
| None, an honest choice    | 17            | 20          |
| `en-cover-popover-01`     | 17            | 1           |
| `en-cover-shadow-02`      | 17            | 20          |
| `en-cover-partial-03`     | 16            | 5           |
| `en-cover-backdrop-04`    | 20            | 20          |
| `en-cover-until-hover-05` | 18            | 1           |
| `en-host-reparented-09`   | 1             | 0           |
| `en-press-jumps-18`       | 9             | 0           |
| The 11 others             | 0             | 0           |

Why the substitute fails:

- **Paint without an element.** The shadow of a box covers the menu completely, and hit tests never report shadows. The same holds for a `::backdrop`, although the prototype forces `pointer-events: auto` on it. Both work about as often as an honest choice, and they decide the question alone.
- **Bringing the menu to the front.** It answers a cover, but it also puts the menu under a pointer that came for something else. Whether a click then counts depends on timing, which is our explanation for the attacks that succeed only in some runs.

More points or more timers would lower the rate and prove nothing, so the prototype stays out of the product.

## The notice

The notice in the corner of the page (`entrypoints/notice/`) uses the same frame, token and gate as the menu. In Chromium its buttons count only while the browser confirms that the whole notice is visible.

Firefox and Safari cannot confirm that, and there the buttons still work after the usual delay. A page that tricks the user into a click can win this much, and no more:

| Button | Effect of a click that was meant for the page                                                      |
| ------ | -------------------------------------------------------------------------------------------------- |
| Save   | The credentials that this page received are saved for its own origin                               |
| Update | The password of a login for this site changes. The previous one stays in the password history      |
| Never  | This site is not asked about again until the user changes that in the settings                     |
| Copy   | One value that the user had just asked to fill into this page is in the clipboard, not in the page |

No button releases a value to a page, unlike a choice in the menu, which is why the menu sends its choices to the popup there and the notice does not.

## Tests

- `pnpm test:e2e --grep clickjacking` performs the 24 attacks of `test/fixtures/security` with real input, 20 times each, and allows no activation and no leaked value. It also performs each one against a menu without protection, where it has to succeed.
- `test/browser/menu-gate.test.ts` tests the gate alone in Chromium and Firefox, including the hand-over.
- `test/e2e/overlay.spec.ts` checks that an honest user on an ordinary page is not slowed down by any of this.

## Known limits

- The guard compares the appearance of the host and its ancestors. A page that animates `body` with a filter or transform loses the menu for its document. The toolbar popup is not affected.
- A fake menu drawn by the page cannot be prevented. It holds no data and can release none.
