# Security review

Review of 2026-12-22 for task 9.4 of `p4-browser-extension`: the message boundary, the overlay, the WebAuthn bridge and agent fills. It was done by reading the code. The reviewer also wrote much of that code, so **an independent review before the first release is still worth having**.

**Result: no finding is open.** S-1, S-6 and S-7 were fixed on 2026-12-23. The desktop app still has to keep its side of S-1: one handshake for each pairing that its user starts. `pnpm audit --prod` finds nothing.

## Findings

| ID  | Severity | Area           | Finding                                                                                                                                                                                                                                        | State                                                                                                                                    |
| --- | -------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| S-1 | High     | Desktop bridge | The five words that both apps show while pairing are only 30 bits, and nobody commits to a key first. An attacker in the middle can try keys until the words match, within the five minutes of a pairing. They are then the paired desktop app | Fixed. The first message commits to the keys of the extension, so an attacker has one guess for each pairing that the user starts (CR-9) |
| S-2 | Medium   | Agent fill     | If a page got the login and then did not answer for ten seconds, the request ended without clearing the password, and save detection could pick it up                                                                                          | Fixed. Everything that may have reached a page is now submitted and cleared, whatever the page says                                      |
| S-3 | Low      | Agent fill     | "Stop agent", or a page that removes the notice, had no effect while the login was being decrypted                                                                                                                                             | Fixed. Both are checked again before anything goes to the page                                                                           |
| S-4 | Low      | Agent fill     | An agent could fill in a private window if the user has allowed the extension there. The audit entry would have told the server the host                                                                                                       | Fixed. Private windows are never a target                                                                                                |
| S-5 | Low      | Agent fill     | The audit entry could name the host of a foreign frame, such as an advertisement, instead of the site                                                                                                                                          | Fixed                                                                                                                                    |
| S-6 | Low      | Desktop bridge | The session in `unlock/response` is protected by the channel alone and not sealed to a key of its own                                                                                                                                          | Fixed. Every request has a key of its own, and the session is sealed to it (CR-8)                                                        |
| S-7 | Low      | WebAuthn       | A page can ask for a passkey again right after the user said no, without a click. That opens one window after the other. It gains nothing else: each window is armed only after 500 ms and needs a real click                                  | Fixed. After a no, pages in that tab have to wait for a click or a key before they may ask again                                         |
| S-8 | Medium   | Agent fill     | One look at the notice was enough. A page that covered it 0.1 s after it opened still got the login, and the user saw no more than a flash of the notice                                                                                       | Fixed. The notice has to be in view for 300 ms without a break, like the menu                                                            |

S-2 to S-5 have tests in `test/vitest/agent-fill.test.ts` that fail without the fix, S-7 in `test/browser/webauthn.test.ts`, and S-8 in `test/e2e/agent-fill.spec.ts`. The handshake of S-1 and the sealed session of S-6 are tested against a mock desktop app that uses other cryptographic libraries (`test/mock-host/`). That nobody can vary the words is tested in `oriel-core`.

## What was checked

**Message boundary** (`src/protocol/`)

- The class and origin of a sender come from what the browser reports. A frame without a reported origin releases no value.
- Size, envelope, type, sender class and payload are checked in this order, and before any handler runs. Errors and logs hold no text of the sender.
- Pages and other extensions have no way in: there is no listener for external messages. Extension pages count as trusted only outside a frame.
- Values go to the port of one document, which the browser closes together with it. The target is decided again right before decrypting.

**Overlay** (`src/overlay/`, `entrypoints/menu/`)

- A menu document shows nothing before it has presented a token of 256 bits, once, within five seconds and from the same tab.
- A choice needs a real event, 300 ms of proven visibility, and one more proof after the choice. See `clickjacking.md`.
- Firefox and Safari offer no such proof, so a choice there only opens the popup.

**WebAuthn bridge** (`src/webauthn/`, `src/vault/passkeys.ts`)

- The script in the page has no secrets. A page that forges its messages can only ask in its own name, because the background takes the origin from the browser and `oriel-core` checks the RP ID.
- Frames without a reported origin, sandboxed frames, and frames whose page does not permit passkeys go to the browser's own implementation.
- A page cannot replace a question that the user is looking at.
- User verification is claimed only after the master password or an unlock for this request.

**Agent fill** (`src/agent/`, `src/bridge/`)

- The native host is not trusted. A frame that is not the next one ends the channel, and the keys are pinned after pairing.
- Everything in the list of `agent-fill.md` comes before decrypting. The number of uses survives a restart of the browser.
- A value in a page can be read by scripts there. That is a known limit, which the user acknowledges first.

**In general**

- No `innerHTML`, `eval` or similar. `src/vault/net.ts` is the only file with network access. It refuses redirects and every origin but that of the user's server.

## Not covered

- The cryptography in `oriel-core`, the desktop app and the server.
- Safari. No part of this was run there.
- Native messaging in a real Firefox.
