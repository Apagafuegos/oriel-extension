import { ja as shared } from "@pk/i18n/ja";
import type { Texts } from "../i18n.ts";

export default {
  shared,
  own: {
    "popup.thisSite": "このサイト",
    "popup.savedFor": "{host} 用に保存済み",
    "popup.settings": "設定",
    "popup.setUp": "セットアップ",
    "popup.setUpHint": "サーバーに接続して開始してください。",
    "popup.unlocking": "ロック解除中…",
    "popup.failed": "問題が発生しました。もう一度お試しください。",
    "popup.noPage": "ウェブサイトを開くと、ここにログイン情報が表示されます。",
  },
} satisfies Texts;
