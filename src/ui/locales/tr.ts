import { tr as shared } from "@pk/i18n/tr";
import type { Texts } from "../i18n.ts";

export default {
  shared,
  own: {
    "popup.thisSite": "Bu sitede",
    "popup.savedFor": "{host} için kaydedildi",
    "popup.settings": "Ayarlar",
    "popup.setUp": "Kur",
    "popup.setUpHint": "Başlamak için sunucunuza bağlanın.",
    "popup.unlocking": "Kilit açılıyor…",
    "popup.failed": "Bir sorun oluştu. Tekrar deneyin.",
    "popup.noPage": "Giriş bilgilerini burada görmek için bir web sitesi açın.",
  },
} satisfies Texts;
