"use client";
// 프로 기보 감상 화면 본체 — path/query 두 진입점이 공유한다.
import { useEffect, useMemo, useState } from "react";
import Link from "@/components/LocaleLink";
import Board from "@/components/Board";
import { api, ApiError } from "@/lib/api";
import { useT, useLocale } from "@/lib/i18n";
import { formatProEvent } from "@/lib/proEvent";
import { localizePlayer, localizeRank } from "@/lib/proLocale";
import { proGameSummary } from "@/lib/proSeo";
import { gtpToXy, replay, type ReplayMove } from "@/lib/board";
import { Button } from "@/components/ui/button";
import { Hero } from "@/components/editorial/Hero";
import { formatGameResult } from "@/lib/formatResult";
import { VIEWER_BOARD_MAX } from "@/lib/boardFit";
import { useStepKeys } from "@/lib/hooks/useStepKeys";

interface ProMove {
  move_number: number;
  color: "B" | "W";
  coord: string | null;
}
export interface ProGameDetail {
  id: number;
  black_player: string;
  white_player: string;
  black_rank: string | null;
  white_rank: string | null;
  event: string | null;
  round: string | null;
  game_date: string | null;
  result: string | null;
  board_size: number;
  handicap: number;
  komi: number;
  move_count: number;
  moves: ProMove[];
}

export default function ProGameScreen({
  gameId,
  initialGame,
}: {
  gameId: number;
  initialGame?: ProGameDetail;
}) {
  const t = useT();
  const [locale] = useLocale();

  const [game, setGame] = useState<ProGameDetail | null>(initialGame ?? null);
  const [error, setError] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (initialGame) return; // 서버에서 이미 받은 경우 재요청하지 않는다
    api<ProGameDetail>(`/api/spectate/pro/${gameId}`)
      .then((g) => {
        setGame(g);
        setError(null);
      })
      .catch((e) => {
        if (e instanceof ApiError && e.status === 404) setError("not_found");
        else setError("load_failed");
      });
  }, [gameId, initialGame]);

  const replayMoves: ReplayMove[] = useMemo(
    () =>
      game
        ? game.moves.map((m) => ({
            color: m.color,
            coord: m.coord,
            is_undone: false,
          }))
        : [],
    [game],
  );

  const board = useMemo(
    () =>
      game
        ? replay(game.board_size, replayMoves, idx, game.handicap ?? 0)
        : "",
    [game, replayMoves, idx],
  );
  const lastMove = useMemo(() => {
    if (!game || idx === 0) return null;
    const m = game.moves[idx - 1];
    if (!m || !m.coord || m.coord === "pass") return null;
    const xy = gtpToXy(m.coord, game.board_size);
    return xy ? { x: xy[0], y: xy[1] } : null;
  }, [game, idx]);

  // 자동 재생 — 1초마다 한 수씩 진행, 마지막 수에 닿으면 멈춘다.
  useEffect(() => {
    if (!playing || !game) return;
    if (idx >= game.moves.length) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(
      () => setIdx((i) => Math.min(game.moves.length, i + 1)),
      1000,
    );
    return () => clearTimeout(timer);
  }, [playing, idx, game]);

  // ← → 한 수, Home/End 처음·끝. 손으로 넘기면 자동 재생은 멈춘다.
  const total = game?.moves.length ?? 0;
  useStepKeys(
    {
      onPrev: () => {
        setPlaying(false);
        setIdx((i) => Math.max(0, i - 1));
      },
      onNext: () => {
        setPlaying(false);
        setIdx((i) => Math.min(total, i + 1));
      },
      onFirst: () => {
        setPlaying(false);
        setIdx(0);
      },
      onLast: () => {
        setPlaying(false);
        setIdx(total);
      },
    },
    game !== null,
  );

  if (error === "not_found") {
    return (
      <div className="space-y-4">
        <Hero title={t("spectate.tabPro")} subtitle="" />
        <p className="text-sm text-oxblood">{t("spectate.proNotFound")}</p>
        <Link href="/spectate/pro" className="text-oxblood hover:underline text-sm">
          ← {t("spectate.proBackToList")}
        </Link>
      </div>
    );
  }
  if (!game) {
    return <p className="text-sm text-ink-mute p-4 text-center">…</p>;
  }

  const blackRank = localizeRank(game.black_rank, locale);
  const whiteRank = localizeRank(game.white_rank, locale);
  const blackLabel = `${localizePlayer(game.black_player, locale)}${
    blackRank ? ` ${blackRank}` : ""
  }`;
  const whiteLabel = `${localizePlayer(game.white_player, locale)}${
    whiteRank ? ` ${whiteRank}` : ""
  }`;

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        {/* 기보마다 고유한 H1 — 검색엔진이 중복 페이지로 오인하지 않게 대국자명을 제목으로 쓴다. */}
        <Hero
          size="compact"
          title={`${localizePlayer(game.black_player, locale)} vs ${localizePlayer(game.white_player, locale)}`}
          subtitle=""
        />
        <Link
          href="/spectate/pro"
          className="font-sans text-xs font-semibold uppercase tracking-label text-oxblood hover:underline"
        >
          ← {t("spectate.proBackToList")}
        </Link>
      </div>

      <div className="flex flex-wrap items-baseline justify-between gap-2 font-mono text-xs text-ink-mute">
        <span className="tabular-nums">
          {idx} / {game.moves.length}
        </span>
        <span className="flex items-baseline gap-2 text-ink">
          <span className="font-sans">{blackLabel}</span>
          <span className="text-ink-faint">vs</span>
          <span className="font-sans">{whiteLabel}</span>
          {game.result && (
            <span className="text-ink-faint ml-1">· {formatGameResult(game.result, locale)}</span>
          )}
        </span>
      </div>

      {(game.event || game.game_date) && (
        <p className="font-sans text-xs text-ink-faint">
          {[formatProEvent(game.event, game.round, locale) || null, game.game_date]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}

      <div className="w-full mx-auto">
        <Board
          size={game.board_size}
          board={board}
          lastMove={lastMove}
          maxSize={VIEWER_BOARD_MAX}
        />
      </div>

      <div className="relative">
        <input
          type="range"
          min={0}
          max={game.moves.length}
          value={idx}
          onChange={(e) => {
            setPlaying(false);
            setIdx(Number(e.target.value));
          }}
          className="w-full accent-oxblood block"
          aria-label={t("review.scrubber")}
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            if (!playing && idx >= game.moves.length) setIdx(0);
            setPlaying((p) => !p);
          }}
        >
          {playing ? t("review.pause") : t("review.play")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setPlaying(false);
            setIdx(0);
          }}
        >
          {t("review.first")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setPlaying(false);
            setIdx((i) => Math.max(0, i - 1));
          }}
        >
          {t("review.prev")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setPlaying(false);
            setIdx((i) => Math.min(game.moves.length, i + 1));
          }}
        >
          {t("review.next")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setPlaying(false);
            setIdx(game.moves.length);
          }}
        >
          {t("review.last")}
        </Button>
      </div>

      {/* 검색엔진과 스크린리더가 읽을 사실 요약 — 기보 데이터에서 그대로 조립한다. */}
      <p data-testid="pro-summary" className="font-sans text-sm text-ink-mute">
        {proGameSummary(game, locale)}
      </p>
    </div>
  );
}
