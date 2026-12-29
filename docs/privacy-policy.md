# Privacy policy of the Oriel extension

Version of 23 December 2026.

This policy covers the Oriel extension for Chrome, Edge, Firefox and Safari. It is published by Apagafuegos.

## In short

Your vault is encrypted on your device. The extension syncs it only with the Oriel server whose address you enter. When you fill a page, that website gets what you fill in. We, the publisher, receive nothing: no statistics, no crash reports and no copy of your data. There are no ads and no third parties.

## What is kept on your device

- Your vault, encrypted: logins, passkeys, cards, addresses, notes and codes.
- The history of generated passwords, your choices for single websites, and the tags whose items this browser suggests, encrypted.
- Your sign-in to the server, encrypted.
- Your email address, the address of your server, and the settings.
- If you connect the desktop app: the keys for that connection, how often each permission of an AI agent was used, and records of agent requests that the server does not have yet.

While the vault is unlocked, the browser also holds what the extension needs in memory. Your master password is never stored.

## What is sent to your server

| What                                                                                                                                                                               | When                                                                                         | Why                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Your email address, a proof that you know the master password, and the code of your two-step sign-in if you use it                                                                 | When you sign in                                                                             | To open your account                     |
| Your email address, your public keys, your other keys in encrypted form, and what the server needs to check your master password later without knowing it                          | When you create an account or change the master password                                     | To set up your account                   |
| The key for the codes of your two-step sign-in, not encrypted                                                                                                                      | When you turn on two-step sign-in                                                            | So that your server can check the codes  |
| A random ID for this device, its browser and its operating system, for example "Firefox, Linux"                                                                                    | When you sign in                                                                             | So that your server can list this device |
| The encrypted vault. Not encrypted: the IDs of an entry, its folder and its shared collection, version numbers, the time and size of each change, and whether an entry was deleted | When something changes                                                                       | To keep your devices the same            |
| Not encrypted: the time of the request, a reference to the entry, and whether it was allowed. Also the name of the agent and the website, as far as they were checked              | When an AI agent asks for a login through the connected desktop app, also if that is refused | So that you can check what agents did    |

Like every server, yours also sees your IP address. The master password never leaves your device, so neither we nor whoever runs the server can read your vault.

Whoever runs the server decides how long it keeps this data. If that is not you, ask them.

## What the extension reads on websites

To offer and save logins, the extension looks at the forms of a page: their labels, their fields, and what you typed into a login that you send. It reads this on your device. Only what you save goes into your vault. In Chrome, Edge and Firefox, it also answers when a page asks for a passkey. If you do not allow access to all websites, it reads only the page on which you open it.

If you allow it to read the clipboard, it does so only to check whether a password that you copied is still there before it clears it.

## The desktop app

If you connect the extension with the Oriel desktop app, the two exchange encrypted messages on your computer. They use them to unlock and lock together, and to open a login that you picked in the app. If an AI agent fills a login, the app also gets the address and title of the page, which kinds of fields were filled, and whether the form was sent.

## Your choices

- You can take back access to websites, the clipboard and the desktop app at any time in the settings of the extension or the browser.
- Removing the extension deletes what it keeps on your device. Your vault stays on your server until you delete it there.

## Changes and contact

If this policy changes, the new version appears here with its date. Questions: <https://github.com/Apagafuegos/oriel-extension/issues>. Everyone can read what is written there, so leave out passwords and personal details.
