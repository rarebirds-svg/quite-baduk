// 서버 컴포넌트·generateMetadata 전용 — 미들웨어가 넘긴 요청 헤더에서 로케일·경로를 읽는다.
import { headers } from "next/headers";

import { LOCALE_HEADER, PATH_HEADER, buildAlternates, isLocale } from "./paths";
import type { Locale } from "./translate";

const IS_APP_BUILD = process.env.BUILD_TARGET === "app";

export function requestLocale(): Locale {
  // 앱 셸 정적 export에는 요청이 없다 — 기존처럼 클라이언트 저장값을 따르도록 ko로 시작.
  if (IS_APP_BUILD) return "ko";
  const v = headers().get(LOCALE_HEADER);
  return isLocale(v) ? v : "ko";
}

export function requestPath(): string {
  if (IS_APP_BUILD) return "/";
  return headers().get(PATH_HEADER) || "/";
}

/** 현재 요청 로케일 기준 canonical + hreflang. */
export function alternatesFor(path: string, hasEn?: boolean) {
  return buildAlternates(path, requestLocale(), hasEn);
}

/** 로케일별 문구 중 현재 요청에 맞는 쪽. */
export function pick<T>(v: { ko: T; en: T }): T {
  return v[requestLocale()];
}
