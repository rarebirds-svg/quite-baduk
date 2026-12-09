"use client";
// next/link 대체 — 내부 경로에 현재 로케일 접두사(/en)를 붙인다. 앱 셸은 URL이 하나라 그대로 둔다.
import NextLink from "next/link";
import { forwardRef, type ComponentProps } from "react";

import { IS_APP_SHELL } from "@/lib/appShell";
import { useLocale } from "@/lib/i18n";
import { localizePath } from "@/lib/i18n/paths";

type Props = ComponentProps<typeof NextLink>;

const LocaleLink = forwardRef<HTMLAnchorElement, Props>(function LocaleLink({ href, ...rest }, ref) {
  const [locale] = useLocale();
  const localized =
    !IS_APP_SHELL && typeof href === "string" ? localizePath(href, locale) : href;
  return <NextLink ref={ref} href={localized} {...rest} />;
});

export default LocaleLink;
