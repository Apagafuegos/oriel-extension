# Vendored packages

`oriel-design` and `oriel-core` publish their packages as files of a GitHub release and not in a registry, so the ones that are needed are kept here. `pnpm-lock.yaml` pins the SHA-512 of the file, and `pnpm install --frozen-lockfile` refuses a different one.

| File                               | Source                                        | SHA-256                                                            |
| ---------------------------------- | --------------------------------------------- | ------------------------------------------------------------------ |
| `oriel-autofill-lexicon-1.0.0.tgz` | Release `v1.0.0` of `oriel-design`, unchanged | `662bb50b0264b07015d4dba00568d93f57b3f54debf3b58fb6bc9d0ee1b1861b` |
| `oriel-core-wasm-0.5.0.tgz`        | Release `v0.5.0` of `oriel-core`, unchanged   | `e29c555abe65052e8a8c8f83a0e75a202659f4e9ad44096907a11e71fc1a079f` |
| `oriel-design-tokens-1.0.0.tgz`    | Release `v1.0.0` of `oriel-design`, unchanged | `901858f75244096d6c965c63f22f7367f2cc642c5f4daa2c3a247dbfece58923` |
| `oriel-i18n-1.0.0.tgz`             | Release `v1.0.0` of `oriel-design`, unchanged | `992ac201af66b2c10ebe2ec7d5507fd203e4c721aa3705f07e0a8e8d72a7e718` |
| `oriel-icons-1.0.0.tgz`            | Release `v1.0.0` of `oriel-design`, unchanged | `cae6ce8b9e4a9c7c762c1df7b556626074806b708d158ee3ee46aebd59c9d6d8` |

Each SHA-256 is the one in `SHA256SUMS` of that release. Weights and words are only changed in `oriel-design`.
