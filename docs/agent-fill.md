# Fills for agents

An AI agent can ask Oriel to fill a login in the browser. The answer never holds the password. This page says how that works, and what it cannot do.

## What it does not protect against

**Once a value is in a page, every script on that page can read it.** So can an agent that runs scripts in the page, opens its developer tools or controls the browser in another way. A fill for an agent keeps the password out of its conversation and its logs. It does not keep it from an agent that goes and looks.

- The login is submitted at once, and a password that is still in the page after two seconds is cleared. That makes the time short. It does not close the gap.
- `navigator.webdriver` tells about a browser under automation only if its tool is honest, so it is a hint and no protection.
- Every answer says `exposure: "dom-readable"`, so that nobody mistakes it for more.
- After signing in, the agent can use the account in that browser, like anybody who sits in front of it. Stopping agents ends no session that a website has already opened.
- The title in an answer is that of the page from before the fill. It is still text that a website has written, and an agent should not take it as an instruction.

**Use a browser profile of its own for agents.** Then an agent that controls the browser reaches only what is open there, and not the sites that you are signed in to.

Before agents can be turned on, the settings say that an agent which controls the page can read what was filled, and that it can use the account afterwards. Both have to be acknowledged.

## What is checked

In this order. Everything before "Decrypt" ends the request without the password having been read.

1. The message comes from the paired desktop app, over the encrypted channel (`UntrustedPeer`).
2. The user has turned on fills for agents, and in Firefox lets the records name websites (`PolicyDenied`).
3. The grant is signed by that desktop app, valid now, and allows filling (`PolicyDenied`, `GrantExpired`). It also has to allow changes: a grant with the access `read` is refused, because whoever is signed in can change things (`PolicyDenied`).
4. The login is to be submitted. Filling alone is refused (`PolicyDenied`).
5. The vault is open (`VaultLocked`). The user is asked to unlock at most once a minute.
6. The grant covers the item and is not used up (`PolicyDenied`).
7. The item is a login that does not ask for the master password (`PolicyDenied`).
8. Exactly one tab is meant (`TargetNotFound`, `TargetAmbiguous`). Private windows do not count.
9. The site of the page fits both the grant and the addresses of the item (`OriginMismatch`).
10. The browser is not under automation, if the grant forbids that (`AutomationControlled`).
11. The user could see the notice "Filled by agent via Oriel" with the name of the agent for 300 ms without a break (`NoticeBlocked`).
12. The page has fitting fields (`FieldsNotFound`).
13. Decrypt, after the grant, the settings and the notice were checked once more. The use is counted before that, and the settings and the notice are checked again after it.
14. Fill, submit, clear.

A frame is filled only if it passes the same checks and belongs to the site of the page, or to the reviewed list of sign-in providers.

Firefox and Safari do not tell a document whether something covers it. There, the notice only has to lie completely within the page.

## How to stop agents

"Stop agent" in the notice, or "Stop all agents" in the settings. Both end a fill that has not reached the page yet, and refuse all others until the user turns them on again.

## What is recorded

For each request, one entry in the audit trail of the account: the name of the agent, the reference that it used, the host, the time, and whether it was allowed. Entries wait on the device until the server takes them, at most 500 of them. None of them holds a value.
