"use client";
import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n";
import { gamePlayHref } from "@/lib/routes";
import { api, ApiError, errorMessageKey } from "@/lib/api";
import type { BoardSize } from "@/lib/board";
import { DEFAULT_TIME_CONTROL, type TimeControl } from "@/lib/clock";
import { useAuthStore } from "@/store/authStore";
import { Hero } from "@/components/editorial/Hero";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import RankPicker, { RANKS, type Rank } from "@/components/RankPicker";
import RankAdvisor from "@/components/RankAdvisor";
import BoardSizePicker from "@/components/BoardSizePicker";
import TimeControlPicker, { TimeControlSummary } from "@/components/TimeControlPicker";
import HandicapPicker from "@/components/HandicapPicker";
import type { AiStyle } from "@/components/StylePicker";
import {
  type PlayerId,
  PLAYER_GROUPS,
  randomPlayerId,
} from "@/components/PlayerPicker";
import OpponentCuration from "@/components/OpponentCuration";
import { toast } from "sonner";
import { useLocaleRouter } from "@/lib/hooks/useLocaleRouter";

const VALID_HANDICAPS_BY_SIZE: Record<number, number[]> = {
  9: [0, 2, 3, 4, 5],
  13: [0, 2, 3, 4, 5, 6, 7, 8, 9],
  19: [0, 2, 3, 4, 5, 6, 7, 8, 9],
};

export default function NewGamePage() {
  const t = useT();
  const router = useLocaleRouter();
  const [boardSize, setBoardSize] = useState<BoardSize>(19);
  const [rank, setRank] = useState<Rank>("5k");
  // Default is null until mount: picking randomly during SSR would cause a
  // hydration mismatch (server picks a different player than the client).
  // The effect below seeds a random pick on the client; users can change it
  // freely via the PlayerPicker.
  const [aiPlayer, setAiPlayer] = useState<PlayerId | null>(null);
  const [handicap, setHandicap] = useState(0);
  const [timeControl, setTimeControl] = useState<TimeControl>(DEFAULT_TIME_CONTROL);
  // 어드민 대국은 서버가 무제한으로 만들므로 선택지를 숨긴다.
  const isAdmin = useAuthStore((s) => s.isAdmin);
  // userColor is auto-seeded with nigiri (random) on mount alongside
  // aiPlayer; users can still re-roll via the picker to change it. Null is
  // only the initial SSR/first-render value to avoid a hydration mismatch
  // — Math.random at module scope would diverge between server and client.
  const [userColor, setUserColor] = useState<"black" | "white" | null>(null);
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  const rollColor = () => {
    setUserColor(Math.random() < 0.5 ? "black" : "white");
  };

  const aiStyle: AiStyle = (
    aiPlayer
      ? PLAYER_GROUPS.find((g) => g.players.includes(aiPlayer))?.style
      : undefined
  ) ?? "balanced";

  // Seed both random picks (AI player + user color) after mount. Putting
  // Math.random in the initial useState calls would diverge between SSR
  // and the first client render and trigger a hydration mismatch.
  useEffect(() => {
    setAiPlayer(randomPlayerId());
    setUserColor(Math.random() < 0.5 ? "black" : "white");
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const me = await api<{
          account?: { preferred_rank?: string | null } | null;
        }>("/api/session");
        // 구글 계정 사용자는 마지막으로 고른 급수를 기본값으로 채운다.
        // 비로그인(닉네임) 세션은 account가 없어 기존 기본값 그대로다.
        const remembered = me.account?.preferred_rank;
        if (remembered && (RANKS as readonly string[]).includes(remembered)) {
          setRank(remembered as Rank);
        }
        setAuthed(true);
      } catch {
        setAuthed(false);
        router.replace("/");
      }
    })();
  }, [router]);

  useEffect(() => {
    if (!VALID_HANDICAPS_BY_SIZE[boardSize].includes(handicap)) setHandicap(0);
  }, [boardSize, handicap]);

  const onCreate = async () => {
    setBusy(true);
    try {
      // Snapshot the user's self-declared rank from settings (falling back
      // to the same value they picked for the AI). Used only for history.
      // A legacy localStorage value (e.g. "10k" from an older build) would
      // fail backend validation — coerce to a value the current schema
      // accepts, defaulting to the AI rank the user just picked.
      let userRank: string = rank;
      try {
        const stored = localStorage.getItem("preferred_rank");
        if (stored && (RANKS as readonly string[]).includes(stored)) {
          userRank = stored;
        }
      } catch {
        userRank = rank;
      }
      // The button is disabled until aiPlayer is non-null, but TypeScript
      // can't see that — fall back to a fresh random pick if the user
      // somehow submits before the seeding effect runs.
      const submittedPlayer = aiPlayer ?? randomPlayerId();
      const submittedStyle: AiStyle =
        PLAYER_GROUPS.find((g) => g.players.includes(submittedPlayer))?.style ??
        "balanced";
      const res = await api<{ id: number }>("/api/games", {
        method: "POST",
        body: JSON.stringify({
          ai_rank: rank,
          ai_style: submittedStyle,
          ai_player: submittedPlayer,
          handicap,
          user_color: handicap > 0 ? "black" : (userColor ?? "black"),
          board_size: boardSize,
          user_rank: userRank,
          time_control: timeControl,
        }),
      });
      router.push(gamePlayHref(res.id));
    } catch (e: unknown) {
      if (e instanceof ApiError && e.status === 401) {
        router.replace("/");
        return;
      }
      toast.error(t(`errors.${errorMessageKey(e)}`));
    } finally {
      setBusy(false);
    }
  };

  if (authed === null) return null;

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-5 py-6">
      <Hero title={t("game.newGame")} subtitle={t("game.newGameSubtitle")} />

      <div className="divide-y divide-ink-faint/40 border-y border-ink-faint/40">
        <section className="flex flex-col gap-3 py-3">
          <div className="flex items-center justify-between gap-4">
            <Label
              htmlFor="rank-picker"
              className="text-xs font-semibold tracking-label text-ink-mute"
            >
              {t("game.rank")}
            </Label>
            <div className="w-40">
              <RankPicker value={rank} onChange={setRank} />
            </div>
          </div>
          <RankAdvisor
            onSelect={(r, size) => {
              setRank(r);
              setBoardSize(size);
            }}
          />
        </section>

        <section className="flex items-center justify-between gap-4 py-3">
          <Label className="text-xs font-semibold tracking-label text-ink-mute">
            {t("game.boardSize")}
          </Label>
          <BoardSizePicker value={boardSize} onChange={setBoardSize} />
        </section>

        <section className="flex items-center justify-between gap-4 py-3">
          <div className="flex flex-col gap-1">
            <Label className="text-xs font-semibold tracking-label text-ink-mute">
              {t("game.timeControl.label")}
            </Label>
            <TimeControlSummary size={boardSize} value={timeControl} />
          </div>
          {!isAdmin && <TimeControlPicker value={timeControl} onChange={setTimeControl} />}
        </section>

        <section className="flex items-center justify-between gap-4 py-3">
          <Label
            htmlFor="handicap-picker"
            className="text-xs font-semibold tracking-label text-ink-mute"
          >
            {t("game.handicap")}
          </Label>
          <div className="w-40">
            <HandicapPicker
              boardSize={boardSize}
              value={handicap}
              onChange={setHandicap}
            />
          </div>
        </section>

        {handicap === 0 && (
          <section className="flex items-center justify-between gap-4 py-3">
            <Label className="text-xs font-semibold tracking-label text-ink-mute">
              {t("game.color")}
            </Label>
            <div className="flex items-center gap-3">
              <span className="font-sans text-sm text-ink min-w-[3.5rem] text-right tabular-nums">
                {userColor === null
                  ? "—"
                  : `${t("game.colorYou")} · ${
                      userColor === "black"
                        ? t("game.colorBlack")
                        : t("game.colorWhite")
                    }`}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={rollColor}
              >
                {userColor === null
                  ? t("game.colorRoll")
                  : t("game.colorReroll")}
              </Button>
            </div>
          </section>
        )}
      </div>

      <section className="flex flex-col gap-3">
        <div className="flex items-baseline gap-2">
          <Label className="text-xs font-semibold tracking-label text-ink-mute">
            {t("game.aiPlayer")}
          </Label>
          <span className="font-sans text-xs text-ink-mute">
            {t("game.aiPlayerHint")}
          </span>
        </div>
        <OpponentCuration value={aiPlayer} onChange={setAiPlayer} />
      </section>

      <Button
        className="mt-2 w-full"
        size="lg"
        onClick={onCreate}
        disabled={
          busy || aiPlayer === null || (handicap === 0 && userColor === null)
        }
      >
        {busy
          ? "…"
          : aiPlayer
            ? t("game.startVs", { name: t(`game.players.${aiPlayer}.name`) })
            : t("game.start")}
      </Button>
    </div>
  );
}
