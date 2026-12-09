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
// rewrite된 내부 요청(/en → /)은 미들웨어를 한 번 더 탄다(next dev, 그리고 프로덕션의 자기 프록시 — selfUrl 참고). 그때 다시 언어 감지를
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

// next start(-H 127.0.0.1) 뒤 Cloudflare 터널 환경에서 nextUrl의 오리진은 https://localhost:3000처럼
// 공개 주소도, Next 라우터의 기준 오리진(127.0.0.1)도 아니다. 이걸로 URL을 만들면 리디렉션
// Location이 localhost로 새고, rewrite는 외부 프록시(https→평문 서버)로 처리돼 500이 난다.

// 리디렉션 대상은 공개 주소로 만든다. 터널은 Host를 그대로 넘기고(Cloudflare가 ingress 호스트로만
// 라우팅) X-Forwarded-Proto로 https를 알린다.
function publicUrl(req: NextRequest, pathname: string, search: string): URL {
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || req.nextUrl.protocol.replace(":", "");
  const host = req.headers.get("host") || req.nextUrl.host;
  const url = new URL(`${proto}://${host}`);
  url.pathname = pathname;
  url.search = search;
  return url;
}

// rewrite 대상은 서버 자신(평문 http)을 가리키게 한다. 오리진이 Next 기준(127.0.0.1)과 달라
// 내부 rewrite가 아니라 자기 자신으로의 HTTP 프록시가 된다. 두 번째 통과는 INTERNAL_TOKEN으로 건너뛴다.
function selfUrl(req: NextRequest, pathname: string): URL {
  const url = req.nextUrl.clone();
  url.protocol = "http:";
  url.pathname = pathname;
  return url;
}

function forward(req: NextRequest, locale: "ko" | "en", path: string, rewrite: boolean) {
  const headers = new Headers(req.headers);
  headers.set(LOCALE_HEADER, locale);
  headers.set(PATH_HEADER, path);
  headers.delete(INTERNAL_HEADER);
  if (!rewrite) return NextResponse.next({ request: { headers } });
  headers.set(INTERNAL_HEADER, INTERNAL_TOKEN);
  return NextResponse.rewrite(selfUrl(req, path), { request: { headers } });
}

export function middleware(req: NextRequest) {
  if (req.headers.get(INTERNAL_HEADER) === INTERNAL_TOKEN) return NextResponse.next();
  const { pathname, search } = req.nextUrl;
  const { locale, path } = splitLocale(pathname);
  const saved = req.cookies.get(LOCALE_COOKIE)?.value;

  if (locale === "en") {
    const target = localizePath(path, "en");
    // /en/admin·/en/api처럼 언어와 무관한 경로는 정본(접두사 없음)으로 보낸다.
    if (!target.startsWith(EN_PREFIX)) return NextResponse.redirect(publicUrl(req, target, search));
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
    const res = NextResponse.redirect(publicUrl(req, target, search), 307);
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
