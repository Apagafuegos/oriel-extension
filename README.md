# pk-extension

Browser extension for Password Keeper (`pk`): Manifest V3 for Chromium 120+, Firefox 140+ and Safari 17+.

Requirements, design and tasks live in the `p4-browser-extension` change of `password-keeper-project`. Interfaces with the other repositories are in [docs/contracts.md](docs/contracts.md).

## Layout

| Path            | Content                                                                         |
| --------------- | ------------------------------------------------------------------------------- |
| `entrypoints/`  | Background, page scripts and extension pages                                    |
| `src/protocol/` | Messages to the background: schemas, permitted senders, sender identity, router |
| `build/`        | Manifest per browser, bundle boundary check, size gate                          |
| `test/vitest/`  | Unit tests                                                                      |

## Development

Requires Node 24 and pnpm 12.

```bash
pnpm install --frozen-lockfile
pnpm dev                 # Chromium; pnpm dev:firefox for Firefox
pnpm lint
pnpm typecheck
pnpm test
pnpm build:all           # .output/{chrome,firefox,safari}-mv3
pnpm size                # gzipped budgets from size-limit.json, needs the builds
pnpm web-ext lint -s .output/firefox-mv3
```

## Boundaries

- Code that runs in web pages (`entrypoints/content`, `entrypoints/webauthn-main.ts`, `src/engine`, `src/overlay`) must not load a UI framework, Valibot, WASM or vault code. Lint checks direct imports, and the build checks everything that reaches the bundle.
- Only `src/vault/net.ts` may use the network. HTML-parsing sinks and `eval` are banned everywhere. Inline comments cannot switch these rules off.
- A new message to the background needs an entry in `MESSAGES` (`src/protocol/messages.ts`), a sample in `test/vitest/support/samples.ts`, and no field that says who sent it. The browser reports the sender.
