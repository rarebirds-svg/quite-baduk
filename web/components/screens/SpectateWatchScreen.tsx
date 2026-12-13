"use client";
// 라이브 관전 화면 본체 — path/query 두 진입점이 공유한다.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "@/components/LocaleLink";
import Board from "@/components/Board";
import { api, ApiError } from "@/lib/api";
import { useT, useLocale } from "@/lib/i18n";
import { gtpToXy, replay } from "@/lib/board";
import { Button } from "@/components/ui/button";
import { Hero } from "@/components/editorial/Hero";
import { formatRank } from "@/components/RankPicker";
import { CountryFlag } from "@/components/CountryFlag";
import { PLAYER_COUNTRY, type PlayerId } from "@/components/PlayerPicker";
import { formatGameResult } from "@/lib/formatResult";
import { SpectatorList, useSpectators } from "@/components/SpectatorList";
import { cn } from "@/lib/cn";
import { WATCH_BOARD_MAX } from "@/lib/boardFit";
import { useStepKeys } from "@/lib/hooks/useStepKeys";
import { useAuthStore } from "@/store/authStore";
import { AdminEstimatePanel, useAdminEstimate } from "@/components/AdminEstimatePanel";
import { ArrowLeft } from "lucide-react";

interface MoveEntryRaw {
  move_number: number;
  color: "B" | "W";
  coord: string | null;
  is_undone: boolean;
}
interface SpectateGame {
  id: number;
  board_size: number;
  handicap?: number;
  moves: MoveEntryRaw[];
  status: string;
  result: string | null;
  user_nickname?: string | null;
  user_rank?: string | null;
  user_country?: string | null;
  user_color?: "black" | "white";
  ai_player?: string | null;
  ai_rank?: string;
  ai_style?: string;
}

const POLL_MS = 4000;
// 한 번의 폴링에 여러 수가 함께 도착할 때(사람 착수 + AI 응수는 서버에서 한
// 번에 저장된다) 한 수씩 보여 주는 간격.
export const STEP_MS = 700;
// 이보다 많이 밀렸으면(탭을 오래 숨겼다 돌아온 경우 등) 마지막 한 수 앞까지
// 바로 건너뛰고 마지막 수만 한 수 진행으로 보여 준다.
const MAX_STEP_GAP = 3;

export default function SpectateWatchScreen({ gameId }: { gameId: number }) {
  const t = useT();
  const [locale] = useLocale();
  const [game, setGame] = useState<SpectateGame | null>(null);
  // 첫 로드 여부 — 첫 로드만 현재 국면으로 바로 점프한다.
  const loaded = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);
  // 사용자가 최신 수에 머물러 있으면 새 수 도착 시 자동 추적.
  const followLive = useRef(true);
  // 관전자 목록은 진행 중 대국에서만 — 하트비트도 그때만 보낸다.
  const spectators = useSpectators(gameId, game?.status === "active");
  // 관리자 전용 형세판단 — 대국자에게는 보이지도 알려지지도 않는다.
  const isAdmin = useAuthStore((s) => s.isAdmin);
  const [estimateOn, setEstimateOn] = useState(false);
  const [heatmapOn, setHeatmapOn] = useState(true);
  const adminEstimate = useAdminEstimate(gameId, idx, isAdmin && estimateOn && game !== null);

  const load = useCallback(async () => {
    try {
      const g = await api<SpectateGame>(`/api/spectate/${gameId}`);
      setGame(g);
      setError(null);
      // 첫 로드는 현재 국면으로 바로 간다. 이후 새 수는 아래 effect가 한 수씩 진행.
      if (!loaded.current) {
        loaded.current = true;
        setIdx(g.moves.length);
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setError("not_found");
      else setError("load_failed");
    }
  }, [gameId]);

  // 관전은 읽기 전용이라 세션 없이도 열람 가능하다.
  useEffect(() => {
    load();
  }, [load]);

  // 진행 중 대국만 폴링.
  useEffect(() => {
    if (!game || game.status !== "active") return;
    const id = setInterval(load, POLL_MS);
    return () => clearInterval(id);
  }, [game, load]);

  // 최신 수를 따라가는 중이면 새로 도착한 수를 한 수씩 차례로 놓는다.
  useEffect(() => {
    if (!game) return;
    const n = game.moves.length;
    if (idx > n) {
      // 무르기 등으로 수가 줄면 범위 안으로 당긴다.
      setIdx(n);
      return;
    }
    if (!followLive.current || idx === n) return;
    if (n - idx > MAX_STEP_GAP) {
      setIdx(n - 1);
      return;
    }
    const timer = setTimeout(() => {
      setIdx((i) => (followLive.current ? Math.min(i + 1, n) : i));
    }, STEP_MS);
    return () => clearTimeout(timer);
  }, [game, idx]);

  const board = useMemo(
    () =>
      game ? replay(game.board_size, game.moves, idx, game.handicap ?? 0) : "",
    [game, idx],
  );
  const lastMove = useMemo(() => {
    if (!game || idx === 0) return null;
    const m = game.moves[idx - 1];
    if (!m || m.is_undone || !m.coord || m.coord === "pass" || m.coord === "resign")
      return null;
    const xy = gtpToXy(m.coord, game.board_size);
    return xy ? { x: xy[0], y: xy[1] } : null;
  }, [game, idx]);

  const total = game?.moves.length ?? 0;
  const goFirst = () => {
    setIdx(0);
    followLive.current = false;
  };
  const goPrev = () => {
    setIdx((i) => Math.max(0, i - 1));
    followLive.current = false;
  };
  const goNext = () => {
    setIdx((i) => {
      const next = Math.min(total, i + 1);
      followLive.current = next >= total;
      return next;
    });
  };
  const goLast = () => {
    setIdx(total);
    followLive.current = true;
  };
  // ← → 한 수, Home/End 처음·현재 국면.
  useStepKeys(
    { onPrev: goPrev, onNext: goNext, onFirst: goFirst, onLast: goLast },
    game !== null,
  );

  if (error === "not_found") {
    return (
      <div className="space-y-4">
        <Hero title={t("spectate.watchHeading")} subtitle="" />
        <p className="text-sm text-danger">{t("spectate.notFound")}</p>
        <Link href="/spectate" className="text-accent hover:underline text-sm">
          ← {t("spectate.backToList")}
        </Link>
      </div>
    );
  }
  if (!game) {
    return <p className="text-sm text-ink-mute p-4 text-center">…</p>;
  }

  const isLive = game.status === "active";
  const userIsBlack = (game.user_color ?? "black") === "black";
  const userLabel = game.user_nickname ?? "—";
  const userRankLabel = game.user_rank
    ? ` (${formatRank(game.user_rank, locale)})`
    : "";
  const aiLabel = game.ai_player
    ? t(`game.players.${game.ai_player}.name`)
    : game.ai_rank
    ? formatRank(game.ai_rank, locale)
    : "AI";
  // AI 쪽에는 급수와 기풍을 덧붙인다 — 기풍 기사 이름이 있으면 급수도 함께.
  const aiDetail = [
    game.ai_player && game.ai_rank ? formatRank(game.ai_rank, locale) : null,
    game.ai_style ? t(`game.aiStyleName.${game.ai_style}`) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const blackName = userIsBlack ? `${userLabel}${userRankLabel}` : aiLabel;
  const whiteName = userIsBlack ? aiLabel : `${userLabel}${userRankLabel}`;
  const blackDetail = userIsBlack ? "" : aiDetail;
  const whiteDetail = userIsBlack ? aiDetail : "";

  // 기존 대국은 country가 비어 한국 국기로 폴백. AI는 기풍 기사 국적.
  const userCountry = game.user_country ?? "KR";
  const aiCountry = game.ai_player
    ? PLAYER_COUNTRY[game.ai_player as PlayerId]
    : null;
  const blackCountry = userIsBlack ? userCountry : aiCountry;
  const whiteCountry = userIsBlack ? aiCountry : userCountry;

  const atLive = idx >= game.moves.length;
  const behind = isLive && !atLive && !followLive.current;

  // 보고 있는 국면에서 둘 차례 — 지난 수를 볼 때는 그다음 수의 색, 진행 중 대국의 현재 국면은 마지막 수의 반대 색.
  const lastColor = total > 0 ? game.moves[total - 1].color : null;
  const toMove: "black" | "white" | null =
    idx < total
      ? game.moves[idx].color === "B" ? "black" : "white"
      : isLive && lastColor
        ? lastColor === "B" ? "white" : "black"
        : null;

  const playerRow = (
    stone: "black" | "white",
    name: string,
    country: string | null,
    detail: string,
  ) => (
    <div className="flex items-center gap-2.5" aria-current={toMove === stone ? "true" : undefined}>
      <span
        aria-hidden
        className={cn(
          "h-4 w-4 shrink-0 rounded-full border border-ink",
          stone === "black" ? "bg-stone-black" : "bg-stone-white",
        )}
      />
      <CountryFlag code={country} />
      <span className="min-w-0 flex-1 truncate font-sans text-base font-semibold text-ink">
        {name}
        {detail && <span className="ml-1.5 text-xs font-normal text-ink-mute">{detail}</span>}
      </span>
      {toMove === stone && (
        <span className="shrink-0 font-sans text-xs font-semibold text-accent">{t("game.toMove")}</span>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-4 md:grid md:grid-cols-[minmax(0,1fr)_280px] md:items-start md:gap-8">
      <h1 className="sr-only">{t("spectate.watchHeading")}</h1>
      <div className="w-full">
        <Board
          size={game.board_size}
          board={board}
          lastMove={lastMove}
          maxSize={WATCH_BOARD_MAX}
          ownership={heatmapOn ? adminEstimate.estimate?.ownership : undefined}
        />
      </div>

      <aside className="flex flex-col gap-5">
        <Link
          href="/spectate"
          className="inline-flex items-center gap-1 self-start font-sans text-xs font-semibold tracking-label text-accent hover:underline"
        >
          <ArrowLeft size={16} strokeWidth={1.5} aria-hidden />
          {t("spectate.backToList")}
        </Link>

        <div className="flex flex-col gap-2 border-y border-ink-faint py-3">
          {playerRow("black", blackName, blackCountry, blackDetail)}
          {playerRow("white", whiteName, whiteCountry, whiteDetail)}
        </div>

        <div className="flex items-baseline justify-between gap-2 font-mono text-sm text-ink-mute">
          <span className="tabular-nums text-ink">
            {idx} / {total}
          </span>
          {isLive ? (
            <span className="inline-flex items-center gap-1.5 text-moss">
              <span className="h-1.5 w-1.5 rounded-full bg-moss" aria-hidden />
              {t("spectate.liveBadge")}
            </span>
          ) : (
            game.result && <span>{formatGameResult(game.result, locale)}</span>
          )}
        </div>

        <input
          type="range"
          min={0}
          max={total}
          value={idx}
          onChange={(e) => {
            const v = Number(e.target.value);
            setIdx(v);
            followLive.current = v >= total;
          }}
          className="block w-full accent-accent"
          aria-label={t("review.scrubber")}
        />

        <div className="grid grid-cols-4 gap-2">
          <Button variant="outline" className="h-11 px-1" onClick={goFirst} aria-keyshortcuts="Home">
            {t("review.first")}
          </Button>
          <Button variant="outline" className="h-11 px-1" onClick={goPrev} aria-keyshortcuts="ArrowLeft">
            {t("review.prev")}
          </Button>
          <Button variant="outline" className="h-11 px-1" onClick={goNext} aria-keyshortcuts="ArrowRight">
            {t("review.next")}
          </Button>
          <Button
            variant={behind ? "default" : "outline"}
            className="h-11 px-1"
            onClick={goLast}
            aria-keyshortcuts="End"
          >
            {isLive ? t("spectate.toLive") : t("review.last")}
          </Button>
        </div>
        {behind && (
          <p className="font-sans text-xs text-ink-mute">{t("spectate.behindLive")}</p>
        )}

        {isAdmin && (
          <AdminEstimatePanel
            enabled={estimateOn}
            onToggle={() => setEstimateOn((v) => !v)}
            heatmap={heatmapOn}
            onToggleHeatmap={() => setHeatmapOn((v) => !v)}
            estimate={adminEstimate.estimate}
            loading={adminEstimate.loading}
            error={adminEstimate.error}
          />
        )}

        <SpectatorList data={spectators} />
      </aside>
    </div>
  );
}
