// URL 기반 다국어 — /en/* 요청을 접두사 없는 실제 라우트로 rewrite하고, 서버 컴포넌트가
// 로케일·원래 경로를 알 수 있게 요청 헤더로 넘긴다. 한국어는 접두사 없는 경로가 정본이다.
import { NextResponse, type NextRequest } from "next/server";

import {
  EN_PREFIX,
  LOCALE_COOKIE,
  LOCALE_HEADER,
  PATH_HEADER,
  localizePath,
  splitLocale,
} from "./lib/i18n/paths";

const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;
// next dev는 rewrite된 내부 요청(/en → /)에 미들웨어를 한 번 더 태운다. 그때 다시 언어 감지를
// 하면 /en으로 되돌려 보내 무한 리디렉션이 된다. 프로세스마다 다른 표식으로 내부 요청만 통과시킨다.
const INTERNAL_HEADER = "x-inkbaduk-internal";
const INTERNAL_TOKEN = crypto.randomUUID();
// 검색 로봇은 언어 자동 이동 대상에서 뺀다 — 각 언어판을 그대로 색인해야 한다.
const BOT_RE = /bot|crawl|spider|slurp|yeti|daum|bingpreview|facebookexternalhit|embedly|preview/i;

function prefersNonKorean(req: NextRequest): boolean {
  const header = req.headers.get("accept-language");
  if (!header) return false;
  const first = header.split(",")[0]?.trim().toLowerCase() ?? "";
  return first !== "" && first !== "*" && !first.startsWith("ko");
}

function isDocumentNavigation(req: NextRequest): boolean {
  // RSC 소프트 내비·프리페치는 쿠키 기반 이동만 따르고, 언어 감지는 첫 문서 요청에서만 한다.
  return req.method === "GET" && !req.headers.has("rsc") && !req.headers.has("next-router-prefetch");
}

function forward(req: NextRequest, locale: "ko" | "en", path: string, rewrite: boolean) {
  const headers = new Headers(req.headers);
  headers.set(LOCALE_HEADER, locale);
  headers.set(PATH_HEADER, path);
  headers.delete(INTERNAL_HEADER);
  if (!rewrite) return NextResponse.next({ request: { headers } });
  const url = req.nextUrl.clone();
  url.pathname = path;
  headers.set(INTERNAL_HEADER, INTERNAL_TOKEN);
  return NextResponse.rewrite(url, { request: { headers } });
}

export function middleware(req: NextRequest) {
  if (req.headers.get(INTERNAL_HEADER) === INTERNAL_TOKEN) return NextResponse.next();
  const { pathname, search } = req.nextUrl;
  const { locale, path } = splitLocale(pathname);
  const saved = req.cookies.get(LOCALE_COOKIE)?.value;

  if (locale === "en") {
    const target = localizePath(path, "en");
    // /en/admin·/en/api처럼 언어와 무관한 경로는 정본(접두사 없음)으로 보낸다.
    if (!target.startsWith(EN_PREFIX)) {
      const url = req.nextUrl.clone();
      url.pathname = target;
      return NextResponse.redirect(url);
    }
    const res = forward(req, "en", path, true);
    if (saved !== "en") {
      res.cookies.set(LOCALE_COOKIE, "en", { path: "/", maxAge: COOKIE_MAX_AGE, sameSite: "lax" });
    }
    return res;
  }

  // 한국어(접두사 없음) 경로: 영어를 고른 사용자, 또는 처음 온 비한국어권 브라우저는 /en으로.
  const ua = req.headers.get("user-agent") ?? "";
  const wantsEnglish =
    saved === "en" ||
    (saved === undefined && !BOT_RE.test(ua) && isDocumentNavigation(req) && prefersNonKorean(req));
  const target = localizePath(path, "en");
  if (wantsEnglish && target.startsWith(EN_PREFIX)) {
    const url = req.nextUrl.clone();
    url.pathname = target;
    url.search = search;
    const res = NextResponse.redirect(url, 307);
    res.headers.set("Vary", "Accept-Language, Cookie");
    return res;
  }
  const res = forward(req, "ko", path, false);
  res.headers.set("Vary", "Accept-Language, Cookie");
  return res;
}

export const config = {
  // 정적 자산·API·Next 내부 경로·확장자가 있는 파일(sitemap.xml, robots.txt, 아이콘 등)은 제외.
  matcher: ["/((?!api|_next|.*\\.[^/]+$).*)"],
};
