"use client";
import Link from "@/components/LocaleLink";
import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { Sun, Moon, Laptop } from "lucide-react";
import { useT, useLocale, switchLocale } from "@/lib/i18n";
import { api } from "@/lib/api";
import { setSessionToken } from "@/lib/sessionToken";
import { useAuthStore } from "@/store/authStore";
import { BrandMark } from "@/components/editorial/BrandMark";
import { Button } from "@/components/ui/button";
import { attemptNavigation } from "@/lib/hooks/useNavigationGuard";
import { IS_APP_SHELL } from "@/lib/appShell";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { useLocaleRouter } from "@/lib/hooks/useLocaleRouter";

export default function TopNav() {
  const t = useT();
  const [locale] = useLocale();
  const { theme, setTheme, resolvedTheme } = useTheme();
  const { session, setSession, isAdmin, setIsAdmin } = useAuthStore();
  const router = useLocaleRouter();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  // Resolve admin status from the backend once per session. We intentionally
  // don't trust the nickname alone — the server decides and returns a flag.
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    (async () => {
      try {
        const r = await api<{ is_admin: boolean }>("/api/admin/me");
        if (!cancelled) setIsAdmin(Boolean(r.is_admin));
      } catch {
        if (!cancelled) setIsAdmin(false);
      }
    })();
    return () => { cancelled = true; };
  }, [session, setIsAdmin]);

  const endSession = async () => {
    if (!(await attemptNavigation())) return;
    try {
      await api("/api/session/end", { method: "POST" });
    } catch {}
    await setSessionToken(null);
    setSession(null);
    router.push("/");
  };

  const ThemeIcon = !mounted
    ? Laptop
    : theme === "system"
      ? Laptop
      : resolvedTheme === "dark"
        ? Moon
        : Sun;
  const nextTheme = theme === "light" ? "dark" : theme === "dark" ? "system" : "light";

  return (
    <nav className="border-b border-ink-faint bg-paper">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-2 px-3 sm:gap-4 sm:px-4">
        <Link
          href="/game/new"
          rel="nofollow"
          className="flex shrink-0 items-center gap-2"
          aria-label={t("app.title")}
        >
          <BrandMark size={20} />
          <span className="whitespace-nowrap font-serif text-lg font-semibold tracking-tight">
            Inkbaduk
          </span>
          <span aria-hidden className="hidden h-3 w-px bg-ink-faint sm:inline-block" />
          <span className="hidden font-mono text-[10px] uppercase tracking-label text-ink-mute sm:inline">
            {t("nav.volume")}
          </span>
        </Link>

        <div className="ml-auto flex items-center gap-2">
          {session && (
            <>
              <Button asChild size="sm" variant="outline" className="hidden sm:inline-flex">
                <Link href="/game/new">{t("nav.newGame")}</Link>
              </Button>
              <Button asChild size="sm" variant="outline" className="hidden sm:inline-flex">
                <Link href="/daily">{t("nav.daily")}</Link>
              </Button>
              <Button asChild size="sm" variant="outline" className="hidden sm:inline-flex">
                <Link href="/spectate">{t("nav.spectate")}</Link>
              </Button>
              {/* 용어사전·FAQ는 입문자 유입·검색 유입의 핵심 자산이라 푸터에서
                  상단으로 올린다. 앱 셸 정적 export엔 없는 웹 전용 라우트. */}
              {!IS_APP_SHELL && (
                <Button asChild size="sm" variant="outline" className="hidden md:inline-flex">
                  <Link href="/glossary">{t("nav.glossary")}</Link>
                </Button>
              )}
            </>
          )}
          {!session && (
            <>
              {/* 비로그인도 열람 가능한 공개 콘텐츠. 375px에선 CTA 옆에 보조
                  링크가 하나만 들어가므로(브랜드 96 + 토글 88 + 여백을 빼면
                  약 159px, "바로 시작" 76 + "관전" 48 + gap 8 = 132) 관전만
                  남기고 나머지는 sm 이상에서 노출한다. 프로 기보는 관전 허브의
                  프로 탭으로, 일일 챌린지는 콘텐츠 상세의 PlayCta로 도달한다. */}
              <Button asChild size="sm" variant="outline" className="hidden sm:inline-flex">
                <Link href="/daily">{t("nav.daily")}</Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link href="/spectate">{t("nav.spectate")}</Link>
              </Button>
              <Button asChild size="sm" variant="outline" className="hidden sm:inline-flex">
                <Link href="/spectate/pro">{t("spectate.tabPro")}</Link>
              </Button>
              {!IS_APP_SHELL && (
                <Button asChild size="sm" variant="outline" className="hidden md:inline-flex">
                  <Link href="/glossary">{t("nav.glossary")}</Link>
                </Button>
              )}
              {/* 비로그인의 단 하나의 primary 행동 — 랜딩 #start 폼으로 보낸다. */}
              <Button asChild size="sm" className="bg-oxblood text-paper hover:bg-oxblood/90">
                <Link href="/#start">{t("nav.startNow")}</Link>
              </Button>
            </>
          )}

          <button
            onClick={() => switchLocale(locale === "ko" ? "en" : "ko")}
            aria-label={t("nav.toggleLanguage")}
            className="flex h-9 w-9 shrink-0 items-center justify-center border border-ink-faint font-mono text-[10px] font-semibold uppercase tracking-label text-ink-mute hover:bg-paper-deep"
          >
            {locale === "ko" ? "EN" : "KO"}
          </button>

          <button
            onClick={() => setTheme(nextTheme)}
            aria-label={t("nav.toggleTheme")}
            className="flex h-9 w-9 shrink-0 items-center justify-center border border-ink-faint text-ink-mute hover:bg-paper-deep hover:text-ink"
          >
            <ThemeIcon size={16} strokeWidth={1.5} />
          </button>

          {session && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="max-w-[6rem] gap-2 truncate sm:max-w-none">
                  <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-ink" />
                  <span className="truncate">{session.nickname}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild className="sm:hidden">
                  <Link href="/game/new">{t("nav.newGame")}</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild className="sm:hidden">
                  <Link href="/daily">{t("nav.daily")}</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild className="sm:hidden">
                  <Link href="/spectate">{t("nav.spectate")}</Link>
                </DropdownMenuItem>
                {!IS_APP_SHELL && (
                  <>
                    <DropdownMenuItem asChild className="md:hidden">
                      <Link href="/glossary">{t("nav.glossary")}</Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/faq">{t("nav.faq")}</Link>
                    </DropdownMenuItem>
                  </>
                )}
                <DropdownMenuSeparator className="sm:hidden" />
                <DropdownMenuItem asChild>
                  <Link href="/history">{t("nav.history")}</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href="/settings">{t("nav.settings")}</Link>
                </DropdownMenuItem>
                {isAdmin && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem asChild>
                      <Link href="/admin" className="text-oxblood">
                        {t("nav.admin")}
                      </Link>
                    </DropdownMenuItem>
                  </>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={endSession}>{t("session.endSession")}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
    </nav>
  );
}
