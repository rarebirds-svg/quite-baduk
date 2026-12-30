"use client";
// 관리자 통계 화면(/admin/stats) 전용 위젯 — 핵심 지표 카드, 일별 막대 차트,
// 시간대 차트, 비율 막대 목록, 닉네임 순위 표. 외부 차트 라이브러리 없이
// 토큰 색상과 Tailwind 클래스만으로 그린다.
import * as React from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { cn } from "@/lib/cn";

// ── 공용 타입 ─────────────────────────────────────────────────────────────

export interface LabeledCount {
  label: string;
  count: number;
}

export interface NicknameRow {
  nickname: string;
  games: number;
  wins: number;
  losses: number;
  decisive: number;
  win_rate: number;
}

export type SeriesTone = "accent" | "moss" | "ink";

const TONE_BAR: Record<SeriesTone, string> = {
  accent: "bg-accent",
  moss: "bg-moss",
  ink: "bg-ink-mute",
};

const TONE_TEXT: Record<SeriesTone, string> = {
  accent: "text-accent",
  moss: "text-moss",
  ink: "text-ink-mute",
};

// ── 숫자 도우미 ───────────────────────────────────────────────────────────

export function formatInt(n: number, locale = "ko"): string {
  return n.toLocaleString(locale === "ko" ? "ko-KR" : "en-US");
}

/** 축 최댓값을 1·2·5×10ⁿ 단위로 올려 눈금이 깔끔하게 떨어지도록 한다. */
export function niceCeil(n: number): number {
  if (n <= 4) return Math.max(1, Math.ceil(n));
  const exp = Math.pow(10, Math.floor(Math.log10(n)));
  for (const step of [1, 2, 3, 4, 5, 6, 8, 10]) {
    const v = step * exp;
    // 중간 눈금(v/2)이 정수로 떨어지도록 홀수 최댓값은 한 칸 올린다.
    if (v >= n) return v % 2 === 1 ? v + 1 : v;
  }
  return 10 * exp;
}

/** "2026-12-08" → "12/8" */
export function shortDate(iso: string): string {
  const [, m, d] = iso.split("-");
  return `${Number(m)}/${Number(d)}`;
}

// ── 섹션 머리 ─────────────────────────────────────────────────────────────

export function StatsSection({
  index,
  title,
  meta,
  children,
  className,
}: {
  index: string;
  title: string;
  meta?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const id = React.useId();
  return (
    <section aria-labelledby={id} className={cn("space-y-4", className)}>
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-ink pb-2">
        <h2 id={id} className="flex items-baseline gap-3">
          <span className="font-mono text-xs tabular-nums text-accent">{index}</span>
          <span className="font-serif text-2xl font-semibold tracking-tight">{title}</span>
        </h2>
        {meta && <div className="font-sans text-xs text-ink-mute">{meta}</div>}
      </header>
      {children}
    </section>
  );
}

export function Panel({
  title,
  meta,
  children,
  className,
}: {
  title: string;
  meta?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("border border-ink-faint bg-paper", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-ink-faint bg-paper-deep px-4 py-2.5">
        <h3 className="font-sans text-sm font-semibold text-ink">{title}</h3>
        {meta && <div className="font-sans text-xs text-ink-mute">{meta}</div>}
      </div>
      <div className="p-4">{children}</div>
    </div>
  );
}

// ── 핵심 지표 카드 ────────────────────────────────────────────────────────

export interface KpiDelta {
  /** 직전 기간 대비 증감률(%) — 직전 기간 값이 0이면 null */
  pct: number | null;
  label: string;
}

export function KpiCard({
  label,
  value,
  unit,
  delta,
  footnote,
}: {
  label: string;
  value: string;
  unit?: string;
  delta?: KpiDelta;
  footnote?: string;
}) {
  return (
    <div className="flex flex-col gap-2 bg-paper p-4 sm:p-5">
      <div className="font-sans text-xs font-semibold uppercase tracking-label text-ink-mute">
        {label}
      </div>
      <div className="flex items-baseline gap-1">
        <span className="font-mono text-3xl font-medium leading-none tracking-tight tabular-nums text-ink sm:text-4xl">
          {value}
        </span>
        {unit && <span className="font-mono text-sm text-ink-mute">{unit}</span>}
      </div>
      {delta && <DeltaBadge delta={delta} />}
      {footnote && (
        <div className="font-sans text-xs tabular-nums text-ink-mute">{footnote}</div>
      )}
    </div>
  );
}

function DeltaBadge({ delta }: { delta: KpiDelta }) {
  if (delta.pct === null) {
    return <div className="font-sans text-xs text-ink-soft">{delta.label}</div>;
  }
  const rounded = Math.round(delta.pct);
  const tone =
    rounded > 0 ? "text-moss" : rounded < 0 ? "text-accent" : "text-ink-mute";
  const Icon = rounded > 0 ? ArrowUpRight : rounded < 0 ? ArrowDownRight : Minus;
  return (
    <div className="flex flex-wrap items-center gap-1 font-sans text-xs">
      <span className={cn("inline-flex items-center gap-0.5 font-mono tabular-nums", tone)}>
        <Icon size={14} strokeWidth={1.5} aria-hidden />
        {rounded > 0 ? "+" : ""}
        {rounded}%
      </span>
      <span className="text-ink-mute">{delta.label}</span>
    </div>
  );
}

// ── 일별 막대 차트 ────────────────────────────────────────────────────────

export interface ChartSeries {
  key: string;
  label: string;
  tone: SeriesTone;
}

export interface ChartPoint {
  /** ISO 날짜 또는 축 라벨 */
  key: string;
  values: Record<string, number>;
}

/**
 * 막대 차트. 세로 눈금(0·중간·최댓값)과 격자선, 간격을 둔 x축 라벨을
 * 그린다. 막대가 적으면 값 라벨을 막대 위에 표시한다.
 */
export function BarChart({
  points,
  series,
  xLabel,
  highlightKey,
  partialKey,
  ariaLabel,
  heightClass = "h-48",
  tickEvery,
  showValues,
}: {
  points: ChartPoint[];
  series: ChartSeries[];
  xLabel: (key: string, index: number) => string;
  /** 강조할 막대(예: 피크 시간) */
  highlightKey?: string;
  /** 아직 집계 중인 막대(예: 오늘) — 옅게 표시 */
  partialKey?: string;
  ariaLabel: string;
  heightClass?: string;
  tickEvery?: number;
  showValues?: boolean;
}) {
  const rawMax = Math.max(
    0,
    ...points.flatMap((p) => series.map((s) => p.values[s.key] ?? 0)),
  );
  const max = niceCeil(rawMax);
  const ticks = [max, max / 2, 0];
  const n = points.length;
  const every = tickEvery ?? (n <= 8 ? 1 : n <= 16 ? 2 : n <= 31 ? 5 : 15);
  const valuesOn = showValues ?? n <= 14;

  return (
    <figure aria-label={ariaLabel} className="w-full">
      <div className="flex gap-2">
        {/* y축 */}
        <div
          className={cn(
            "flex shrink-0 flex-col justify-between text-right font-mono text-[10px] leading-none tabular-nums text-ink-soft",
            heightClass,
          )}
          aria-hidden
        >
          {ticks.map((v, i) => (
            <span key={i}>
              {Number.isInteger(v) ? formatInt(v) : v.toFixed(1)}
            </span>
          ))}
        </div>

        <div className="relative min-w-0 flex-1">
          {/* 격자선 */}
          <div
            className={cn("pointer-events-none absolute inset-x-0 top-0 flex flex-col justify-between", heightClass)}
            aria-hidden
          >
            <div className="border-t border-dashed border-ink-faint/50" />
            <div className="border-t border-dashed border-ink-faint/50" />
            <div className="border-t border-ink-faint" />
          </div>

          {/* 막대 */}
          <div className={cn("relative flex items-end gap-[2px] sm:gap-1", heightClass)}>
            {points.map((p, i) => {
              const isHighlight = p.key === highlightKey;
              const isPartial = p.key === partialKey;
              const title = [
                xLabel(p.key, i),
                ...series.map((s) => `${s.label} ${formatInt(p.values[s.key] ?? 0)}`),
              ].join(" · ");
              return (
                <div
                  key={p.key}
                  className="group flex h-full min-w-0 flex-1 items-end justify-center gap-px"
                  title={title}
                >
                  {series.map((s) => {
                    const v = p.values[s.key] ?? 0;
                    const pct = max > 0 ? (v / max) * 100 : 0;
                    return (
                      <div
                        key={s.key}
                        className="relative flex h-full min-w-0 flex-1 flex-col justify-end"
                      >
                        {valuesOn && v > 0 && (
                          <span
                            className={cn(
                              "mb-0.5 hidden text-center font-mono text-[10px] leading-none tabular-nums sm:block",
                              series.length > 1 ? TONE_TEXT[s.tone] : "text-ink-mute",
                            )}
                          >
                            {formatInt(v)}
                          </span>
                        )}
                        <div
                          className={cn(
                            "w-full transition-base",
                            TONE_BAR[s.tone],
                            isPartial
                              ? "opacity-40"
                              : isHighlight
                                ? "opacity-100"
                                : highlightKey
                                  ? "opacity-50 group-hover:opacity-80"
                                  : "opacity-80 group-hover:opacity-100",
                          )}
                          style={{ height: `${pct}%`, minHeight: v > 0 ? 2 : 0 }}
                        />
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>

          {/* x축 라벨 */}
          <div className="mt-1.5 flex gap-[2px] sm:gap-1" aria-hidden>
            {points.map((p, i) => {
              const isLast = i === n - 1;
              const show = i % every === 0 || isLast;
              // 마지막 라벨과 간격이 너무 좁은 직전 눈금은 생략
              const crowded = !isLast && n - 1 - i < every;
              // 좁은 화면에서는 눈금을 하나 걸러 표시
              const mobileHidden = !isLast && (i / every) % 2 === 1;
              return (
                <div
                  key={p.key}
                  className={cn(
                    "min-w-0 flex-1 overflow-visible whitespace-nowrap text-center font-mono text-[10px] tabular-nums",
                    mobileHidden && "invisible sm:visible",
                    p.key === partialKey || p.key === highlightKey ? "text-ink" : "text-ink-soft",
                  )}
                >
                  {show && !crowded ? xLabel(p.key, i) : ""}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <ChartDataTable points={points} series={series} xLabel={xLabel} caption={ariaLabel} />
    </figure>
  );
}

/** 스크린리더용 데이터 표 — 시각적으로는 숨긴다. */
function ChartDataTable({
  points,
  series,
  xLabel,
  caption,
}: {
  points: ChartPoint[];
  series: ChartSeries[];
  xLabel: (key: string, index: number) => string;
  caption: string;
}) {
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th scope="col" />
          {series.map((s) => (
            <th key={s.key} scope="col">
              {s.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {points.map((p, i) => (
          <tr key={p.key}>
            <th scope="row">{xLabel(p.key, i)}</th>
            {series.map((s) => (
              <td key={s.key}>{formatInt(p.values[s.key] ?? 0)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Legend({ series }: { series: ChartSeries[] }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      {series.map((s) => (
        <span key={s.key} className="inline-flex items-center gap-1.5">
          <span className={cn("inline-block h-2.5 w-2.5", TONE_BAR[s.tone])} aria-hidden />
          <span className="text-ink-mute">{s.label}</span>
        </span>
      ))}
    </span>
  );
}

/** 차트 아래 한 줄 요약(합계·평균·최다일 등). */
export function ChartFacts({ facts }: { facts: { label: string; value: string }[] }) {
  return (
    <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-ink-faint pt-3 sm:grid-cols-4">
      {facts.map((f) => (
        <div key={f.label} className="min-w-0">
          <dt className="font-sans text-[11px] uppercase tracking-label text-ink-soft">
            {f.label}
          </dt>
          <dd className="truncate font-mono text-sm tabular-nums text-ink">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

// ── 비율 막대 목록 ────────────────────────────────────────────────────────

export function ShareList({
  rows,
  locale,
  emptyLabel,
}: {
  rows: LabeledCount[];
  locale: string;
  emptyLabel: string;
}) {
  if (rows.length === 0) {
    return <p className="py-4 text-center font-sans text-sm text-ink-soft">{emptyLabel}</p>;
  }
  const total = rows.reduce((acc, r) => acc + r.count, 0);
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <ol className="space-y-2.5">
      {rows.map((r, i) => {
        const share = total > 0 ? (r.count / total) * 100 : 0;
        return (
          <li key={`${r.label}-${i}`} className="space-y-1">
            <div className="flex items-baseline justify-between gap-3 font-sans text-sm">
              <span className="min-w-0 truncate text-ink" title={r.label}>
                {r.label}
              </span>
              <span className="shrink-0 font-mono text-xs tabular-nums">
                <span className="text-ink">{formatInt(r.count, locale)}</span>
                <span className="ml-2 inline-block w-12 text-right text-ink-mute">
                  {share.toFixed(share < 10 ? 1 : 0)}%
                </span>
              </span>
            </div>
            <div className="h-1.5 bg-paper-deep" aria-hidden>
              <div
                className={cn("h-full", i === 0 ? "bg-accent" : "bg-accent/50")}
                style={{ width: `${(r.count / max) * 100}%` }}
              />
            </div>
          </li>
        );
      })}
    </ol>
  );
}

// ── 닉네임 순위 표 ────────────────────────────────────────────────────────

export function NicknameTable({
  rows,
  locale,
  labels,
}: {
  rows: NicknameRow[];
  locale: string;
  labels: {
    rank: string;
    nickname: string;
    games: string;
    wins: string;
    losses: string;
    winRate: string;
    empty: string;
  };
}) {
  if (rows.length === 0) {
    return <p className="py-4 text-center font-sans text-sm text-ink-soft">{labels.empty}</p>;
  }
  const th =
    "px-3 py-2 font-sans text-[11px] font-semibold uppercase tracking-label text-ink-mute";
  return (
    <div className="-mx-4 overflow-x-auto sm:mx-0">
      <table className="w-full min-w-[520px] border-collapse font-sans text-sm">
        <thead>
          <tr className="border-b border-ink">
            <th scope="col" className={cn(th, "w-10 text-right")}>
              {labels.rank}
            </th>
            <th
              scope="col"
              className={cn(th, "sticky left-0 z-10 bg-paper text-left")}
            >
              {labels.nickname}
            </th>
            <th scope="col" className={cn(th, "text-right")}>
              {labels.games}
            </th>
            <th scope="col" className={cn(th, "text-right")}>
              {labels.wins}
            </th>
            <th scope="col" className={cn(th, "text-right")}>
              {labels.losses}
            </th>
            <th scope="col" className={cn(th, "w-40 text-left")}>
              {labels.winRate}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr
              key={r.nickname}
              className="border-b border-ink-faint/60 transition-base hover:bg-paper-deep"
            >
              <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-ink-soft">
                {i + 1}
              </td>
              <th
                scope="row"
                className="sticky left-0 z-10 max-w-[12rem] truncate bg-paper px-3 py-2.5 text-left font-medium text-ink"
                title={r.nickname}
              >
                {r.nickname}
              </th>
              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-ink">
                {formatInt(r.games, locale)}
              </td>
              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-moss">
                {formatInt(r.wins, locale)}
              </td>
              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-accent">
                {formatInt(r.losses, locale)}
              </td>
              <td className="px-3 py-2.5">
                {r.decisive > 0 ? (
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 w-20 bg-accent/30" aria-hidden>
                      <div
                        className="h-full bg-moss"
                        style={{ width: `${r.win_rate * 100}%` }}
                      />
                    </div>
                    <span className="font-mono text-xs tabular-nums text-ink">
                      {(r.win_rate * 100).toFixed(0)}%
                    </span>
                  </div>
                ) : (
                  <span className="font-mono text-xs text-ink-soft">—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── 로딩 자리표시 ─────────────────────────────────────────────────────────

export function StatsSkeleton({ label }: { label: string }) {
  return (
    <div className="space-y-6" aria-busy="true" aria-label={label}>
      <div className="grid grid-cols-2 gap-px border border-ink-faint bg-ink-faint lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-28 animate-pulse bg-paper" />
        ))}
      </div>
      <div className="h-64 animate-pulse border border-ink-faint bg-paper-deep" />
    </div>
  );
}
