// URL 기반 다국어 — /en/* 요청의 로케일을 판정하고(실제 라우트 연결은 next.config.js rewrite), 서버 컴포넌트가
// 로케일·원래 경로를 알 수 있게 요청 헤더로 넘긴다. 한국어는 접두사 없는 경로가 정본이다.
import { NextResponse, type NextRequest } from "next/server";

import {
  EN_PREFIX,
  LOCALE_COOKIE,
  LOCALE_HEADER,
  PATH_HEADER,
  SITE_URL,
  localizePath,
  splitLocale,
} from "./lib/i18n/paths";

const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;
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

// /en/* → 접두사 없는 라우트 연결은 next.config.js의 beforeFiles rewrite가 맡는다. 미들웨어가
// 절대 URL로 rewrite·redirect를 만들면 프록시 뒤(next start가 http, 브라우저는 https)에서
// 출처가 어긋나 /en이 외부 프록시로 취급돼 500이 나고 Location이 https://localhost:3000이 된다.
function forward(req: NextRequest, locale: "ko" | "en", path: string) {
  const headers = new Headers(req.headers);
  headers.set(LOCALE_HEADER, locale);
  headers.set(PATH_HEADER, path);
  return NextResponse.next({ request: { headers } });
}

function firstHeader(req: NextRequest, name: string): string {
  return (req.headers.get(name) ?? "").split(",")[0]?.trim() ?? "";
}

/** 브라우저가 실제로 보고 있는 출처. 프록시 헤더를 우선하고, 프록시가 Host를 localhost로
 *  바꿔 보내면서 https라고만 알려 주는 경우엔 공개 주소(SITE_URL)로 되돌린다. */
export function publicOrigin(req: NextRequest): string {
  const proto = firstHeader(req, "x-forwarded-proto") || req.nextUrl.protocol.replace(/:$/, "");
  const host = firstHeader(req, "x-forwarded-host") || req.headers.get("host") || req.nextUrl.host;
  if (proto === "https" && /^(localhost|127\.|\[::1\])/.test(host)) return SITE_URL;
  return `${proto}://${host}`;
}

// Next 14 미들웨어는 Location을 절대 URL로만 받는다. req.nextUrl 출처는 프록시 뒤에서
// https://localhost:3000처럼 어긋날 수 있어 publicOrigin으로 만든다.
function redirectTo(req: NextRequest, location: string, status = 307) {
  return new NextResponse(null, { status, headers: { Location: publicOrigin(req) + location } });
}

export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const { locale, path } = splitLocale(pathname);
  const saved = req.cookies.get(LOCALE_COOKIE)?.value;

  if (locale === "en") {
    const target = localizePath(path, "en");
    // /en/admin·/en/api처럼 언어와 무관한 경로는 정본(접두사 없음)으로 보낸다.
    if (!target.startsWith(EN_PREFIX)) return redirectTo(req, target + search);
    const res = forward(req, "en", path);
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
    const res = redirectTo(req, target + search);
    res.headers.set("Vary", "Accept-Language, Cookie");
    return res;
  }
  const res = forward(req, "ko", path);
  res.headers.set("Vary", "Accept-Language, Cookie");
  return res;
}

export const config = {
  // 정적 자산·API·Next 내부 경로·확장자가 있는 파일(sitemap.xml, robots.txt, 아이콘 등)은 제외.
  matcher: ["/((?!api|_next|.*\\.[^/]+$).*)"],
};
