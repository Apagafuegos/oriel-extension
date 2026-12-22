# Store listings and review

Texts for the Chrome Web Store, Firefox Add-ons (AMO) and the App Store, and answers for their reviewers. **Nothing here has been submitted yet.** The items at the end are open.

## Listing

**Name:** Password Keeper

**Summary** (at most 132 characters): Fill, save and generate passwords and passkeys from your own Password Keeper server. End-to-end encrypted.

**Description**

> Password Keeper fills your logins, cards, addresses and one-time codes, and keeps your passkeys. Your vault is encrypted on your device before it is sent anywhere, and it is stored on a server that you run yourself.
>
> - Choose a login right next to the field, from the toolbar, or with Ctrl+Shift+L.
> - Save new logins and changed passwords after you sign in.
> - Create and use passkeys.
> - Generate strong passwords that fit the rules of a site.
> - Search and edit your vault, also offline.
> - Unlock with the Password Keeper desktop app, if you use it.
>
> You need an account on a Password Keeper server. The extension contacts no other server, shows no ads and collects no data about you.
>
> The extension works without access to the sites that you visit: open it on a page and choose a login. If you allow access to all sites, it can also offer logins next to the fields.

**Single purpose** (Chrome): Manage the user's passwords, passkeys and other sign-in data, and fill them into web pages at the user's request.

**Before a listing:** the menu next to a field fills directly only in Chromium. In Firefox a choice there opens the popup, which then fills. Screenshots for each store have to show what that browser really does.

## Permissions

| Permission                  | Browsers          | When asked     | Why                                                                                                  |
| --------------------------- | ----------------- | -------------- | ---------------------------------------------------------------------------------------------------- |
| `storage`                   | All               | Installation   | Keeps settings and the encrypted vault on the device                                                 |
| `alarms`                    | All               | Installation   | Locks the vault after a time, clears the clipboard, and syncs                                        |
| `scripting`                 | All               | Installation   | Puts the fill script into a page, after the user has given access to it                              |
| `activeTab`                 | All               | Installation   | Fills the page on which the user opens the extension, without access to other sites                  |
| `contextMenus`              | All               | Installation   | "Fill" and "generate password" in the menu of a field                                                |
| `clipboardWrite`            | All               | Installation   | Copies a password or a code when the user asks for it                                                |
| `idle`                      | Chromium          | Installation   | Locks the vault when the computer is locked                                                          |
| `offscreen`                 | Chromium          | Installation   | Clears the clipboard while no page of the extension is open                                          |
| `sidePanel`                 | Chromium          | Installation   | Shows the vault next to a page                                                                       |
| Access to the user's server | All               | Sign-in        | Signs in and syncs. The address is the user's own, so the manifest cannot name it                    |
| Access to all sites         | All               | Only if wanted | Offers logins next to fields, offers to save, and handles passkeys. Everything else works without it |
| `nativeMessaging`           | All               | Pairing        | Talks to the Password Keeper desktop app                                                             |
| `clipboardRead`             | Chromium, Firefox | Never so far   | Clears the clipboard only if it still holds what was copied                                          |

`wasm-unsafe-eval` in the content security policy is needed for the cryptographic module, which is part of the package. No code is loaded from elsewhere.

## Data use

- No data goes to the developers. There are no statistics, crash reports or third parties.
- The only destination is the server that the user names. The vault is encrypted before it is sent. The master password never leaves the device.
- If the user turns on fills for AI agents, which is off by default, that server also gets an audit entry for each request: the name of the agent, the host, the time and the result. It holds no password. **This entry is not encrypted for the user**, so the form of each store has to be answered with it in mind.
- The desktop app gets messages only after the user has paired it.

## Question for AMO

`browser_specific_settings.gecko.data_collection_permissions` says `required: ["none"]`. To send before the first listed submission:

> Our password manager syncs a vault that is encrypted on the device with keys that we and the server never have. The user enters the address of a server that they run themselves. We operate no server and receive nothing.
>
> 1. Is `data_collection_permissions: { required: ["none"] }` right for this, or does sending encrypted login data to the user's own server count as transmitting `authenticationInfo`?
> 2. A feature that is off by default sends that same server an audit entry with a host name for each login that an AI agent filled. Does it need `optional: ["browsingActivity"]`?

If AMO wants `authenticationInfo`, only the manifest and the installation prompt change.

**Answer:** none yet.

## For reviewers

- `pk-extension-<version>-sources.zip` holds the sources. `pnpm install --frozen-lockfile && pnpm release:dry-run` with Node 24 builds the same files, and `SHA256SUMS` proves it.
- The archive leaves out `test/holdout/`, which the build does not need.
- Reviewers need a test server and an account. **Neither exists yet.**

## Open before a submission

- [ ] Send the question to AMO, and record the answer above.
- [ ] Try the Safari bundle in the `pk-apple` container on a Mac.
- [ ] Set up a server and an account for reviewers.
- [ ] Publish a privacy policy, which all three stores want.
- [ ] Make screenshots.
- [ ] `clipboardRead`: no view asks for it yet, so it has no effect. Add the question to the settings, or remove the permission.
- [ ] Fix S-1 in `security-review.md`.
