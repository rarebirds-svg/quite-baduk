"use client";
// 모바일 하단 탭 — 상단 메뉴와 같은 다섯 항목(대국·관전·배우기·뉴스·내 기록).
// 대국·관전·복기 화면에서는 판 아래 조작부를 가리지 않도록 숨긴다.
import { BookOpen, CircleDot, Eye, ListOrdered, Newspaper, type LucideIcon } from "lucide-react";
import Link from "@/components/LocaleLink";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { LEARN_LINKS, sectionHref, type NavSection } from "@/lib/nav";
import { useChromeMode } from "@/lib/hooks/useChromeMode";
import { useAuthStore } from "@/store/authStore";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";

const TAB =
  "flex h-14 w-full flex-col items-center justify-center gap-1 font-sans text-[11px] transition-base focus-visible:outline-none focus-visible:bg-paper-deep";

function tabClass(active: boolean) {
  return cn(TAB, active ? "font-semibold text-accent" : "text-ink-mute");
}

function TabBody({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <>
      <Icon size={20} strokeWidth={1.5} aria-hidden />
      <span>{label}</span>
    </>
  );
}

export default function MobileTabBar() {
  const t = useT();
  const { mode, section } = useChromeMode();
  const hasSession = useAuthStore((s) => Boolean(s.session));
  if (mode !== "default") return null;

  const current = (s: NavSection) => (section === s ? "page" : undefined);

  return (
    <>
      {/* 고정된 탭이 바닥글 끝을 가리지 않도록 같은 높이만큼 비운다. */}
      <div aria-hidden className="h-[calc(3.5rem+env(safe-area-inset-bottom))] md:hidden" />
      <nav
        aria-label={t("nav.tabsLabel")}
        className="fixed inset-x-0 bottom-0 z-40 border-t border-ink-faint bg-paper pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <ul className="mx-auto grid max-w-md grid-cols-5">
          <li>
            <Link
              href={sectionHref("play", hasSession)}
              aria-current={current("play")}
              className={tabClass(section === "play")}
            >
              <TabBody icon={CircleDot} label={t("nav.play")} />
            </Link>
          </li>
          <li>
            <Link
              href={sectionHref("watch", hasSession)}
              aria-current={current("watch")}
              className={tabClass(section === "watch")}
            >
              <TabBody icon={Eye} label={t("nav.watch")} />
            </Link>
          </li>
          <li>
            {LEARN_LINKS.length === 1 ? (
              <Link
                href={LEARN_LINKS[0].href}
                aria-current={current("learn")}
                className={tabClass(section === "learn")}
              >
                <TabBody icon={BookOpen} label={t("nav.learn")} />
              </Link>
            ) : (
              <DropdownMenu>
                <DropdownMenuTrigger className={tabClass(section === "learn")}>
                  <TabBody icon={BookOpen} label={t("nav.learn")} />
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="center" className="min-w-[10rem]">
                  {LEARN_LINKS.map((l) => (
                    <DropdownMenuItem key={l.href} asChild className="py-3">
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
              aria-current={current("news")}
              className={tabClass(section === "news")}
            >
              <TabBody icon={Newspaper} label={t("nav.news")} />
            </Link>
          </li>
          <li>
            <Link
              href={sectionHref("records", hasSession)}
              aria-current={current("records")}
              className={tabClass(section === "records")}
            >
              <TabBody icon={ListOrdered} label={t("nav.myGames")} />
            </Link>
          </li>
        </ul>
      </nav>
    </>
  );
}
