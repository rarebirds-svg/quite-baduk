"use client";
// 복기 화면 본체 — path/query 두 진입점이 공유한다.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Board from "@/components/Board";
import AnalysisOverlay from "@/components/AnalysisOverlay";
import { api } from "@/lib/api";
import { useT, useLocale } from "@/lib/i18n";
import { formatGameResult } from "@/lib/formatResult";
import { gtpToXy, replay } from "@/lib/board";
import { FOLLOW_STEP_MS, useFollowLatest, useLiveGame } from "@/lib/hooks/useLiveGame";
import { RuleDivider } from "@/components/editorial/RuleDivider";
import { MoveList, type MoveEntry } from "@/components/editorial/MoveList";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { ArrowLeft, Pause, Play } from "lucide-react";
import Link from "@/components/LocaleLink";
import { WATCH_BOARD_MAX } from "@/lib/boardFit";

interface MoveEntryRaw {
  move_number: number;
  color: "B" | "W";
  coord: string | null;
  is_undone: boolean;
}
interface GameDetail {
  id: number;
  board_size: number;
  handicap?: number;
  status?: string;
  moves: MoveEntryRaw[];
  result: string | null;
  started_at?: string;
  finished_at?: string | null;
}
interface AnalysisResp {
  winrate: number;
  top_moves: { move: string; winrate: number; visits: number }[];
  ownership?: number[];
}

export default function GameReviewScreen({ gameId }: { gameId: number }) {
  const t = useT();
  const [locale] = useLocale();
  // 진행 중 대국이면 주기적으로 다시 불러와 새 수를 반영한다.
  const { game, error, isLive } = useLiveGame<GameDetail>(gameId);
  const [idx, setIdx] = useState(0);
  const [analysis, setAnalysis] = useState<AnalysisResp | null>(null);
  // Auto-play the game from move 1. Starts playing on load; any manual
  // navigation pauses it. Clicking play at the end rewinds to 0.
  const [playing, setPlaying] = useState(false);
  const PLAYBACK_MS = 700;

  useEffect(() => {
    if (error) toast.error(t("errors.game_not_found"));
  }, [error, t]);

  // 첫 로드: 끝난 대국은 처음부터 자동재생, 진행 중 대국은 현재 국면에서 시작.
  const initializedFor = useRef<number | null>(null);
  useEffect(() => {
    if (!game || initializedFor.current === game.id) return;
    initializedFor.current = game.id;
    if (isLive) {
      setIdx(game.moves.length);
      setPlaying(false);
    } else {
      setIdx(0);
      setPlaying(true);
    }
  }, [game, gameId, isLive]);

  // 새 수가 오면 마지막 수를 보던 경우에만 따라간다. 지난 수를 보는 중이면 그대로 둔다.
  const catchingUp = useFollowLatest(
    game ? game.moves.length : null,
    idx,
    setIdx,
    FOLLOW_STEP_MS,
  );

  useEffect(() => {
    if (!playing || !game) return;
    if (idx >= game.moves.length) { setPlaying(false); return; }
    const id = setInterval(() => {
      setIdx((i) => {
        if (!game) return i;
        if (i >= game.moves.length) return i;
        return i + 1;
      });
    }, PLAYBACK_MS);
    return () => clearInterval(id);
  }, [playing, game, idx]);

  const board = useMemo(
    () => (game ? replay(game.board_size, game.moves, idx, game.handicap ?? 0) : ""),
    [game, idx]
  );

  const lastMove = useMemo(() => {
    if (!game || idx === 0) return null;
    const m = game.moves[idx - 1];
    if (!m || m.is_undone || !m.coord || m.coord === "pass" || m.coord === "resign")
      return null;
    const xy = gtpToXy(m.coord, game.board_size);
    return xy ? { x: xy[0], y: xy[1] } : null;
  }, [game, idx]);

  const moves: MoveEntry[] = useMemo(
    () =>
      (game?.moves ?? [])
        .filter((m) => !m.is_undone)
        .map((m) => ({
          number: m.move_number,
          color: m.color,
          coord: m.coord ?? "pass",
        })),
    [game]
  );

  const analyze = useCallback(async () => {
    if (!game) return;
    try {
      const r = await api<AnalysisResp>(
        `/api/games/${gameId}/analyze?moveNum=${idx}`,
        { method: "POST" }
      );
      setAnalysis(r);
    } catch {
      toast.error(t("errors.validation"));
    }
  }, [game, gameId, idx, t]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!game) return;
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (e.key === "ArrowLeft") { setIdx((i) => Math.max(0, i - 1)); setPlaying(false); }
      if (e.key === "ArrowRight") {
        setIdx((i) => Math.min(game.moves.length, i + 1));
        setPlaying(false);
      }
      if (e.key === "Home") { setIdx(0); setPlaying(false); }
      if (e.key === "End") { setIdx(game.moves.length); setPlaying(false); }
      if (e.key === " ") {
        e.preventDefault();
        if (idx >= game.moves.length) setIdx(0);
        setPlaying((p) => !p);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [game, idx]);

  if (!game) {
    return <div className="py-6 font-sans text-sm text-ink-mute">…</div>;
  }

  const overlay = analysis
    ? analysis.top_moves
        .slice(0, 3)
        .map((m, i) => {
          const xy = gtpToXy(m.move, game.board_size);
          if (!xy) return null;
          return {
            x: xy[0],
            y: xy[1],
            color:
              i === 0
                ? ("primary" as const)
                : i === 1
                  ? ("secondary" as const)
                  : ("tertiary" as const),
            label: String(i + 1),
          };
        })
        .filter(
          (
            x
          ): x is {
            x: number;
            y: number;
            color: "primary" | "secondary" | "tertiary";
            label: string;
          } => x !== null
        )
    : undefined;

  const heroSubtitle = [
    game.started_at ? game.started_at.slice(0, 10) : null,
    `${game.board_size}×${game.board_size}`,
    isLive ? null : formatGameResult(game.result, locale),
  ]
    .filter(Boolean)
    .join(" · ");

  const total = game.moves.length;
  const stop = (next: number) => {
    setIdx(next);
    setPlaying(false);
  };

  return (
    <div className="flex flex-col gap-4 md:grid md:grid-cols-[minmax(0,1fr)_320px] md:items-start md:gap-8">
      <div className="w-full">
        <Board
          size={game.board_size}
          board={board}
          lastMove={lastMove}
          overlay={overlay}
          maxSize={WATCH_BOARD_MAX}
        />
      </div>

      <aside className="flex flex-col gap-4">
        <Link
          href="/history"
          className="inline-flex items-center gap-1 self-start font-sans text-xs font-semibold tracking-label text-accent hover:underline"
        >
          <ArrowLeft size={16} strokeWidth={1.5} aria-hidden />
          {t("nav.myGames")}
        </Link>

        <header className="flex flex-col gap-1 border-b border-ink-faint pb-3">
          <h1 className="font-sans text-lg font-semibold text-ink">{t("review.title")}</h1>
          <p className="font-mono text-xs tabular-nums text-ink-mute">{heroSubtitle}</p>
        </header>

        {isLive && (
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-moss px-3 py-2 font-sans text-xs text-ink-mute"
            aria-live="polite"
          >
            <span className="inline-flex items-center gap-1 font-semibold text-moss">
              <span className="h-1.5 w-1.5 rounded-full bg-moss" aria-hidden />
              {t("review.liveBadge")}
            </span>
            {idx < total && !catchingUp && (
              <>
                <span className="flex-1">{t("review.behindLive", { n: total - idx })}</span>
                <Button size="sm" variant="outline" onClick={() => stop(total)}>
                  {t("review.toLive")}
                </Button>
              </>
            )}
          </div>
        )}

        <div className="flex flex-col gap-3">
          <span className="font-mono text-sm tabular-nums text-ink">
            {idx} / {total}
          </span>
          <input
            type="range"
            min={0}
            max={total}
            value={idx}
            onChange={(e) => stop(Number(e.target.value))}
            className="block w-full accent-accent"
            aria-label={t("review.scrubber")}
          />
          <div className="grid grid-cols-5 gap-2">
            <Button variant="outline" className="h-11 px-1" onClick={() => stop(0)} aria-keyshortcuts="Home">
              {t("review.first")}
            </Button>
            <Button
              variant="outline"
              className="h-11 px-1"
              onClick={() => stop(Math.max(0, idx - 1))}
              aria-keyshortcuts="ArrowLeft"
            >
              {t("review.prev")}
            </Button>
            <Button
              className="h-11 px-1"
              aria-keyshortcuts="Space"
              aria-label={playing ? t("review.pause") : t("review.play")}
              title={playing ? t("review.pause") : t("review.play")}
              onClick={() => {
                if (idx >= total) setIdx(0);
                setPlaying((p) => !p);
              }}
            >
              {playing ? (
                <Pause size={16} strokeWidth={1.5} aria-hidden />
              ) : (
                <Play size={16} strokeWidth={1.5} aria-hidden />
              )}
            </Button>
            <Button
              variant="outline"
              className="h-11 px-1"
              onClick={() => stop(Math.min(total, idx + 1))}
              aria-keyshortcuts="ArrowRight"
            >
              {t("review.next")}
            </Button>
            <Button variant="outline" className="h-11 px-1" onClick={() => stop(total)} aria-keyshortcuts="End">
              {t("review.last")}
            </Button>
          </div>
          <Button variant="outline" onClick={analyze}>
            {t("review.analyze")}
          </Button>
        </div>

        {analysis && (
          <AnalysisOverlay topMoves={analysis.top_moves} winrate={analysis.winrate} />
        )}

        <RuleDivider label={t("game.moves")} />
        {/* 수순 목록은 남는 높이만 쓰고 안에서 스크롤한다 — 화면 전체가 길어지지 않게. */}
        <div className="max-h-[50vh] overflow-y-auto rounded-sm border border-ink-faint md:max-h-[max(10rem,calc(100dvh-33rem))]">
          <MoveList moves={moves} currentIndex={idx - 1} onSelect={(i) => setIdx(i + 1)} />
        </div>
        <a
          href={`/api/games/${gameId}/sgf`}
          className="self-start font-sans text-xs font-semibold tracking-label text-accent hover:underline"
        >
          {t("game.downloadSgf")}
        </a>
      </aside>
    </div>
  );
}
