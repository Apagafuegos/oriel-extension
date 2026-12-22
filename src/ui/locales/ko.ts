import { ko as shared } from "@pk/i18n/ko";
import type { Texts } from "../i18n.ts";

export default {
  shared,
  own: {
    "popup.thisSite": "이 사이트",
    "popup.savedFor": "{host}용으로 저장됨",
    "popup.settings": "설정",
    "popup.setUp": "설정하기",
    "popup.setUpHint": "시작하려면 서버에 연결하세요.",
    "popup.unlocking": "잠금 해제 중…",
    "popup.failed": "문제가 발생했습니다. 다시 시도하세요.",
    "popup.noPage": "웹사이트를 열면 여기에 로그인 정보가 표시됩니다.",
  },
} satisfies Texts;
