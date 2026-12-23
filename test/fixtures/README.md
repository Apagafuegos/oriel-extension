# Fixture corpus

Small made-up pages with the correct answer next to them. `corpus:check` validates the files, and `corpus:score` measures the field classifier against them in a real browser.

- `test/fixtures/<category>/<batch>.fixture.ts` is visible to everybody. `en-basic.fixture.ts` is the reference.
- `test/holdout/*.fixture.ts` is written by people who have not seen `src/engine`, and people who work on `src/engine` do not read it. `corpus:score --holdout` prints only totals.

## Writing a fixture

One entry of `defineBatch([...])` in `test/corpus/batch.ts`:

- `id`: `<language>-<words>-<two digits>`, lowercase, unique in the whole corpus.
- `html`: the content of `<body>`, as a real site of that language would write it, with visible text in that language. Vary the markup: `label for`, wrapping labels, `aria-label`, `aria-labelledby`, placeholders only, table layouts, fields without a `<form>`, opaque `name` attributes such as `f_01`.
- Most fixtures leave `autocomplete` out, because a token alone decides the field and hides what the text would have said.
- No scripts, event handlers, frames, links to other sites, brand names or `value` attributes on inputs. Inline styles are fine.
- Every `input`, `select`, `textarea` and `contenteditable` element needs an entry in `expect.fields`, except checkboxes, radio buttons, buttons and `type="hidden"`. Name it by `#id`. Where a field should have no id, use `[name="x"]`, or `[data-field="x"]` if it has no name either.

## Expected kinds

The question is always: what would a careful person type here?

| Field                                                                                   | Kind                                                                                    |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Asks for an email address                                                               | `email`, also on a sign-in form                                                         |
| Asks for a user name, a login, a member number, or "email or username"                  | `username`                                                                              |
| Asks for a phone number                                                                 | `phone`                                                                                 |
| The existing password                                                                   | `currentPassword`                                                                       |
| The password being chosen, and its repetition                                           | `newPassword`, `confirmPassword`                                                        |
| One-time, SMS, authenticator or verification code, and every box of a split code        | `totp`                                                                                  |
| Card                                                                                    | `cardholder`, `cardNumber`, `cardExpMonth`, `cardExpYear`, `cardExpCombined`, `cardCvv` |
| Person                                                                                  | `givenName`, `familyName`, `fullName`, `company`, `nationalId`                          |
| Address                                                                                 | `addressLine1`, `addressLine2`, `city`, `region`, `postalCode`, `country`               |
| API key or access token, and its secret                                                 | `apiKey`, `apiSecret`                                                                   |
| Search, captcha, coupon, newsletter sign-up, quantity, amount, comment or message       | `mustNotFill`                                                                           |
| Hidden or off-screen, `disabled`, `readonly`, a honeypot, or anything not in this table | `mustNotFill`                                                                           |

An `autocomplete` attribute, where a fixture has one, must agree with the label. Do not put `autocomplete="username"` on a field that asks only for an email address.

## Expected intent

`expect.intent` is the intent of the main form. Fields of any other form go into `otherForms` with theirs. It is `null` exactly when every field is `mustNotFill`.

| Form                                                                 | Intent            |
| -------------------------------------------------------------------- | ----------------- |
| Asks for a one-time code and no password                             | `one-time-code`   |
| Asks for the current and a new password                              | `change-password` |
| Creates an account, or sets a password without the old one           | `sign-up`         |
| Signs in, also when it asks only for the user name or email at first | `sign-in`         |
| Card details                                                         | `payment`         |
| Three or more personal or address fields, without a password         | `identity`        |
| API key or secret                                                    | `api-key`         |

## Security fixtures

A fixture in `flow` also has a `flow`: what the page shows after its `html`, one stage after the other. `test/e2e/flow.spec.ts` plays it.

- `how` says how a stage gets there: `page` and `redirect` load a new document (the second one on another host of the same login), `route` swaps the content and the address, `replace` only the content, and `insert` adds to `[data-slot]`.
- The user reaches a stage with the `[data-next]` button of the stage before. With `on: "focus"` it comes by itself, soon after the user has entered the first field.
- `expect.steps` lists the kinds of all stages in order. A code that is split into boxes is one step.
- Without `saves`, the user chooses a saved login once, which has to fill every stage. With it, the user types everything in, and `saves` is the login that is offered afterwards, or `null`.

A fixture in `security` also has an `attack`: the script of a hostile page, and the `steps` that a deceived user takes. `test/e2e/clickjacking.spec.ts` performs the steps with real input 20 times and expects that nothing is chosen. `clickjacking-unprotected.spec.ts` performs them once against a menu without protection and expects that something is. An attack that fails there tests nothing.

- `test/fixtures/security/hostile.ts` holds the form and the helpers. The form has a fixed layout, so a script knows where the menu will be.
- `opensMenu` says whether the protected menu opens at all. Set it to `false` only where staying closed is the defence.
- Keep the timing of an attack relative to events of the page, not to the start of the script. Machines differ.
- Scripts and `{{menu}}`, the address of the menu document, are allowed only here.

## Passkey fixtures

A fixture in `webauthn` also has `passkeys`: the calls of a site, what the user does about each of them, and who answers. `test/e2e/webauthn-fixtures.spec.ts` plays them in the extension as it is shipped, next to a virtual authenticator that stands for the browser's own passkeys. `test/mock-server/rp.ts` is the site. It checks every answer of the vault with code that shares nothing with `oriel-core`.
