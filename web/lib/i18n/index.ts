"use client";
import ko from "./ko.json";
import { createContext, createElement, useContext, useSyncExternalStore, type ReactNode } from "react";
import { translate, type Locale } from "./translate";
import { LOCALE_COOKIE, localizePath, stripLocale } from "./paths";
import { IS_APP_SHELL } from "../appShell";

export type { Locale };

type Dict = typeof ko;
type NestedKey<T, P extends string = ""> =
  T extends object
    ? { [K in keyof T & string]: NestedKey<T[K], `${P}${P extends "" ? "" : "."}${K}`> }[keyof T & string]
    : P;

// 웹: 로케일의 정본은 URL(/en 접두사)이다. 서버가 요청 로케일을 LocaleProvider로 내려주고,
// 클라이언트 모듈 상태는 그 값으로 맞춘다. 앱 셸(정적 export)은 URL이 하나라 저장값을 쓴다.
let currentLocale: Locale = "ko";
const listeners = new Set<() => void>();

const LocaleContext = createContext<Locale>("ko");

function readStoredLocale(): Locale {
  if (typeof window === "undefined") return "ko";
  const saved = (localStorage.getItem("locale") as Locale | null) || null;
  if (saved === "ko" || saved === "en") return saved;
  return (navigator.language?.startsWith("ko") ? "ko" : "en");
}

function notify() {
  listeners.forEach((l) => l());
}

function writeLocaleCookie(loc: Locale) {
  document.cookie = `${LOCALE_COOKIE}=${loc}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
}

/** 모듈 로케일 상태만 바꾼다(앱 셸 전환·테스트용). 웹 화면의 언어 전환은 switchLocale을 쓴다. */
export function setLocale(loc: Locale) {
  if (typeof window !== "undefined") localStorage.setItem("locale", loc);
  currentLocale = loc;
  if (typeof document !== "undefined") document.documentElement.lang = loc;
  notify();
}

/**
 * 사용자의 언어 전환. 웹에서는 같은 화면의 다른 언어 URL로 이동한다(서버 렌더·메타데이터까지
 * 바뀌도록 전체 로드). 쿠키에 선택을 남겨 접두사 없는 링크로 들어와도 고른 언어로 이어지게 한다.
 */
export function switchLocale(loc: Locale) {
  if (typeof window !== "undefined" && !IS_APP_SHELL) {
    localStorage.setItem("locale", loc);
    writeLocaleCookie(loc);
    const { pathname, search, hash } = window.location;
    const target = localizePath(`${stripLocale(pathname)}${search}${hash}`, loc);
    if (target !== `${pathname}${search}${hash}`) {
      window.location.assign(target);
      return;
    }
  }
  setLocale(loc);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot() {
  return currentLocale;
}

/** 루트 레이아웃이 요청 로케일로 감싼다. 클라이언트 모듈 상태를 첫 렌더 전에 맞춘다. */
export function LocaleProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  if (typeof window !== "undefined" && !IS_APP_SHELL && currentLocale !== locale) {
    currentLocale = locale;
  }
  return createElement(LocaleContext.Provider, { value: locale }, children);
}

export function useLocale(): [Locale, (l: Locale) => void] {
  const serverLocale = useContext(LocaleContext);
  const loc = useSyncExternalStore(subscribe, getSnapshot, () => serverLocale);
  return [loc, switchLocale];
}

/**
 * 앱 셸: 저장된 선택(없으면 브라우저 언어)을 적용한다.
 * 웹: URL이 결정한다. 단 URL 다국어 이전에 localStorage로만 언어를 골라 둔 사용자는
 * 언어 쿠키가 아직 없으므로, 그 선택을 한 번 URL로 옮겨 준다.
 */
export function initLocale() {
  if (typeof window === "undefined") return;
  if (IS_APP_SHELL) {
    currentLocale = readStoredLocale();
    document.documentElement.lang = currentLocale;
    notify();
    return;
  }
  const hasCookie = document.cookie.split(";").some((c) => c.trim().startsWith(`${LOCALE_COOKIE}=`));
  const saved = localStorage.getItem("locale");
  if (!hasCookie && (saved === "ko" || saved === "en") && saved !== currentLocale) {
    switchLocale(saved);
  }
}

export function t(key: string, params: Record<string, string | number> = {}): string {
  return translate(currentLocale, key, params);
}

type TFn = (key: string, params?: Record<string, string | number>) => string;
// 로케일별로 고정된 함수 — useEffect 의존성에 넣어도 렌더마다 바뀌지 않는다.
const BOUND_T: Record<Locale, TFn> = {
  ko: (key, params = {}) => translate("ko", key, params),
  en: (key, params = {}) => translate("en", key, params),
};

export function useT(): TFn {
  const [loc] = useLocale(); // subscribe so re-renders happen on locale change
  return BOUND_T[loc];
}

/** 현재 로케일에 맞춘 내부 경로 — router.push 등 Link 밖에서 쓴다. */
const BOUND_HREF: Record<Locale, (href: string) => string> = {
  ko: (href) => (IS_APP_SHELL ? href : localizePath(href, "ko")),
  en: (href) => (IS_APP_SHELL ? href : localizePath(href, "en")),
};

export function useLocalizedHref(): (href: string) => string {
  const [loc] = useLocale();
  return BOUND_HREF[loc];
}
