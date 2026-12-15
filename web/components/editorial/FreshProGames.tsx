"use client";
// 홈 "새로 들어온 기보" — 최근 수집된 프로 기보 중 서버가 고른 3건을 카드로 보여 준다.
import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import Link from "@/components/LocaleLink";
import { RuleDivider } from "@/components/editorial/RuleDivider";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useT, useLocale } from "@/lib/i18n";
import { formatGameResult } from "@/lib/formatResult";
import { formatProEvent } from "@/lib/proEvent";
import { localizePlayer, localizeRank } from "@/lib/proLocale";
import { proGameHref } from "@/lib/routes";

export interface FreshProRow {
  id: number;
  black_player: string;
  white_player: string;
  black_rank: string | null;
  white_rank: string | null;
  event: string | null;
  round: string | null;
  game_date: string | null;
  result: string | null;
  move_count: number;
}

export interface FreshProResponse {
  rows: FreshProRow[];
  updated_at: string | null;
}

/** 적재 시각(UTC ISO)을 보는 사람의 시간대 기준 YYYY-MM-DD로. 읽을 수 없으면 빈 문자열. */
export function formatAddedDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function Side({
  stone,
  name,
  rank,
  label,
}: {
  stone: "black" | "white";
  name: string;
  rank: string;
  label: string;
}) {
  return (
    <span className="flex min-w-0 items-center gap-2 font-sans text-sm text-ink">
      <span
        aria-hidden
        className={cn(
          "h-3 w-3 shrink-0 rounded-full border border-ink",
          stone === "black" ? "bg-stone-black" : "bg-stone-white",
        )}
      />
      <span className="sr-only">{label}</span>
      <span className="truncate">{name}</span>
      {rank && <span className="shrink-0 text-xs text-ink-soft">{rank}</span>}
    </span>
  );
}

export function FreshProGames({ className = "" }: { className?: string }) {
  const t = useT();
  const [locale] = useLocale();
  const [data, setData] = useState<FreshProResponse | null>(null);
  useEffect(() => {
    let cancelled = false;
    api<FreshProResponse>("/api/spectate/pro/fresh?limit=3")
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch(() => {
        // 추천은 부가 요소 — 실패하면 조용히 숨긴다.
      });
    return () => {
      cancelled = true;
    };
  }, []);
  if (!data || data.rows.length === 0) return null;

  const added = formatAddedDate(data.updated_at);

  return (
    <section className={className} aria-labelledby="fresh-pro-heading">
      <RuleDivider weight="faint" />
      <div className="mt-8 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex flex-col gap-2">
          <p className="font-sans text-xs font-semibold tracking-widest text-accent">
            {t("home.freshPro.eyebrow")}
          </p>
          <h2 id="fresh-pro-heading" className="font-serif text-2xl leading-snug text-ink">
            {t("home.freshPro.title")}
          </h2>
          <p className="font-sans text-sm leading-relaxed text-ink-mute">
            {t("home.freshPro.hint")}
          </p>
        </div>
        <Link
          href="/spectate/pro"
          className="inline-flex items-center gap-1 font-sans text-xs font-semibold text-accent underline-offset-4 hover:underline"
        >
          {t("home.freshPro.more")}
          <ArrowRight size={16} strokeWidth={1.5} aria-hidden />
        </Link>
      </div>
      <ul className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-3">
        {data.rows.map((r) => {
          const event = formatProEvent(r.event, r.round, locale);
          return (
            <li key={r.id}>
              <Link
                href={proGameHref(r.id)}
                className="flex h-full flex-col gap-3 rounded-sm border border-ink-faint p-4 transition-base hover:bg-paper-deep"
              >
                {event && (
                  <span className="font-sans text-xs font-semibold leading-snug text-ink-mute">
                    {event}
                  </span>
                )}
                <span className="flex flex-col gap-1.5">
                  <Side
                    stone="black"
                    name={localizePlayer(r.black_player, locale)}
                    rank={localizeRank(r.black_rank, locale)}
                    label={t("game.colorBlack")}
                  />
                  <Side
                    stone="white"
                    name={localizePlayer(r.white_player, locale)}
                    rank={localizeRank(r.white_rank, locale)}
                    label={t("game.colorWhite")}
                  />
                </span>
                <span className="mt-auto flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums text-ink-soft">
                  {r.game_date && <span>{r.game_date}</span>}
                  {r.result && <span>{formatGameResult(r.result, locale)}</span>}
                  <span>
                    {r.move_count}
                    {t("spectate.movesSuffix")}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {added && (
        <p className="mt-3 font-mono text-[11px] tabular-nums text-ink-soft">
          {t("home.freshPro.updated")} {added}
        </p>
      )}
    </section>
  );
}
