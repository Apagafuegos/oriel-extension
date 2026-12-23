# Vendored packages

`pk-design` and `pk-core` publish their packages as files of a GitHub release and not in a registry, so the ones that are needed are kept here. `pnpm-lock.yaml` pins the SHA-512 of the file, and `pnpm install --frozen-lockfile` refuses a different one.

| File                            | Source                                     | SHA-256                                                            |
| ------------------------------- | ------------------------------------------ | ------------------------------------------------------------------ |
| `pk-autofill-lexicon-0.1.0.tgz` | Release `v0.1.0` of `pk-design`, unchanged | `06d8d3bc3c1e3d31622b97b2ce4088d8c08d24677e435c9f93ee1f26134db01f` |
| `pk-core-wasm-0.2.0.tgz`        | Release `v0.2.0` of `pk-core`, unchanged   | `7782c03ded5daa58431e217dea7ae4983c65b2ebaf50f952c50b1fc28328fb97` |
| `pk-design-tokens-0.1.0.tgz`    | Release `v0.1.0` of `pk-design`, unchanged | `1820e235d8519f5b4565de58b6bb9c8c26148f77d1c26f3dfcb32fea6f61ca08` |
| `pk-i18n-0.1.0.tgz`             | Release `v0.1.0` of `pk-design`, unchanged | `a04a46f94f9f2dd288a925a85af3ef34896fc7b1b78593db4835a2f58d570cd6` |
| `pk-icons-0.1.0.tgz`            | Release `v0.1.0` of `pk-design`, unchanged | `661a0908c54b906fa5682f70f7b2ca32df61a78850fdee78376c99c429269b98` |

Each SHA-256 is the one in `SHA256SUMS` of that release. Weights and words are only changed in `pk-design`.
