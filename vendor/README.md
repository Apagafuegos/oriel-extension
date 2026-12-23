# Vendored packages

`pk-design` and `pk-core` publish their packages as files of a GitHub release and not in a registry, so the ones that are needed are kept here. `pnpm-lock.yaml` pins the SHA-512 of the file, and `pnpm install --frozen-lockfile` refuses a different one.

| File                            | Source                                     | SHA-256                                                            |
| ------------------------------- | ------------------------------------------ | ------------------------------------------------------------------ |
| `pk-autofill-lexicon-0.2.0.tgz` | Release `v0.2.0` of `pk-design`, unchanged | `914b901f3306ef8eee4bc4cd1ad2673691783fdb456b37a3763e35b3a97e6ff6` |
| `pk-core-wasm-0.3.0.tgz`        | Release `v0.3.0` of `pk-core`, unchanged   | `5ea3620f0ed4d62823d98fdcf5a50be23af4c4951f91f26c1a0fcdfd7e13c708` |
| `pk-design-tokens-0.1.0.tgz`    | Release `v0.1.0` of `pk-design`, unchanged | `1820e235d8519f5b4565de58b6bb9c8c26148f77d1c26f3dfcb32fea6f61ca08` |
| `pk-i18n-0.1.0.tgz`             | Release `v0.1.0` of `pk-design`, unchanged | `a04a46f94f9f2dd288a925a85af3ef34896fc7b1b78593db4835a2f58d570cd6` |
| `pk-icons-0.1.0.tgz`            | Release `v0.1.0` of `pk-design`, unchanged | `661a0908c54b906fa5682f70f7b2ca32df61a78850fdee78376c99c429269b98` |

Each SHA-256 is the one in `SHA256SUMS` of that release. Weights and words are only changed in `pk-design`.
