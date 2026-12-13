// URL 기반 로케일 규칙 — 한국어는 접두사 없는 경로(기본), 영어는 /en 접두사.
// 미들웨어(Edge)·서버 컴포넌트·클라이언트가 함께 쓰므로 런타임 의존성이 없어야 한다.
import type { Locale } from "./translate";

export const SITE_URL = "https://inkbaduk.com";
export const EN_PREFIX = "/en";
export const LOCALE_COOKIE = "locale";
// 미들웨어가 다운스트림 서버 컴포넌트로 넘기는 요청 헤더.
export const LOCALE_HEADER = "x-inkbaduk-locale";
export const PATH_HEADER = "x-inkbaduk-path";

export function isLocale(v: unknown): v is Locale {
  return v === "ko" || v === "en";
}

/** "/en/daily" → { locale: "en", path: "/daily" }, "/daily" → { locale: "ko", path: "/daily" } */
export function splitLocale(pathname: string): { locale: Locale; path: string } {
  if (pathname === EN_PREFIX) return { locale: "en", path: "/" };
  if (pathname.startsWith(`${EN_PREFIX}/`)) {
    return { locale: "en", path: pathname.slice(EN_PREFIX.length) || "/" };
  }
  return { locale: "ko", path: pathname || "/" };
}

export function stripLocale(pathname: string): string {
  return splitLocale(pathname).path;
}

// 로케일 접두사를 붙이지 않는 경로 — API·관리자·개발 화면은 언어와 무관하다.
const UNLOCALIZED_PREFIXES = ["/api", "/admin", "/dev", "/_next"];

function isUnlocalized(path: string): boolean {
  return UNLOCALIZED_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
}

/** 앱 내부 경로를 해당 로케일 URL로 바꾼다. 쿼리·해시는 보존한다. */
export function localizePath(href: string, locale: Locale): string {
  if (!href.startsWith("/") || href.startsWith("//")) return href;
  const m = /^([^?#]*)(.*)$/.exec(href);
  const pathname = m?.[1] || "/";
  const rest = m?.[2] ?? "";
  const bare = stripLocale(pathname);
  if (locale === "ko" || isUnlocalized(bare)) return `${bare}${rest}`;
  return `${bare === "/" ? EN_PREFIX : `${EN_PREFIX}${bare}`}${rest}`;
}

// 영어판을 검색엔진에 내놓는 공개 경로. 본문이 아직 한국어뿐인 화면(이 달의 명국·테마)은
// 영어판이 준비될 때까지 hreflang·사이트맵에서 뺀다 — 영어 껍데기에 한국어 본문만 있는
// 페이지를 영어 결과로 내보내지 않기 위함. 용어사전·FAQ 상세는 항목마다 영어판 파일이
// 있을 때만 영어로 내보내므로 호출부가 hasEn을 직접 넘긴다(lib/content.hasEnglishContent).
const EN_INDEXABLE_EXACT = new Set([
  "/",
  "/daily",
  "/spectate",
  "/spectate/pro",
  "/support",
  "/supporters",
  "/privacy",
  "/terms",
  "/glossary",
  "/faq",
  "/news",
]);
const EN_INDEXABLE_PATTERNS = [/^\/spectate\/pro\/\d+$/];

export function hasEnglishVersion(path: string): boolean {
  return EN_INDEXABLE_EXACT.has(path) || EN_INDEXABLE_PATTERNS.some((re) => re.test(path));
}

export function absoluteUrl(path: string, locale: Locale): string {
  const p = localizePath(path, locale);
  return p === "/" ? `${SITE_URL}/` : `${SITE_URL}${p}`;
}

/**
 * Next Metadata `alternates` — 현재 로케일의 canonical과 hreflang 묶음.
 * 영어판이 없는 경로는 /en으로 들어와도 canonical을 한국어 URL로 돌려 중복 색인을 막는다.
 * x-default는 영어판 — 한국어를 쓰지 않는 방문자(1순위 타깃)의 기본 도착지.
 */
export function buildAlternates(path: string, locale: Locale, hasEn = hasEnglishVersion(path)) {
  if (!hasEn) {
    return { canonical: absoluteUrl(path, "ko") };
  }
  return {
    canonical: absoluteUrl(path, locale),
    languages: {
      ko: absoluteUrl(path, "ko"),
      en: absoluteUrl(path, "en"),
      "x-default": absoluteUrl(path, "en"),
    },
  };
}
