import type { Locale } from "@pk/i18n";

// What the toolbar button says about itself. The background cannot load the texts of the pages,
// because a service worker may not import anything later.

export interface BadgeTexts {
  readonly locked: string;
  readonly offline: string;
  readonly minimal: string;
  readonly agent: string;
  /** Has `{count}`. */
  readonly count: string;
}
const TEXTS: Readonly<Record<Locale, BadgeTexts>> = {
  en: {
    locked: "Password Keeper is locked",
    offline: "Password Keeper is offline",
    minimal: "Password Keeper only works on click",
    agent: "An agent has just filled a login here",
    count: "Logins for this website: {count}",
  },
  es: {
    locked: "Password Keeper está bloqueado",
    offline: "Password Keeper está sin conexión",
    minimal: "Password Keeper solo funciona al pulsar",
    agent: "Un agente acaba de rellenar un inicio de sesión aquí",
    count: "Inicios de sesión para este sitio web: {count}",
  },
  de: {
    locked: "Password Keeper ist gesperrt",
    offline: "Password Keeper ist offline",
    minimal: "Password Keeper arbeitet nur auf Klick",
    agent: "Ein Agent hat hier gerade Zugangsdaten ausgefüllt",
    count: "Zugangsdaten für diese Website: {count}",
  },
  fr: {
    locked: "Password Keeper est verrouillé",
    offline: "Password Keeper est hors ligne",
    minimal: "Password Keeper ne fonctionne qu’au clic",
    agent: "Un agent vient de remplir un identifiant ici",
    count: "Identifiants pour ce site web : {count}",
  },
  pt: {
    locked: "O Password Keeper está bloqueado",
    offline: "O Password Keeper está offline",
    minimal: "O Password Keeper só funciona ao clicar",
    agent: "Um agente acabou de preencher um login aqui",
    count: "Logins para este site: {count}",
  },
  it: {
    locked: "Password Keeper è bloccato",
    offline: "Password Keeper è offline",
    minimal: "Password Keeper funziona solo con un clic",
    agent: "Un agente ha appena compilato un accesso qui",
    count: "Login per questo sito web: {count}",
  },
  nl: {
    locked: "Password Keeper is vergrendeld",
    offline: "Password Keeper is offline",
    minimal: "Password Keeper werkt alleen op klik",
    agent: "Een agent heeft hier zojuist een login ingevuld",
    count: "Inloggegevens voor deze website: {count}",
  },
  pl: {
    locked: "Password Keeper jest zablokowany",
    offline: "Password Keeper jest w trybie offline",
    minimal: "Password Keeper działa tylko po kliknięciu",
    agent: "Agent właśnie wypełnił tu dane logowania",
    count: "Dane logowania dla tej witryny: {count}",
  },
  ru: {
    locked: "Password Keeper заблокирован",
    offline: "Password Keeper не в сети",
    minimal: "Password Keeper работает только по нажатию",
    agent: "Агент только что заполнил здесь данные для входа",
    count: "Логины для этого сайта: {count}",
  },
  ja: {
    locked: "Password Keeper はロックされています",
    offline: "Password Keeper はオフラインです",
    minimal: "Password Keeper はクリック時のみ動作します",
    agent: "エージェントがここにログイン情報を入力しました",
    count: "このウェブサイトのログイン: {count} 件",
  },
  zh: {
    locked: "Password Keeper 已锁定",
    offline: "Password Keeper 处于离线状态",
    minimal: "Password Keeper 仅在点击时工作",
    agent: "代理刚刚在此填写了登录信息",
    count: "此网站的登录信息：{count} 个",
  },
  ko: {
    locked: "Password Keeper가 잠겨 있습니다",
    offline: "Password Keeper가 오프라인 상태입니다",
    minimal: "Password Keeper는 클릭할 때만 동작합니다",
    agent: "에이전트가 방금 여기에 로그인 정보를 입력했습니다",
    count: "이 웹사이트의 로그인: {count}개",
  },
  tr: {
    locked: "Password Keeper kilitli",
    offline: "Password Keeper çevrimdışı",
    minimal: "Password Keeper yalnızca tıklamayla çalışır",
    agent: "Bir aracı az önce burada giriş bilgilerini doldurdu",
    count: "Bu site için giriş bilgileri: {count}",
  },
};

/** `pt-BR` becomes `pt`. English where there is no translation. */
export function badgeTexts(language: string): BadgeTexts {
  const [base = ""] = language.toLowerCase().split(/[-_]/);
  return Object.hasOwn(TEXTS, base) ? TEXTS[base as Locale] : TEXTS.en;
}
