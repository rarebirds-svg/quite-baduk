"use client";
// 언어·테마 선택 메뉴 — 상단 머리줄의 지구본 버튼 하나로 묶는다.
import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { Check, Globe } from "lucide-react";
import { useT, useLocale, switchLocale, type Locale } from "@/lib/i18n";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";

const LOCALES: { value: Locale; key: string }[] = [
  { value: "ko", key: "nav.langKo" },
  { value: "en", key: "nav.langEn" },
];

const THEMES = [
  { value: "light", key: "settings.themeLight" },
  { value: "dark", key: "settings.themeDark" },
  { value: "system", key: "settings.themeSystem" },
] as const;

function Mark({ on }: { on: boolean }) {
  return (
    <span className="flex h-4 w-4 shrink-0 items-center justify-center text-accent">
      {on && <Check size={16} strokeWidth={1.5} aria-hidden />}
    </span>
  );
}

export default function PrefsMenu() {
  const t = useT();
  const [locale] = useLocale();
  const { theme, setTheme } = useTheme();
  // 테마는 클라이언트에서만 확정된다 — 마운트 전에는 선택 표시를 비워 둔다.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("nav.prefs")}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-sm text-ink-mute transition-base hover:bg-paper-deep hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <Globe size={16} strokeWidth={1.5} aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[11rem]">
        <DropdownMenuLabel>{t("settings.language")}</DropdownMenuLabel>
        {LOCALES.map((l) => (
          <DropdownMenuItem
            key={l.value}
            lang={l.value}
            aria-current={locale === l.value ? "true" : undefined}
            onClick={() => {
              if (locale !== l.value) switchLocale(l.value);
            }}
          >
            <Mark on={locale === l.value} />
            {t(l.key)}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{t("settings.theme")}</DropdownMenuLabel>
        {THEMES.map((th) => {
          const on = mounted && theme === th.value;
          return (
            <DropdownMenuItem
              key={th.value}
              aria-current={on ? "true" : undefined}
              onClick={() => setTheme(th.value)}
            >
              <Mark on={on} />
              {t(th.key)}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
