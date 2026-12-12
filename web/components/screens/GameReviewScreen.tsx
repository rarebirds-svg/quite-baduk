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
import { Hero } from "@/components/editorial/Hero";
import { RuleDivider } from "@/components/editorial/RuleDivider";
import { KeybindHint } from "@/components/editorial/KeybindHint";
import { MoveList, type MoveEntry } from "@/components/editorial/MoveList";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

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

  return (
    <div className="flex flex-col gap-6 py-4">
      <Hero title={t("review.title")} subtitle={heroSubtitle} size="compact" />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex flex-col gap-4">
          <Board
            size={game.board_size}
            board={board}
            lastMove={lastMove}
            overlay={overlay}
          />

          {isLive && (
            <div
              className="flex flex-wrap items-center justify-between gap-3 border border-moss px-3 py-2 font-sans text-xs text-ink-mute"
              aria-live="polite"
            >
              <span className="inline-flex items-center gap-1 font-semibold text-moss">
                <span className="h-1.5 w-1.5 rounded-full bg-moss" aria-hidden />
                {t("review.liveBadge")}
              </span>
              {idx < game.moves.length && !catchingUp && (
                <>
                  <span className="flex-1">
                    {t("review.behindLive", { n: game.moves.length - idx })}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => { setIdx(game.moves.length); setPlaying(false); }}
                  >
                    {t("review.toLive")}
                  </Button>
                </>
              )}
            </div>
          )}

          <div className="flex flex-col gap-2 border-t border-ink-faint pt-3">
            <input
              type="range"
              min={0}
              max={game.moves.length}
              value={idx}
              onChange={(e) => { setIdx(Number(e.target.value)); setPlaying(false); }}
              className="w-full accent-oxblood"
              aria-label={t("review.scrubber")}
            />
            <div className="flex items-center justify-between font-mono text-xs text-ink-mute">
              <span>
                {idx} / {game.moves.length}
              </span>
              <div className="flex gap-2">
                <KeybindHint keys={["←"]} description={t("review.prev")} />
                <KeybindHint keys={["→"]} description={t("review.next")} />
              </div>
            </div>
            <div className="flex gap-2 flex-wrap">
              <Button variant="outline" size="sm"
                onClick={() => { setIdx(0); setPlaying(false); }}
              >
                {t("review.first")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => { setIdx(Math.max(0, idx - 1)); setPlaying(false); }}
              >
                {t("review.prev")}
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  if (idx >= game.moves.length) setIdx(0);
                  setPlaying((p) => !p);
                }}
              >
                {playing ? t("review.pause") : t("review.play")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => { setIdx(Math.min(game.moves.length, idx + 1)); setPlaying(false); }}
              >
                {t("review.next")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => { setIdx(game.moves.length); setPlaying(false); }}
              >
                {t("review.last")}
              </Button>
              <Button variant="outline" size="sm" onClick={analyze} className="ml-auto">
                {t("review.analyze")}
              </Button>
            </div>
          </div>
        </div>

        <aside className="flex flex-col gap-6">
          {analysis && (
            <AnalysisOverlay
              topMoves={analysis.top_moves}
              winrate={analysis.winrate}
            />
          )}
          <RuleDivider label={t("game.moves")} />
          <div className="max-h-[60vh] overflow-y-auto border border-ink-faint">
            <MoveList
              moves={moves}
              currentIndex={idx - 1}
              onSelect={(i) => setIdx(i + 1)}
            />
          </div>
          <a
            href={`/api/games/${gameId}/sgf`}
            className="font-sans text-xs font-semibold uppercase tracking-label text-oxblood hover:underline"
          >
            {t("game.downloadSgf")}
          </a>
        </aside>
      </div>
    </div>
  );
}
