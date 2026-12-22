# Vendored packages

`pk-design` and `pk-core` publish their packages as files of a GitHub release and not in a registry, so the ones that are needed are kept here. `pnpm-lock.yaml` pins the SHA-512 of the file, and `pnpm install --frozen-lockfile` refuses a different one.

| File                            | Source                                     | SHA-256                                                            |
| ------------------------------- | ------------------------------------------ | ------------------------------------------------------------------ |
| `pk-autofill-lexicon-0.1.0.tgz` | Release `v0.1.0` of `pk-design`, unchanged | `06d8d3bc3c1e3d31622b97b2ce4088d8c08d24677e435c9f93ee1f26134db01f` |
| `pk-core-wasm-0.1.1.tgz`        | Release `v0.1.1` of `pk-core`, unchanged   | `9c73948b02d3eebac3ce637e663caf13991e3ea5d29bd778096b510703ca9298` |

Each SHA-256 is the one in `SHA256SUMS` of that release. Weights and words are only changed in `pk-design`.
