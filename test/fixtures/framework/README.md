# Framework fixtures

One small application per framework, each with the same six pages. `test/e2e/framework.spec.ts` opens every page in Chromium, lets the extension fill it, submits it, and compares what the **application** sent.

| File                       | Content                                                         |
| -------------------------- | --------------------------------------------------------------- |
| `<framework>/routes.ts(x)` | Mounts the page that `currentRoute()` names into `#app`         |
| `<framework>/App.*` etc.   | The components                                                  |
| `<framework>/expect.ts`    | `defineRoutes([...])` with one entry for each of the six routes |
| `app.ts`                   | `currentRoute()` and `submit(state)`, used by all of them       |

## Pages

| Route          | Page                                                                                                                                                          | Vault item |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `controlled`   | Sign-in form. Every input shows application state, and every `input` event updates it                                                                         | login      |
| `uncontrolled` | Sign-in form. The application learns the values late: on `change` or `blur`, or by reading its own references when the form is sent                           | login      |
| `formatted`    | Card form: cardholder, number, expiry `MM/YY`, security code. The application rewrites the number into groups of four while it changes, and sends digits only | card       |
| `delayed`      | Sign-in form that appears 300 ms after loading, and replaces its input elements with new ones once, 200 ms later                                              | login      |
| `dialog`       | Only a button "Open sign-in". It opens a `<dialog>` with `showModal()`, which holds the sign-in form                                                          | login      |
| `shadow`       | Sign-in form in a shadow root                                                                                                                                 | login      |

## Rules

- `submit(state)` gets the state that the framework holds, never values read with `document.querySelector`. Keys are `username` and `password`, or `cardholder`, `number`, `expiry` and `code`.
- A page sends its form with the `submit` event, after a click on its one submit button or Enter in a field. It prevents the default.
- Every input has a visible label in the language of the route, and an `id`. No `autocomplete` on `controlled` and `shadow`. No element has `autofocus`, and no script moves the focus.
- The first focusable element of a page is the first field, or the button that opens the dialog.
- Every framework uses at least three languages out of en, es, fr, pt, it, de, nl, pl, ru, tr, ja, zh and ko, one per route.
- No brand names, no network, no HTML-parsing sinks such as `innerHTML`.

`fields` in `expect.ts` names every input: `"#user": "username"`, or `"#host >>> #user": "username"` in a shadow root. Kinds and intents are the ones in [the corpus README](../README.md).
