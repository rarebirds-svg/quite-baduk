"use client";
// 관리자 통계 페이지 — 핵심 지표 요약 → 일별 추이 → 시간대 → 선호도 → 닉네임 순위.
// 일·시간 버킷은 보는 사람의 브라우저 시간대(tz_offset_min)로 집계한다.
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { api, authFailure, type AuthFailure } from "@/lib/api";
import { useT, useLocale } from "@/lib/i18n";
import { AdminAuthNotice } from "@/components/admin/AdminAuthNotice";
import { useAuthStore } from "@/store/authStore";
import { Hero } from "@/components/editorial/Hero";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatRank } from "@/components/RankPicker";
import {
  BarChart,
  ChartFacts,
  KpiCard,
  Legend,
  NicknameTable,
  Panel,
  ShareList,
  StatsSection,
  StatsSkeleton,
  formatInt,
  shortDate,
  type ChartSeries,
  type KpiDelta,
  type LabeledCount,
  type NicknameRow,
} from "@/components/admin/stats/StatsWidgets";

interface DailyBucket {
  date: string;
  count: number;
}
interface DailyGameBucket {
  date: string;
  started: number;
  finished: number;
}
interface HourlyBucket {
  hour: number;
  count: number;
}
interface AdminStats {
  daily_logins: DailyBucket[];
  daily_games: DailyGameBucket[];
  hourly_activity: HourlyBucket[];
  rank_distribution: LabeledCount[];
  ai_player_picks: LabeledCount[];
  ai_style_picks: LabeledCount[];
  board_size_picks: LabeledCount[];
  handicap_picks: LabeledCount[];
  nickname_summary: NicknameRow[];
  window_days_daily: number;
  window_days_hourly: number;
  prev_logins?: number;
  prev_games_started?: number;
  prev_games_finished?: number;
  tz_offset_min?: number;
}

const REFRESH_SEC = 30;
const DAYS_OPTIONS = [7, 14, 30, 90] as const;
type DaysOption = (typeof DAYS_OPTIONS)[number];

function browserTzOffsetMin(): number {
  return -new Date().getTimezoneOffset();
}

function browserTzName(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function pctDelta(cur: number, prev: number | undefined): number | null {
  if (prev === undefined || prev <= 0) return null;
  return ((cur - prev) / prev) * 100;
}

export default function AdminStatsPage() {
  const t = useT();
  const [locale] = useLocale();
  const router = useRouter();
  const { session } = useAuthStore();
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [authError, setAuthError] = useState<AuthFailure | null>(null);
  const [days, setDays] = useState<DaysOption>(14);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [tzName, setTzName] = useState("UTC");

  useEffect(() => {
    setTzName(browserTzName());
  }, []);

  useEffect(() => {
    if (!session) {
      router.replace("/");
      return;
    }
    let cancelled = false;
    let stopped = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    const poll = async () => {
      if (stopped) return;
      try {
        const s = await api<AdminStats>(
          `/api/admin/stats?days=${days}&tz_offset_min=${browserTzOffsetMin()}`,
        );
        if (cancelled) return;
        setStats(s);
        setUpdatedAt(new Date());
        setAuthError(null);
      } catch (e) {
        if (cancelled) return;
        const failure = authFailure(e);
        if (failure) {
          // Auth won't recover on its own — stop the loop instead of hammering
          // the API with requests that can only ever 401/403.
          setAuthError(failure);
          stopped = true;
          if (timer) clearInterval(timer);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    setLoading(true);
    poll();
    timer = setInterval(poll, REFRESH_SEC * 1000);
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [session, days, router]);

  const header = (
    <div className="space-y-4">
      <Link
        href="/admin"
        className="inline-flex items-center gap-1 font-sans text-xs font-semibold uppercase tracking-label text-accent hover:underline"
      >
        <ArrowLeft size={14} strokeWidth={1.5} aria-hidden />
        {t("admin.backToConsoleShort")}
      </Link>
      <Hero size="compact" title={t("admin.statsHeading")} subtitle={t("admin.statsSubtitle")} />
    </div>
  );

  if (authError) {
    return (
      <div className="space-y-6">
        {header}
        <AdminAuthNotice kind={authError} />
      </div>
    );
  }

  return (
    <div className="space-y-10 pb-12">
      {header}

      {/* 기간 선택 + 갱신 상태 */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <span className="font-sans text-xs font-semibold uppercase tracking-label text-ink-mute">
            {t("admin.statsWindow")}
          </span>
          <ToggleGroup
            type="single"
            value={String(days)}
            onValueChange={(v) => {
              if (v) setDays(Number(v) as DaysOption);
            }}
            aria-label={t("admin.statsWindow")}
          >
            {DAYS_OPTIONS.map((d) => (
              <ToggleGroupItem key={d} value={String(d)} className="px-3 normal-case tracking-normal">
                {t("admin.statsDaysOption", { n: d })}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <div className="flex items-center gap-2 font-sans text-xs text-ink-mute" aria-live="polite">
          <RefreshCw
            size={14}
            strokeWidth={1.5}
            aria-hidden
            className={loading ? "animate-spin text-accent" : "text-ink-soft"}
          />
          <span className="tabular-nums">
            {updatedAt
              ? t("admin.statsUpdated", {
                  time: updatedAt.toLocaleTimeString(locale === "ko" ? "ko-KR" : "en-US", {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  }),
                  n: REFRESH_SEC,
                })
              : t("admin.statsLoading")}
          </span>
          <span className="text-ink-soft">·</span>
          <span>{t("admin.statsTimezone", { tz: tzName })}</span>
        </div>
      </div>

      {!stats ? (
        <StatsSkeleton label={t("admin.statsLoading")} />
      ) : (
        <div className={loading ? "space-y-12 opacity-60 transition-base" : "space-y-12 transition-base"}>
          <StatsBody stats={stats} />
        </div>
      )}
    </div>
  );
}

function StatsBody({ stats }: { stats: AdminStats }) {
  const t = useT();
  const [locale] = useLocale();
  const n = stats.window_days_daily;
  const fmt = (v: number) => formatInt(v, locale);
  const fmtAvg = (v: number) =>
    v.toLocaleString(locale === "ko" ? "ko-KR" : "en-US", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });

  const derived = useMemo(() => {
    const logins = stats.daily_logins.reduce((a, b) => a + b.count, 0);
    const started = stats.daily_games.reduce((a, b) => a + b.started, 0);
    const finished = stats.daily_games.reduce((a, b) => a + b.finished, 0);
    const todayLogins = stats.daily_logins.at(-1)?.count ?? 0;
    const todayGames = stats.daily_games.at(-1)?.started ?? 0;
    const peakLogin = stats.daily_logins.reduce<DailyBucket | null>(
      (best, b) => (b.count > 0 && (!best || b.count > best.count) ? b : best),
      null,
    );
    const peakGame = stats.daily_games.reduce<DailyGameBucket | null>(
      (best, b) => (b.started > 0 && (!best || b.started > best.started) ? b : best),
      null,
    );
    const hourlyTotal = stats.hourly_activity.reduce((a, b) => a + b.count, 0);
    const peakHour = stats.hourly_activity.reduce<HourlyBucket | null>(
      (best, b) => (b.count > 0 && (!best || b.count > best.count) ? b : best),
      null,
    );
    // 활동이 가장 많은 연속 3시간대
    let bestBlock = { start: 0, count: 0 };
    for (let h = 0; h < 24; h++) {
      const c = [0, 1, 2].reduce(
        (acc, k) => acc + (stats.hourly_activity[(h + k) % 24]?.count ?? 0),
        0,
      );
      if (c > bestBlock.count) bestBlock = { start: h, count: c };
    }
    return {
      logins,
      started,
      finished,
      todayLogins,
      todayGames,
      peakLogin,
      peakGame,
      hourlyTotal,
      peakHour,
      bestBlock,
      completion: started > 0 ? (finished / started) * 100 : null,
    };
  }, [stats]);

  const vsLabel = t("admin.statsVsPrev", { n });
  const delta = (cur: number, prev: number | undefined): KpiDelta => {
    const pct = pctDelta(cur, prev);
    return { pct, label: pct === null ? t("admin.statsNoPrev") : vsLabel };
  };

  const todayKey = stats.daily_logins.at(-1)?.date;
  const dateLabel = (key: string) =>
    key === todayKey ? t("admin.statsToday") : shortDate(key);

  const loginSeries: ChartSeries[] = [
    { key: "count", label: t("admin.statsLogins"), tone: "accent" },
  ];
  const gameSeries: ChartSeries[] = [
    { key: "started", label: t("admin.statsStarted"), tone: "ink" },
    { key: "finished", label: t("admin.statsFinished"), tone: "moss" },
  ];
  const hourSeries: ChartSeries[] = [
    { key: "count", label: t("admin.statsLogins"), tone: "accent" },
  ];
  const hh = (h: number) => String(h).padStart(2, "0");
  const lifetime = t("admin.statsLifetime");

  return (
    <>
      {/* 01 핵심 지표 */}
      <StatsSection
        index="01"
        title={t("admin.statsSectionSummary")}
        meta={t("admin.statsLastNDays", { n })}
      >
        <div className="grid grid-cols-2 gap-px border border-ink-faint bg-ink-faint lg:grid-cols-4">
          <KpiCard
            label={t("admin.statsKpiLogins")}
            value={fmt(derived.logins)}
            delta={delta(derived.logins, stats.prev_logins)}
            footnote={t("admin.statsKpiToday", { n: fmt(derived.todayLogins) })}
          />
          <KpiCard
            label={t("admin.statsKpiStarted")}
            value={fmt(derived.started)}
            delta={delta(derived.started, stats.prev_games_started)}
            footnote={t("admin.statsKpiToday", { n: fmt(derived.todayGames) })}
          />
          <KpiCard
            label={t("admin.statsKpiFinished")}
            value={fmt(derived.finished)}
            delta={delta(derived.finished, stats.prev_games_finished)}
            footnote={t("admin.statsKpiPerDay", { n: fmtAvg(derived.finished / n) })}
          />
          <KpiCard
            label={t("admin.statsKpiCompletion")}
            value={derived.completion === null ? "—" : derived.completion.toFixed(0)}
            unit={derived.completion === null ? undefined : "%"}
            footnote={t("admin.statsKpiCompletionHint")}
          />
        </div>
      </StatsSection>

      {/* 02 일별 추이 */}
      <StatsSection
        index="02"
        title={t("admin.statsSectionTrends")}
        meta={t("admin.statsTodayPartialNote")}
      >
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <Panel title={t("admin.statsDailyLogins")} meta={<Legend series={loginSeries} />}>
            <BarChart
              ariaLabel={t("admin.statsDailyLogins")}
              points={stats.daily_logins.map((b) => ({ key: b.date, values: { count: b.count } }))}
              series={loginSeries}
              xLabel={dateLabel}
              partialKey={todayKey}
            />
            <ChartFacts
              facts={[
                { label: t("admin.statsTotal"), value: fmt(derived.logins) },
                { label: t("admin.statsAvgPerDay"), value: fmtAvg(derived.logins / n) },
                {
                  label: t("admin.statsPeakDay"),
                  value: derived.peakLogin
                    ? `${shortDate(derived.peakLogin.date)} · ${fmt(derived.peakLogin.count)}`
                    : "—",
                },
                { label: t("admin.statsToday"), value: fmt(derived.todayLogins) },
              ]}
            />
          </Panel>

          <Panel title={t("admin.statsDailyGames")} meta={<Legend series={gameSeries} />}>
            <BarChart
              ariaLabel={t("admin.statsDailyGames")}
              points={stats.daily_games.map((b) => ({
                key: b.date,
                values: { started: b.started, finished: b.finished },
              }))}
              series={gameSeries}
              xLabel={dateLabel}
              partialKey={todayKey}
              showValues={n <= 7}
            />
            <ChartFacts
              facts={[
                { label: t("admin.statsStarted"), value: fmt(derived.started) },
                { label: t("admin.statsFinished"), value: fmt(derived.finished) },
                {
                  label: t("admin.statsPeakDay"),
                  value: derived.peakGame
                    ? `${shortDate(derived.peakGame.date)} · ${fmt(derived.peakGame.started)}`
                    : "—",
                },
                { label: t("admin.statsToday"), value: fmt(derived.todayGames) },
              ]}
            />
          </Panel>
        </div>
      </StatsSection>

      {/* 03 시간대 */}
      <StatsSection
        index="03"
        title={t("admin.statsHourly")}
        meta={t("admin.statsHourlyWindow", { n: stats.window_days_hourly })}
      >
        <Panel
          title={t("admin.statsHourlyTitle")}
          meta={
            derived.peakHour
              ? t("admin.statsPeakHour", { h: hh(derived.peakHour.hour) })
              : undefined
          }
        >
          <BarChart
            ariaLabel={t("admin.statsHourly")}
            points={stats.hourly_activity.map((b) => ({
              key: String(b.hour),
              values: { count: b.count },
            }))}
            series={hourSeries}
            xLabel={(k) => hh(Number(k))}
            highlightKey={derived.peakHour ? String(derived.peakHour.hour) : undefined}
            heightClass="h-40"
            tickEvery={3}
            showValues={false}
          />
          <ChartFacts
            facts={[
              { label: t("admin.statsTotal"), value: fmt(derived.hourlyTotal) },
              {
                label: t("admin.statsPeakHourLabel"),
                value: derived.peakHour
                  ? `${hh(derived.peakHour.hour)}:00 · ${fmt(derived.peakHour.count)}`
                  : "—",
              },
              {
                label: t("admin.statsBusiestBlock"),
                value:
                  derived.bestBlock.count > 0
                    ? `${hh(derived.bestBlock.start)}–${hh((derived.bestBlock.start + 3) % 24)}`
                    : "—",
              },
              {
                label: t("admin.statsBusiestBlockShare"),
                value:
                  derived.hourlyTotal > 0
                    ? `${((derived.bestBlock.count / derived.hourlyTotal) * 100).toFixed(0)}%`
                    : "—",
              },
            ]}
          />
        </Panel>
      </StatsSection>

      {/* 04 선호도 */}
      <StatsSection index="04" title={t("admin.statsSectionPrefs")} meta={lifetime}>
        <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-2 xl:grid-cols-3">
          <Panel title={t("admin.statsAiPlayers")}>
            <ShareList
              locale={locale}
              emptyLabel={t("admin.statsEmpty")}
              rows={stats.ai_player_picks.map((r) => ({
                ...r,
                label: r.label !== "—" ? t(`game.players.${r.label}.name`) : r.label,
              }))}
            />
          </Panel>
          <Panel title={t("admin.statsAiStyles")}>
            <ShareList
              locale={locale}
              emptyLabel={t("admin.statsEmpty")}
              rows={stats.ai_style_picks.map((r) => ({
                ...r,
                label: r.label !== "—" ? t(`game.aiStyleName.${r.label}`) : r.label,
              }))}
            />
          </Panel>
          <Panel title={t("admin.statsRanks")}>
            <ShareList
              locale={locale}
              emptyLabel={t("admin.statsEmpty")}
              rows={stats.rank_distribution.map((r) => ({
                ...r,
                label: formatRank(r.label, locale),
              }))}
            />
          </Panel>
          <Panel title={t("admin.statsBoards")}>
            <ShareList
              locale={locale}
              emptyLabel={t("admin.statsEmpty")}
              rows={stats.board_size_picks.map((r) => ({
                ...r,
                label: r.label !== "—" ? `${r.label}×${r.label}` : r.label,
              }))}
            />
          </Panel>
          <Panel title={t("admin.statsHandicaps")}>
            <ShareList
              locale={locale}
              emptyLabel={t("admin.statsEmpty")}
              rows={stats.handicap_picks.map((r) => ({
                ...r,
                label:
                  r.label === "0"
                    ? t("game.handicapNone")
                    : r.label === "—"
                      ? r.label
                      : t("game.handicapStones", { n: r.label }),
              }))}
            />
          </Panel>
        </div>
      </StatsSection>

      {/* 05 닉네임 순위 */}
      <StatsSection
        index="05"
        title={t("admin.statsNicknames")}
        meta={`${t("admin.statsTopN", { n: stats.nickname_summary.length })} · ${lifetime}`}
      >
        <NicknameTable
          rows={stats.nickname_summary}
          locale={locale}
          labels={{
            rank: "#",
            nickname: t("admin.colNickname"),
            games: t("admin.colGames"),
            wins: t("admin.statsWins"),
            losses: t("admin.statsLosses"),
            winRate: t("admin.statsWinRate"),
            empty: t("admin.statsEmpty"),
          }}
        />
      </StatsSection>
    </>
  );
}
