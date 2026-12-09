"use client";
// next/navigation useRouter 대체 — push·replace·prefetch 경로에 현재 로케일 접두사(/en)를 붙인다.
import { useRouter } from "next/navigation";
import { useMemo } from "react";

import { useLocalizedHref } from "@/lib/i18n";

export function useLocaleRouter(): ReturnType<typeof useRouter> {
  const router = useRouter();
  const localize = useLocalizedHref();
  return useMemo(
    () => ({
      ...router,
      push: (href, options) =>
        options === undefined ? router.push(localize(href)) : router.push(localize(href), options),
      replace: (href, options) =>
        options === undefined ? router.replace(localize(href)) : router.replace(localize(href), options),
      prefetch: (href, options) =>
        options === undefined ? router.prefetch(localize(href)) : router.prefetch(localize(href), options),
    }),
    [router, localize],
  );
}
