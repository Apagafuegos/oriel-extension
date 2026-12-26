# Store listings and review

Texts for the Chrome Web Store, Edge Add-ons, Firefox Add-ons (AMO) and the App Store, and answers for their reviewers. **Nothing here has been submitted yet.** The items at the end are open.

## Where it is published

| Store            | How                                                                              | File                                                    |
| ---------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Chrome Web Store | Unlisted: everyone with the link can install it, and the search does not show it | `oriel-extension-<version>-chrome.zip`                  |
| Firefox          | Signed by AMO "On your own", and offered with the release on GitHub              | `oriel-extension-<version>-firefox.xpi` and the sources |
| Edge Add-ons     | Hidden, after Chrome                                                             | `oriel-extension-<version>-chrome.zip`                  |
| App Store        | Later, inside the app of `oriel-apple`                                           |                                                         |

### Chrome form

- Category: Tools. Language: English.
- Privacy policy: `https://github.com/Apagafuegos/oriel-extension/blob/main/docs/privacy-policy.md`
- Remote code: no.
- Data use: tick "Personally identifiable information", "Financial and payment information", "Authentication information", "Web history" (the host in the records of agents) and "Website content" (forms, read on the device). Then tick all three statements: no sale, no unrelated use, nothing about creditworthiness.
- Permission reasons: the table below. For host permissions, use the row "Access to all sites".
- The ID: the desktop app only lets in `pilokmibkhjmbnfkjclejjdndjmepccg`. For the first upload, take `key` out of the manifest in the zip and add the private key as `key.pem` next to it, which gives the listing the same ID. Later uploads need neither. Never put the private key into a release on GitHub.
- Pictures: `docs/store/1-menu.png` to `5-light-and-dark.png`.

### Firefox

1. Upload the `.xpi` at <https://addons.mozilla.org/developers/addon/submit/distribution> with "On your own", and the sources when it asks for them. Paste "For reviewers" from below into the notes.
2. Download the signed file and add it to the release on GitHub.
3. Add the version to `updates.json` on `main`: `{ "version": "…", "update_link": "<address of the signed file>", "update_hash": "sha256:<its SHA-256>" }`. Firefox looks there for updates.

AMO refuses `update_url` in an add-on that it lists itself. Take it out of `build/manifest.ts` before a public listing there.

## Listing

**Name:** Oriel

**Summary** (at most 132 characters): Fill, save and generate passwords and passkeys from your own Oriel server. End-to-end encrypted.

**Description**

> Oriel fills your logins, cards, addresses and one-time codes, and keeps your passkeys. Your vault is encrypted on your device before it is sent anywhere, and it is stored on a server that you run yourself.
>
> - Choose a login right next to the field, from the toolbar, or with Ctrl+Shift+F.
> - Save new logins and changed passwords after you sign in.
> - Create and use passkeys.
> - Generate strong passwords that fit the rules of a site.
> - Search and edit your vault, also offline.
> - Unlock with the Oriel desktop app, if you use it.
>
> You need an account on an Oriel server. The extension contacts no other server, shows no ads and collects no data about you.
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
| `nativeMessaging`           | All               | Pairing        | Talks to the Oriel desktop app                                                                       |
| `clipboardRead`             | Chromium, Firefox | Only if wanted | Keeps what the user copied elsewhere when the clipboard is cleared                                   |

`wasm-unsafe-eval` in the content security policy is needed for the cryptographic module, which is part of the package. No code is loaded from elsewhere.

## Data use

- No data goes to the developers. There are no statistics, crash reports or third parties.
- The only destination is the server that the user names. The vault is encrypted before it is sent. The master password never leaves the device.
- That server also gets the email address, a random ID of the device, its name and platform when the user signs in.
- `privacy-policy.md` has the full list for users.
- For each request of an AI agent, that server also gets an audit entry: the reference to the login, the time and the result, and as far as they were checked, the name of the agent and the host. Requests come only through the paired desktop app. Fills for agents are off by default, and a request that is refused for that reason leaves an entry too, without a name or a host. It holds no password. **This entry is not encrypted for the user**, so the form of each store has to be answered with it in mind.
- The desktop app gets messages only after the user has paired it.

## Data consent in Firefox

Mozilla's [policies](https://extensionworkshop.com/documentation/publish/add-on-policies/) count everything as transmitted that is handled outside of the add-on, and name no exception for the user's own server or for encrypted data (read on 2026-12-23). So the manifest declares what goes to that server:

- Required: `authenticationInfo` (logins), `personallyIdentifyingInfo` (email address, addresses in the vault) and `financialAndPaymentInfo` (cards in the vault).
- Optional: `browsingActivity`, for the host in the records of agent fills. Firefox asks for it when the user turns on fills for agents. Without it, they stay off.

The browser and the operating system, which name the device in the list of the user's devices, are part of signing in. Firefox allows `technicalAndInteraction` only as optional, so the notes for reviewers mention them.

## For reviewers

- `oriel-extension-<version>-sources.zip` holds the sources. `pnpm install --frozen-lockfile && pnpm release:dry-run` with Node 24 builds the same files, and `SHA256SUMS` proves it.
- The archive leaves out `test/holdout/`, which the build does not need.
- Test server: `https://pk-review.carlos-santos.es`, with one account that holds made-up logins. Its email address and password belong in the notes for reviewers of each store and not in this repository. The publisher has them.
- Everything goes only to the server that the user enters. Signing in also sends it the browser and the operating system, for the list of the user's devices.
- To try it: install the extension, enter the server and sign in. Then open <https://www.saucedemo.com>, choose the user name field and pick "Sauce Demo".

## Open before a submission

- [ ] Register with the Chrome Web Store ($5) and turn on 2-step verification.
- [ ] Open accounts for AMO and for Partner Center (Edge).
- [ ] Try the Safari bundle in the `oriel-apple` container on a Mac.
- [ ] Make screenshots for Safari.
- [x] Declare the data for Firefox.
- [x] Set up a server and an account for reviewers.
- [x] Complete `privacy-policy.md`.
- [x] Make screenshots for Chrome and Firefox: `docs/store/`, made by `pnpm store:screenshots` after `pnpm release:dry-run`.
- [x] `clipboardRead`: the settings ask for it.
- [x] Add an icon: `docs/store/icon.svg`. `pnpm store:icons` draws the sizes from it.
- [x] Fix S-1 in `security-review.md`.
