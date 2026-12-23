# pk-extension

Browser extension for Password Keeper (`pk`): Manifest V3 for Chromium 120+, Firefox 140+ and Safari 17+.

Requirements, design and tasks live in the `p4-browser-extension` change of `password-keeper-project`. Interfaces with the other repositories are in [docs/contracts.md](docs/contracts.md).

## Layout

| Path                | Content                                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `entrypoints/`      | Background, page scripts and extension pages. `menu/gate.ts` decides whether a choice in the menu was the user's                           |
| `src/protocol/`     | Messages to the background: schemas, permitted senders, sender identity, router                                                            |
| `src/engine/`       | Autofill in the page: classification, visibility, lifecycle, filling                                                                       |
| `src/overlay/`      | Inline menu in the page: host element, position, tamper guard, token                                                                       |
| `src/vault/`        | Background: which document may receive a value, menu sessions, and the order of a fill                                                     |
| `src/ui/`           | Views of the extension's own pages, and their texts. `App.tsx` connects them for the popup and the side panel                              |
| `build/`            | Manifest per browser, bundle boundary check, size gate                                                                                     |
| `test/vitest/`      | Unit tests                                                                                                                                 |
| `test/mock-server/` | `pk-server` as the extension sees it. `PK_SERVER_URL=… pnpm vitest run real-server` checks a real one                                      |
| `test/browser/`     | Tests with real layout and events, in Chromium and Firefox                                                                                 |
| `test/e2e/`         | The page and background code as an extension in Chromium, with a fake vault. `support/product.ts` builds the shipped one with a real vault |
| `test/fallback/`    | Prototype of the menu for Firefox and Safari, see [docs/clickjacking.md](docs/clickjacking.md)                                             |
| `test/corpus/`      | Tools for the fixtures: checks, server, scoring                                                                                            |
| `test/fixtures/`    | Pages with expected results, see its [README](test/fixtures/README.md)                                                                     |
| `test/holdout/`     | Fixtures that authors of the engine must not read                                                                                          |
| `vendor/`           | Pinned lexicon from `pk-design`, see its [README](vendor/README.md)                                                                        |

## Development

Requires Node 24 and pnpm 12.

```bash
pnpm install --frozen-lockfile
pnpm dev                 # Chromium; pnpm dev:firefox for Firefox
pnpm lint
pnpm typecheck
pnpm exec playwright install chromium firefox   # once, for the tests below
pnpm test                # unit and browser tests; --project unit for the first only
pnpm test:e2e            # --grep clickjacking, overlay, react and so on for a part; @alone measures time
pnpm test:safety         # clickjacking and wrong targets; --repeat 20 before a release
pnpm vectors             # classifier against the shared test vectors
pnpm corpus:check --allow-incomplete
pnpm corpus:score        # accuracy; --gate enforces the limits, --holdout prints totals only
pnpm build:all           # .output/{chrome,firefox,safari}-mv3
pnpm size                # gzipped budgets from size-limit.json, needs the builds
pnpm web-ext lint --self-hosted -s .output/firefox-mv3
```

## Boundaries

- Code that runs in web pages (`entrypoints/content`, `entrypoints/webauthn-*.ts`, `src/engine`, `src/overlay`, `src/webauthn/bridge.ts`) must not load a UI framework, Valibot, WASM or vault code. Lint checks direct imports, and the build checks everything that reaches the bundle.
- Only `src/vault/net.ts` may use the network. HTML-parsing sinks and `eval` are banned everywhere. Inline comments cannot switch these rules off.
- A new message to the background needs an entry in `MESSAGES` (`src/protocol/messages.ts`), a sample in `test/vitest/support/samples.ts`, and no field that says who sent it. The browser reports the sender.
- Every choice in the inline menu passes `entrypoints/menu/gate.ts`. A change to it, to `src/overlay` or to `src/vault/menu.ts` needs `pnpm test:e2e --grep clickjacking` with no activation, and a new way to trick the user needs a new fixture in `test/fixtures/security`.
- Only `src/vault/` decides where a value may go. The page side names fields and never receives a value before that decision.

## License

[MIT](LICENSE). Parts by others keep their own licenses.
