// 상단 메뉴·모바일 하단 탭이 함께 쓰는 메뉴 구성과 화면 모드 판정.
// 메뉴는 로그인 여부와 무관하게 대국·관전·배우기·뉴스·내 기록 다섯 개다.
import { IS_APP_SHELL } from "./appShell";
import { stripLocale } from "./i18n/paths";

export type NavSection = "play" | "watch" | "learn" | "news" | "records";

/**
 * 화면 틀 모드.
 * - focus: 대국 화면 — 얇은 머리줄만 남기고 공지·바닥글·하단 탭을 숨긴다.
 * - viewer: 관전·기보·복기 화면 — 판 아래 조작부를 가리지 않도록 하단 탭만 숨긴다.
 * - default: 그 밖의 화면.
 */
export type ChromeMode = "focus" | "viewer" | "default";

function under(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

export function chromeMode(pathname: string): ChromeMode {
  const p = stripLocale(pathname);
  if (under(p, "/game/play")) return "focus";
  if (under(p, "/game/review") || under(p, "/spectate/watch") || under(p, "/spectate/pro/view")) {
    return "viewer";
  }
  if (/^\/spectate\/(pro\/)?\d+$/.test(p)) return "viewer";
  return "default";
}

export function activeSection(pathname: string): NavSection | null {
  const p = stripLocale(pathname);
  if (under(p, "/game/new") || under(p, "/game/play")) return "play";
  if (under(p, "/spectate")) return "watch";
  if (under(p, "/daily") || under(p, "/glossary") || under(p, "/faq")) return "learn";
  if (under(p, "/news")) return "news";
  if (under(p, "/history") || under(p, "/game/review")) return "records";
  return null;
}

/** 세션이 없으면 대국·내 기록은 홈의 시작 폼(닉네임 입력·Google 이어하기)으로 보낸다. */
export function sectionHref(section: Exclude<NavSection, "learn">, hasSession: boolean): string {
  if (section === "watch") return "/spectate";
  if (section === "news") return "/news";
  if (!hasSession) return "/#start";
  return section === "play" ? "/game/new" : "/history";
}

const ALL_LEARN_LINKS = [
  { href: "/daily", key: "nav.daily", webOnly: false },
  { href: "/glossary", key: "nav.glossary", webOnly: true },
  { href: "/faq", key: "nav.faq", webOnly: true },
] as const;

// 용어사전·FAQ는 앱 셸 정적 export에 없는 웹 전용 라우트다.
export const LEARN_LINKS = ALL_LEARN_LINKS.filter((l) => !(IS_APP_SHELL && l.webOnly));
