# Store listings and review

Texts for the Chrome Web Store, Firefox Add-ons (AMO) and the App Store, and answers for their reviewers. **Nothing here has been submitted yet.** The items at the end are open.

## Listing

**Name:** Password Keeper

**Summary** (at most 132 characters): Fill, save and generate passwords and passkeys from your own Password Keeper server. End-to-end encrypted.

**Description**

> Password Keeper fills your logins, cards, addresses and one-time codes, and keeps your passkeys. Your vault is encrypted on your device before it is sent anywhere, and it is stored on a server that you run yourself.
>
> - Choose a login right next to the field, from the toolbar, or with Ctrl+Shift+F.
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
| `clipboardRead`             | Chromium, Firefox | Only if wanted | Keeps what the user copied elsewhere when the clipboard is cleared                                   |

`wasm-unsafe-eval` in the content security policy is needed for the cryptographic module, which is part of the package. No code is loaded from elsewhere.

## Data use

- No data goes to the developers. There are no statistics, crash reports or third parties.
- The only destination is the server that the user names. The vault is encrypted before it is sent. The master password never leaves the device.
- That server also gets the email address, a random ID of the device, its name and platform when the user signs in.
- `privacy-policy.md` has the full list for users.
- For each request of an AI agent, that server also gets an audit entry: the reference to the login, the time and the result, and as far as they were checked, the name of the agent and the host. Requests come only through the paired desktop app. Fills for agents are off by default, and a request that is refused for that reason leaves an entry too, without a name or a host. It holds no password. **This entry is not encrypted for the user**, so the form of each store has to be answered with it in mind.
- The desktop app gets messages only after the user has paired it.

## Question for AMO

`browser_specific_settings.gecko.data_collection_permissions` says `required: ["none"]`. Mozilla names no address for questions before a submission. The place for them is the [add-ons forum](https://discourse.mozilla.org/c/add-ons), which Mozilla reads. To post there before the first listed submission:

> **Data consent for a password manager that syncs with the user's own server**
>
> Our password manager syncs a vault that is encrypted on the device with keys that we and the server never have. The user enters the address of a server that they run themselves. We operate no server and receive nothing.
>
> 1. Is `data_collection_permissions: { required: ["none"] }` right for this, or does sending encrypted login data to the user's own server count as transmitting `authenticationInfo`?
> 2. Signing in sends that server the user's email address and the name of the device. Does that need `personallyIdentifyingInfo`?
> 3. A feature that is off by default lets AI agents ask for a login to be filled. The same server then gets an audit entry with the host name. Does it need `optional: ["browsingActivity"]`?

**Expect "yes".** The [policies](https://extensionworkshop.com/documentation/publish/add-on-policies/) count everything as transmitted that is handled outside of the add-on, and they name no exception for a server of the user or for encrypted data (read on 2026-12-23). In that case only the manifest and the installation prompt change.

**Answer:** none yet.

## For reviewers

- `pk-extension-<version>-sources.zip` holds the sources. `pnpm install --frozen-lockfile && pnpm release:dry-run` with Node 24 builds the same files, and `SHA256SUMS` proves it.
- The archive leaves out `test/holdout/`, which the build does not need.
- Test server: `https://pk-review.carlos-santos.es`, with one account that holds made-up logins. Its email address and password belong in the notes for reviewers of each store and not in this repository. The publisher has them.
- To try it: install the extension, enter the server and sign in. Then open <https://www.saucedemo.com>, choose the user name field and pick "Sauce Demo".

## Open before a submission

- [ ] Post the question for AMO, and record the answer above.
- [ ] Try the Safari bundle in the `pk-apple` container on a Mac.
- [x] Set up a server and an account for reviewers.
- [ ] Publish `privacy-policy.md`, which all three stores want. It still needs the name of the publisher and a contact address.
- [x] Make screenshots for Chrome: `docs/store/`, made by `pnpm store:screenshots`.
- [ ] Make screenshots for Firefox and Safari, where the menu works differently.
- [x] `clipboardRead`: the settings ask for it.
- [x] Add an icon: `docs/store/icon.svg`, a first version. `pnpm store:icons` draws the sizes from it.
- [x] Fix S-1 in `security-review.md`.
