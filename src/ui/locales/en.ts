import { en as shared } from "@pk/i18n/en";

// Text that only the extension has. Everything that other clients say too is in `@pk/i18n`. The
// other languages have to have the same keys and arguments.

export default {
  shared,
  own: {
    "popup.thisSite": "On this site",
    "popup.savedFor": "Saved for {host}",
    "popup.settings": "Settings",
    "popup.setUp": "Set up",
    "popup.setUpHint": "Connect to your server to get started.",
    "popup.unlocking": "Unlocking…",
    "popup.failed": "Something went wrong. Try again.",
    "popup.noPage": "Open a website to see its logins here.",
  },
} as const;
