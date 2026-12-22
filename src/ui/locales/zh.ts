import { zh as shared } from "@pk/i18n/zh";
import type { Texts } from "../i18n.ts";

export default {
  shared,
  own: {
    "popup.thisSite": "此网站",
    "popup.savedFor": "为 {host} 保存",
    "popup.settings": "设置",
    "popup.setUp": "开始设置",
    "popup.setUpHint": "连接到您的服务器以开始使用。",
    "popup.unlocking": "正在解锁…",
    "popup.failed": "出了点问题。请重试。",
    "popup.noPage": "打开一个网站，即可在此查看其登录信息。",
  },
} satisfies Texts;
