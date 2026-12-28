# Vendored packages

`oriel-design` and `oriel-core` publish their packages as files of a GitHub release and not in a registry, so the ones that are needed are kept here. `pnpm-lock.yaml` pins the SHA-512 of the file, and `pnpm install --frozen-lockfile` refuses a different one.

| File                               | Source                                          | SHA-256                                                            |
| ---------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------ |
| `oriel-autofill-lexicon-1.0.0.tgz` | Release `v1.0.0` of `oriel-design`, unchanged   | `662bb50b0264b07015d4dba00568d93f57b3f54debf3b58fb6bc9d0ee1b1861b` |
| `oriel-core-wasm-0.10.0.tgz`       | Built from `f3ea3e9` of `oriel-core`, see below | `503684783fa9890f38a3f5102f8a8b1457eed45c5e3af0ae29642152b23fa331` |
| `oriel-design-tokens-1.0.0.tgz`    | Release `v1.0.0` of `oriel-design`, unchanged   | `901858f75244096d6c965c63f22f7367f2cc642c5f4daa2c3a247dbfece58923` |
| `oriel-i18n-1.0.0.tgz`             | Release `v1.0.0` of `oriel-design`, unchanged   | `992ac201af66b2c10ebe2ec7d5507fd203e4c721aa3705f07e0a8e8d72a7e718` |
| `oriel-icons-1.0.0.tgz`            | Release `v1.0.0` of `oriel-design`, unchanged   | `cae6ce8b9e4a9c7c762c1df7b556626074806b708d158ee3ee46aebd59c9d6d8` |

Each SHA-256 is the one in `SHA256SUMS` of that release, except that of `oriel-core-wasm`. Release `v0.10.0` does not exist yet, so that file was built with `bindings/wasm/build.mjs` and `release.mjs` from the commit of its pull request. **Put the file of the release in its place before the next release of the extension.** Weights and words are only changed in `oriel-design`.
