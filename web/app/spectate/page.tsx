"use client";
// 관전 목록 — 잉크바둑 대국과 프로 기보를 탭으로 나눠 보여주는 페이지.
import { Suspense, useEffect, useState } from "react";
import Link from "@/components/LocaleLink";
import { useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { useT, useLocale } from "@/lib/i18n";
import { Hero } from "@/components/editorial/Hero";
import { RuleDivider } from "@/components/editorial/RuleDivider";
import { formatRank } from "@/components/RankPicker";
import { PLAYER_COUNTRY, type PlayerId } from "@/components/PlayerPicker";
import { CountryFlag } from "@/components/CountryFlag";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import { ProGameList } from "@/components/ProGameList";
import { spectateWatchHref } from "@/lib/routes";
import { formatGameResult } from "@/lib/formatResult";
import { EmptyState } from "@/components/editorial/EmptyState";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/store/authStore";
import { sectionHref } from "@/lib/nav";
import { cn } from "@/lib/cn";

interface SpectateRow {
  id: number;
  user_nickname: string | null;
  user_rank: string | null;
  user_country: string | null;
  user_color?: "black" | "white";
  ai_player: string | null;
  ai_rank: string;
  ai_style: string;
  board_size: number;
  handicap: number;
  status: string;
  result: string | null;
  move_count: number;
  started_at: string;
  finished_at: string | null;
  is_live: boolean;
}

const REFRESH_SEC = 10;

function fmtTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return iso;
  }
}

export default function SpectateListPage() {
  // useSearchParams는 Suspense 경계를 요구한다 — 없으면 라우트 전체가
  // 클라이언트 렌더로 강등된다.
  return (
    <Suspense fallback={<p className="text-sm text-ink-soft">…</p>}>
      <SpectateListContent />
    </Suspense>
  );
}

function SpectateListContent() {
  const t = useT();
  const [locale] = useLocale();
  const searchParams = useSearchParams();
  // 프로 기보 재생 화면에서 ?tab=pro로 돌아오면 프로 탭을 펼친다.
  const initialTab = searchParams.get("tab") === "pro" ? "pro" : "inkbaduk";
  const [rows, setRows] = useState<SpectateRow[] | null>(null);
  const hasSession = useAuthStore((st) => Boolean(st.session));

  // 관전은 읽기 전용이라 세션이 없어도 그대로 폴링한다.
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const data = await api<{ rows: SpectateRow[] }>("/api/spectate");
        if (!cancelled) setRows(data.rows);
      } catch {
        // 일시적 실패는 다음 폴링에서 회복한다.
      }
    };
    poll();
    const id = setInterval(poll, REFRESH_SEC * 1000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  const live = rows?.filter((r) => r.is_live) ?? [];
  const ended = rows?.filter((r) => !r.is_live) ?? [];

  return (
    <div className="space-y-6">
      <Hero title={t("spectate.heading")} subtitle={t("spectate.subtitle")} />

      <Tabs defaultValue={initialTab}>
        <TabsList>
          <TabsTrigger value="inkbaduk">
            {t("spectate.tabInkbaduk")}
          </TabsTrigger>
          <TabsTrigger value="pro">{t("spectate.tabPro")}</TabsTrigger>
        </TabsList>

        <TabsContent value="inkbaduk" className="space-y-6 pt-4">
          {rows === null ? (
            <p className="text-sm text-ink-soft">…</p>
          ) : rows.length === 0 ? (
            <EmptyState
              className="rounded-sm"
              title={t("spectate.empty")}
              description={t("spectate.emptyHint")}
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Button asChild variant="outline">
                    <Link href="/spectate/pro">{t("spectate.emptyPro")}</Link>
                  </Button>
                  <Button asChild>
                    <Link href={sectionHref("play", hasSession)}>{t("spectate.emptyPlay")}</Link>
                  </Button>
                </div>
              }
            />
          ) : (
            <>
              <section>
                <h2 className="font-serif text-xl mb-3 flex items-baseline gap-2">
                  {t("spectate.liveSection")}
                  <span className="font-mono text-xs text-ink-soft tabular-nums">
                    {live.length}
                  </span>
                </h2>
                {live.length === 0 ? (
                  <p className="text-xs text-ink-soft font-sans">
                    {t("spectate.noLive")}{" "}
                    <Link href="/spectate/pro" className="text-accent underline-offset-4 hover:underline">
                      {t("spectate.emptyPro")}
                    </Link>
                  </p>
                ) : (
                  <SpectateGrid rows={live} locale={locale} t={t} live />
                )}
              </section>

              <RuleDivider weight="faint" />

              <section>
                <h2 className="font-serif text-xl mb-3 flex items-baseline gap-2">
                  {t("spectate.endedSection")}
                  <span className="font-mono text-xs text-ink-soft tabular-nums">
                    {ended.length}
                  </span>
                </h2>
                {ended.length === 0 ? (
                  <p className="text-xs text-ink-soft font-sans">
                    {t("spectate.noEnded")}
                  </p>
                ) : (
                  <SpectateGrid rows={ended} locale={locale} t={t} live={false} />
                )}
              </section>
            </>
          )}
        </TabsContent>

        <TabsContent value="pro" className="pt-4">
          <ProGameList />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function SpectateGrid({
  rows,
  locale,
  t,
  live,
}: {
  rows: SpectateRow[];
  locale: "ko" | "en";
  t: (key: string) => string;
  live: boolean;
}) {
  return (
    <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
      {rows.map((r) => {
        const userRank = r.user_rank ? formatRank(r.user_rank, locale) : null;
        const user = {
          name: r.user_nickname ?? "—",
          rank: userRank,
          country: r.user_country ?? "KR",
        };
        // AI 쪽은 "이름 (급수 · 기풍)" 한 형식으로 적는다 — 기풍 기사가 있으면 "이창호 (5급 · 실리형)",
        // 없으면 대국 화면과 같이 "KataGo (3단 · 균형형)".
        const aiStyle = r.ai_style ? t(`game.aiStyleName.${r.ai_style}`) : null;
        const aiRank = formatRank(r.ai_rank, locale);
        const ai = {
          name: r.ai_player ? t(`game.players.${r.ai_player}.name`) : "KataGo",
          rank: [aiRank, aiStyle].filter(Boolean).join(" · ") || null,
          country: r.ai_player ? PLAYER_COUNTRY[r.ai_player as PlayerId] : null,
        };
        // 흑을 앞에, 백을 뒤에 둔다. 색 정보가 없는 응답(구버전 API)이면 돌 표시 없이 사용자 먼저.
        const sides = [
          { ...(r.user_color === "white" ? ai : user), stone: r.user_color ? ("black" as const) : null },
          { ...(r.user_color === "white" ? user : ai), stone: r.user_color ? ("white" as const) : null },
        ];
        return (
          <li key={r.id}>
            <Link
              href={spectateWatchHref(r.id)}
              className="block rounded-sm border border-ink-faint p-3 hover:bg-paper-deep transition-base"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 font-sans text-sm text-ink">
                  {sides.map((side, i) => (
                    <span key={i} className="inline-flex min-w-0 items-center gap-1.5">
                      {i === 1 && <span className="mr-0.5 text-ink-soft">vs</span>}
                      {side.stone && (
                        <>
                          <span
                            aria-hidden
                            className={cn(
                              "h-3 w-3 shrink-0 rounded-full border border-ink",
                              side.stone === "black" ? "bg-stone-black" : "bg-stone-white",
                            )}
                          />
                          <span className="sr-only">
                            {t(side.stone === "black" ? "game.colorBlack" : "game.colorWhite")}
                          </span>
                        </>
                      )}
                      <CountryFlag code={side.country} />
                      <span className="truncate">
                        {side.name}
                        {side.rank && <span className="text-xs text-ink-soft"> ({side.rank})</span>}
                      </span>
                    </span>
                  ))}
                </span>
                {live ? (
                  <span className="inline-flex items-center gap-1 font-sans text-[11px] tracking-label text-moss shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-moss" aria-hidden />
                    {t("spectate.liveBadge")}
                  </span>
                ) : (
                  <span className="font-sans text-xs text-ink-soft shrink-0">
                    {r.result ? formatGameResult(r.result, locale) : "—"}
                  </span>
                )}
              </div>
              <div className="mt-1 font-mono text-[11px] text-ink-soft tabular-nums flex gap-3">
                <span>{r.board_size}×{r.board_size}</span>
                <span>{r.move_count}{t("spectate.movesSuffix")}</span>
                <span>{fmtTime(r.started_at)}</span>
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
