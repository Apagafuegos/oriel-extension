import { it as shared } from "@pk/i18n/it";
import type { Texts } from "../i18n.ts";

export default {
  shared,
  own: {
    "popup.thisSite": "Su questo sito",
    "popup.savedFor": "Salvato per {host}",
    "popup.settings": "Impostazioni",
    "popup.setUp": "Configura",
    "popup.setUpHint": "Collegati al tuo server per iniziare.",
    "popup.unlocking": "Sblocco in corso…",
    "popup.failed": "Qualcosa è andato storto. Riprova.",
    "popup.noPage": "Apri un sito web per vedere qui le sue credenziali.",
  },
} satisfies Texts;
