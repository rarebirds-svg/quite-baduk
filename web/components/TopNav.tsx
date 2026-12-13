"use client";
// 상단 머리줄 — 로그인 여부와 무관하게 같은 다섯 메뉴(대국·관전·배우기·뉴스·내 기록)와
// 언어·테마 메뉴, 계정 버튼을 둔다. 대국 화면에서는 로고와 나가기만 남긴 얇은 줄이 된다.
import Link from "@/components/LocaleLink";
import { useEffect } from "react";
import { ChevronDown, LogOut } from "lucide-react";
import { useT, useLocalizedHref } from "@/lib/i18n";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { setSessionToken } from "@/lib/sessionToken";
import { useAuthStore } from "@/store/authStore";
import { BrandMark } from "@/components/editorial/BrandMark";
import { Button } from "@/components/ui/button";
import { attemptNavigation } from "@/lib/hooks/useNavigationGuard";
import { useGoogleLinkEnabled } from "@/lib/hooks/useGoogleLink";
import { useChromeMode } from "@/lib/hooks/useChromeMode";
import { LEARN_LINKS, sectionHref } from "@/lib/nav";
import { GOOGLE_START } from "@/components/AccountLink";
import PrefsMenu from "@/components/nav/PrefsMenu";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { useLocaleRouter } from "@/lib/hooks/useLocaleRouter";

const MENU_LINK =
  "relative inline-flex h-14 items-center gap-1 px-1 font-sans text-sm transition-base hover:text-ink focus-visible:outline-none focus-visible:text-accent";

function menuClass(active: boolean) {
  return cn(
    MENU_LINK,
    active
      ? "font-semibold text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-accent"
      : "text-ink-mute",
  );
}

function Brand({ compact = false }: { compact?: boolean }) {
  const t = useT();
  return (
    <Link href="/" className="flex shrink-0 items-center gap-2" aria-label={t("app.title")}>
      <BrandMark size={20} />
      <span
        className={cn(
          "whitespace-nowrap font-serif font-semibold tracking-tight",
          compact ? "text-base" : "text-lg",
        )}
      >
        Inkbaduk
      </span>
    </Link>
  );
}

export default function TopNav() {
  const t = useT();
  const href = useLocalizedHref();
  const { session, setSession, isAdmin, setIsAdmin } = useAuthStore();
  const router = useLocaleRouter();
  const googleEnabled = useGoogleLinkEnabled();
  const { mode, section } = useChromeMode();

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

  // 대국 중 집중 화면 — 판에 높이를 돌려주기 위해 얇은 줄에 로고와 나가기만 둔다.
  // 진행 중인 대국에서 나가기를 누르면 화면의 이탈 확인 창이 먼저 뜬다.
  if (mode === "focus") {
    return (
      <nav aria-label={t("nav.mainLabel")} className="border-b border-ink-faint bg-paper">
        <div className="mx-auto flex h-11 max-w-7xl items-center gap-2 px-3 sm:px-4">
          <Brand compact />
          <div className="ml-auto flex items-center gap-1">
            <PrefsMenu />
            <Button asChild variant="ghost" size="sm" className="gap-1.5 text-ink-mute hover:text-ink">
              <Link href="/">
                <LogOut size={16} strokeWidth={1.5} aria-hidden />
                {t("nav.exit")}
              </Link>
            </Button>
          </div>
        </div>
      </nav>
    );
  }

  const hasSession = Boolean(session);

  return (
    <nav aria-label={t("nav.mainLabel")} className="border-b border-ink-faint bg-paper">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-2 px-3 sm:gap-4 sm:px-4">
        <Brand />

        {/* 모바일에서는 같은 항목이 하단 탭으로 나온다. */}
        <ul className="ml-4 hidden items-center gap-5 md:flex">
          <li>
            <Link
              href={sectionHref("play", hasSession)}
              aria-current={section === "play" ? "page" : undefined}
              className={menuClass(section === "play")}
            >
              {t("nav.play")}
            </Link>
          </li>
          <li>
            <Link
              href={sectionHref("watch", hasSession)}
              aria-current={section === "watch" ? "page" : undefined}
              className={menuClass(section === "watch")}
            >
              {t("nav.watch")}
            </Link>
          </li>
          <li>
            {LEARN_LINKS.length === 1 ? (
              <Link
                href={LEARN_LINKS[0].href}
                aria-current={section === "learn" ? "page" : undefined}
                className={menuClass(section === "learn")}
              >
                {t("nav.learn")}
              </Link>
            ) : (
              <DropdownMenu>
                <DropdownMenuTrigger className={menuClass(section === "learn")}>
                  {t("nav.learn")}
                  <ChevronDown size={16} strokeWidth={1.5} aria-hidden />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" sideOffset={0} className="min-w-[10rem]">
                  {LEARN_LINKS.map((l) => (
                    <DropdownMenuItem key={l.href} asChild>
                      <Link href={l.href}>{t(l.key)}</Link>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </li>
          <li>
            <Link
              href={sectionHref("news", hasSession)}
              aria-current={section === "news" ? "page" : undefined}
              className={menuClass(section === "news")}
            >
              {t("nav.news")}
            </Link>
          </li>
          <li>
            <Link
              href={sectionHref("records", hasSession)}
              aria-current={section === "records" ? "page" : undefined}
              className={menuClass(section === "records")}
            >
              {t("nav.myGames")}
            </Link>
          </li>
        </ul>

        <div className="ml-auto flex items-center gap-1 sm:gap-2">
          <PrefsMenu />

          {!session && !googleEnabled && (
            <Button asChild size="sm">
              <Link href="/#start">{t("nav.startNow")}</Link>
            </Button>
          )}
          {/* 구글 이어하기가 켜진 서버에서는 시작 방법 두 가지를 한 버튼에 묶는다. */}
          {!session && googleEnabled && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" className="gap-1">
                  {t("nav.startNow")}
                  <ChevronDown size={16} strokeWidth={1.5} aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-[11rem]">
                <DropdownMenuItem asChild>
                  <Link href="/#start">{t("nav.startNickname")}</Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a href={`${GOOGLE_START}?next=${encodeURIComponent(href("/history"))}`}>
                    {t("nav.continueGoogle")}
                  </a>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {session && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="max-w-[8rem] gap-2 sm:max-w-none">
                  <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-accent" />
                  <span className="truncate">{session.nickname}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild>
                  <Link href="/settings">{t("nav.settings")}</Link>
                </DropdownMenuItem>
                {isAdmin && (
                  <DropdownMenuItem asChild>
                    <Link href="/admin" className="text-accent">
                      {t("nav.admin")}
                    </Link>
                  </DropdownMenuItem>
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
