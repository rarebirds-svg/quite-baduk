"use client";
// 대국 진행 화면 본체 — path/query 두 진입점이 공유한다.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Board from "@/components/Board";
import GameControls from "@/components/GameControls";
import AnalysisOverlay from "@/components/AnalysisOverlay";
import {
  openGameWS,
  type WSMessage,
  type GameWS,
  type ScoreResultMsg,
  type ChanceInfo,
  type EstimateResultMsg,
} from "@/lib/ws";
import { useGameStore, UNDO_LIMIT, emaWinrate } from "@/store/gameStore";
import { useAuthStore, type Session } from "@/store/authStore";
import { api, errorMessageKey } from "@/lib/api";
import { setSessionToken } from "@/lib/sessionToken";
import { applyMoveWithCaptures, gtpToXy, xyToGtp } from "@/lib/board";
import { useT, useLocale } from "@/lib/i18n";
import { formatRank, type Rank } from "@/components/RankPicker";
import { formatGameResult } from "@/lib/formatResult";
import { playStoneClick } from "@/lib/soundfx";
import { IS_APP_SHELL } from "@/lib/appShell";
import { PlayerCaption } from "@/components/editorial/PlayerCaption";
import GameClock from "@/components/GameClock";
import { HintNudge } from "@/components/HintNudge";
import { PersonaIntro } from "@/components/PersonaIntro";
import SoundToggle from "@/components/SoundToggle";
import { ResultShare } from "@/components/ResultShare";
import SaveGamesNudge from "@/components/SaveGamesNudge";
import { GOOGLE_START } from "@/components/AccountLink";
import { useGoogleLinkEnabled } from "@/lib/hooks/useGoogleLink";
import { useMovePref, resolveMoveConfirm } from "@/store/movePrefStore";
import { usePersonaPref } from "@/store/personaPrefStore";
import {
  decideTrigger,
  initialCommentaryState,
  markShown,
  pickPersonaLine,
} from "@/lib/personaComment";
import type { PlayerId } from "@/components/PlayerPicker";
import { StatFigure } from "@/components/editorial/StatFigure";
import { DataBlock } from "@/components/editorial/DataBlock";
import { RuleDivider } from "@/components/editorial/RuleDivider";
import { WinrateBar } from "@/components/editorial/WinrateBar";
import BoardBgSwitcher from "@/components/BoardBgSwitcher";
import AnalysisDensityToggle from "@/components/AnalysisDensityToggle";
import { useAnalysisPref } from "@/store/analysisPrefStore";
import ReviewPlayer from "@/components/ReviewPlayer";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import {
  useNavigationGuard,
  resolveNavigation,
} from "@/lib/hooks/useNavigationGuard";
import { useLocaleRouter } from "@/lib/hooks/useLocaleRouter";
import { cn } from "@/lib/cn";
import { PLAY_BOARD_MAX } from "@/lib/boardFit";

interface GameMeta {
  board_size: number;
  user_color: "black" | "white";
  ai_rank: Rank;
  ai_style: string;
  ai_player: string | null;
  handicap: number;
  ai_chance?: AiChanceInfo | null;
  estimate_chance?: AiChanceInfo | null;
}

type AiChanceInfo = ChanceInfo;

export default function GamePlayScreen({ gameId }: { gameId: number }) {
  const t = useT();
  const [locale] = useLocale();
  const router = useLocaleRouter();
  const g = useGameStore();
  const resetGame = useGameStore((s) => s.reset);
  const nickname = useAuthStore((s) => s.session?.nickname ?? null);
  const setSession = useAuthStore((s) => s.setSession);
  // 형세 표시 밀도. beginner는 승률·집차를 숨긴다. persist가 클라이언트에서
  // 동기 rehydrate되므로 마운트 전에는 analyst로 렌더해 hydration을 맞춘다.
  const analysisDensity = useAnalysisPref((s) => s.density);
  const [densityMounted, setDensityMounted] = useState(false);
  useEffect(() => setDensityMounted(true), []);
  // 홈의 시작 폼처럼 아래로 내려간 화면에서 넘어오면 스크롤 위치가 남아 머리줄이 잘린다 —
  // 대국 화면은 항상 맨 위에서 시작한다.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  const showAnalyst = !densityMounted || analysisDensity === "analyst";
  const [meta, setMeta] = useState<GameMeta | null>(null);
  const wsRef = useRef<GameWS | null>(null);
  const preOptimisticBoard = useRef<string | null>(null);
  const optimisticUserMove = useRef<{ x: number; y: number } | null>(null);
  const [hint, setHint] =
    useState<{ move: string; winrate: number; visits: number }[]>([]);
  const [hintWinrate, setHintWinrate] = useState<number | null>(null);
  const [hintLoading, setHintLoading] = useState(false);
  // AI 찬스 상태(서버가 센다). null = 아직 모름.
  const [aiChance, setAiChance] = useState<AiChanceInfo | null>(null);
  // 예상 형세도 대국당 무료 횟수 + 형세 판단 사용권(AI 찬스와 따로 센다).
  const [estimateChance, setEstimateChance] = useState<AiChanceInfo | null>(null);
  // 무료 AI 찬스를 다 쓴 미연동 사용자에게 구글 연동 혜택(50회 사용권)을 알린다.
  const googleLinkEnabled = useGoogleLinkEnabled();
  const linkedAccount = useAuthStore((s) => Boolean(s.session?.account));
  const [chanceLinkDismissed, setChanceLinkDismissed] = useState(false);
  // 힌트 발견 유도 — A: 첫 대국 1회 코치마크, B: 같은 자리 장고 시 프롬프트.
  const [hintCoachmark, setHintCoachmark] = useState(false);
  const [hintHesitation, setHintHesitation] = useState(false);
  const hesitationShown = useRef(false);
  const [confirmResign, setConfirmResign] = useState(false);
  const [confirmPass, setConfirmPass] = useState(false);
  const [scoringDetail, setScoringDetail] =
    useState<ScoreResultMsg | null>(null);
  // Mid-game OGS-style estimate. Null until the user taps "예상 형세".
  const [estimate, setEstimate] = useState<EstimateResultMsg | null>(null);
  const [estimateLoading, setEstimateLoading] = useState(false);
  // Drives the heatmap overlay on Board for both estimate AND scoring sheets.
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [aiResigned, setAiResigned] = useState(false);
  // 시간패·중단으로 끝난 대국의 안내 창과 결과 표시.
  const [endReason, setEndReason] = useState<"timeout" | "abandoned" | null>(null);
  const [endNotice, setEndNotice] = useState(false);
  // 다른 탭이 같은 대국을 열어 서버가 이 소켓을 교체한 상태. 재연결은
  // 사용자가 "이 탭에서 이어두기"를 눌러 wsEpoch를 올릴 때만 한다.
  const [replaced, setReplaced] = useState(false);
  const [wsEpoch, setWsEpoch] = useState(0);
  // 착수 확인(2단계) — 터치 기기 기본. 첫 탭은 가착수, 같은 자리 재탭·확인
  // 버튼이 실제 착수. persist rehydrate 이후에만 선호값을 읽는다.
  const moveConfirmPref = useMovePref((s) => s.moveConfirm);
  const [confirmMode, setConfirmMode] = useState(false);
  useEffect(() => setConfirmMode(resolveMoveConfirm(moveConfirmPref)), [moveConfirmPref]);
  const [pendingMove, setPendingMove] = useState<{ x: number; y: number } | null>(null);
  // 기사 페르소나 인트로 — 첫 수 전까지만, 닫으면 그 대국에선 다시 안 뜬다.
  const [introDismissed, setIntroDismissed] = useState(false);
  // 기사 페르소나 한마디 — AI 착수 직후 상황(첫 수·따냄·우세·열세·주기)에 맞춰
  // 상대 캡션 자리에 잠깐 띄운다. persist rehydrate 뒤에만 선호값을 반영한다.
  const personaPref = usePersonaPref((s) => s.commentary);
  const [personaOn, setPersonaOn] = useState(true);
  useEffect(() => setPersonaOn(personaPref), [personaPref]);
  const [personaLine, setPersonaLine] = useState<string | null>(null);
  const personaState = useRef(initialCommentaryState());
  const personaTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const metaRef = useRef<GameMeta | null>(null);
  useEffect(() => {
    metaRef.current = meta;
  }, [meta]);
  const showPersonaLine = (line: string) => {
    if (personaTimer.current) clearTimeout(personaTimer.current);
    setPersonaLine(line);
    personaTimer.current = setTimeout(() => setPersonaLine(null), 8_000);
  };
  const [pendingLeave, setPendingLeave] = useState(false);
  const [kifuOpen, setKifuOpen] = useState(false);
  // Preferred kifu dialog size — persisted so the user's choice sticks
  // across game opens. 소/중/대 scale the dialog max-width so the board
  // has room without dominating the viewport.
  type KifuSize = "sm" | "md" | "lg";
  const [kifuSize, setKifuSize] = useState<KifuSize>(() => {
    if (typeof window === "undefined") return "md";
    const v = window.localStorage.getItem("baduk.kifuSize");
    return v === "sm" || v === "md" || v === "lg" ? v : "md";
  });
  useEffect(() => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem("baduk.kifuSize", kifuSize);
    }
  }, [kifuSize]);
  // Track the move_count we are optimistically anticipating. If the server
  // sends back a stale state (e.g. an initial handshake that arrived after
  // the user already clicked, or a reconnect mid-flight), we ignore its
  // board so the optimistic stone doesn't get wiped.
  const expectedMoveCount = useRef<number>(0);
  const [ready, setReady] = useState(false);

  useNavigationGuard({
    when: ready && !g.gameOver,
    onRequest: () => setPendingLeave(true),
  });

  // WS 첫 상태가 대국 정보 응답보다 먼저 오면, 늦게 온 응답이 판·시계를 초기화하지 않게 한다.
  const stateArrived = useRef(false);
  const loadMeta = useCallback(() => {
    api<GameMeta>(`/api/games/${gameId}`).then((detail) => {
      if (!stateArrived.current) resetGame(detail.board_size);
      setMeta(detail);
      setAiChance(detail.ai_chance ?? null);
      setEstimateChance(detail.estimate_chance ?? null);
    });
  }, [gameId, resetGame]);

  const showChanceLinkNudge =
    googleLinkEnabled &&
    !IS_APP_SHELL &&
    !linkedAccount &&
    !chanceLinkDismissed &&
    aiChance !== null &&
    !aiChance.unlimited &&
    aiChance.remaining === 0;

  // 연동은 새 탭에서 한다. 이 탭으로 돌아오면 세션·남은 횟수를 다시 읽어
  // 받은 사용권이 바로 버튼에 반영되게 한다.
  useEffect(() => {
    if (!showChanceLinkNudge) return;
    const onFocus = () => {
      api<Session>("/api/session").then(setSession).catch(() => undefined);
      api<GameMeta>(`/api/games/${gameId}`)
        .then((d) => {
          setAiChance(d.ai_chance ?? null);
          setEstimateChance(d.estimate_chance ?? null);
        })
        .catch(() => undefined);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [showChanceLinkNudge, gameId, setSession]);

  // A — 첫 대국 1회 힌트 코치마크. localStorage에 본 기록이 없으면 표시.
  useEffect(() => {
    try {
      if (window.localStorage.getItem("inkbaduk:hint-coachmark-seen") !== "1") {
        setHintCoachmark(true);
      }
    } catch {
      // localStorage 차단 시 코치마크 생략 — 핵심 흐름엔 영향 없음.
    }
  }, []);

  // B — 망설임 프롬프트. 사용자 차례에서 30초 장고 시 대국당 1회 노출.
  useEffect(() => {
    // 코치마크가 떠 있는 동안은 대기 — 두 안내가 동시에 쌓이지 않게 한다.
    if (
      !ready ||
      g.gameOver ||
      g.aiThinking ||
      hintCoachmark ||
      hesitationShown.current
    )
      return;
    const id = setTimeout(() => {
      setHintHesitation(true);
      hesitationShown.current = true;
    }, 30_000);
    return () => clearTimeout(id);
  }, [ready, g.gameOver, g.aiThinking, g.moveCount, hintCoachmark]);

  useEffect(() => {
    loadMeta();

    const ws = openGameWS(gameId, (msg: WSMessage) => {
      // 시계는 판 상태가 낡았다고 버려지는 메시지에서도 항상 최신이므로 먼저 반영한다.
      if ("clock" in msg && msg.clock !== undefined) {
        g.set({ clock: msg.clock ? { server: msg.clock, at: Date.now() } : null });
      }
      if (msg.type === "state") {
        stateArrived.current = true;
        // An undo deliberately decreases move_count; a bumped undo_count
        // tells us the server accepted an undo so we drop the stale-move
        // filter for this payload.
        const isUndoResponse =
          typeof msg.undo_count === "number" && msg.undo_count > g.undoCount;
        // Discard the state if it's a *stale* view that would undo an
        // in-flight move — i.e. the server's move_count is behind what
        // we already expect. Only the error path rolls back optimistics.
        if (!isUndoResponse && msg.move_count < expectedMoveCount.current) {
          return;
        }
        preOptimisticBoard.current = null;
        expectedMoveCount.current = msg.move_count;
        // If the server's side-to-move equals our current side-to-move,
        // the full user+AI round trip has landed — drop the thinking
        // indicator defensively in case the ai_move message is lost or
        // arrives out of order.
        const roundComplete = msg.to_move === g.toMove;
        g.set({
          boardSize: msg.board_size,
          board: msg.board,
          toMove: msg.to_move,
          moveCount: msg.move_count,
          captures: msg.captures,
          error: null,
          ...(roundComplete ? { aiThinking: false } : {}),
          ...(typeof msg.winrate_black === "number"
            ? {
                winrateBlack: msg.winrate_black,
                winrateBlackSmoothed: emaWinrate(
                  g.winrateBlackSmoothed,
                  msg.winrate_black,
                ),
              }
            : {}),
          ...(typeof msg.score_lead_black === "number"
            ? { scoreLeadBlack: msg.score_lead_black }
            : {}),
          ...(typeof msg.endgame_phase === "boolean"
            ? { endgamePhase: msg.endgame_phase }
            : {}),
          ...(typeof msg.undo_count === "number"
            ? { undoCount: msg.undo_count }
            : {}),
          ...(isUndoResponse ? { lastAiMove: null, aiThinking: false } : {}),
        });
        setReady(true);
      } else if (msg.type === "winrate") {
        g.set({
          winrateBlack: msg.winrate_black,
          winrateBlackSmoothed: emaWinrate(
            g.winrateBlackSmoothed,
            msg.winrate_black,
          ),
          ...(typeof msg.score_lead_black === "number"
            ? { scoreLeadBlack: msg.score_lead_black }
            : {}),
        });
      } else if (msg.type === "ai_move") {
        const c = msg.coord?.toLowerCase();
        if (msg.coord && c !== "pass" && c !== "resign") playStoneClick();
        if (c === "pass") {
          toast(t("game.aiPassed"));
        }
        g.set({ lastAiMove: msg.coord, aiThinking: false });
        // 페르소나 한마디 — 클로저의 g는 오래된 스냅샷이므로 store에서 직접 읽는다.
        const m = metaRef.current;
        if (m?.ai_player && c !== "resign") {
          const live = useGameStore.getState();
          const aiWinrate =
            typeof live.winrateBlack === "number"
              ? m.user_color === "black"
                ? 1 - live.winrateBlack
                : live.winrateBlack
              : null;
          const trigger = decideTrigger(
            {
              moveCount: Math.max(live.moveCount, expectedMoveCount.current),
              capturedByAi: msg.captures ?? 0,
              aiWinrate,
            },
            personaState.current,
          );
          const line = trigger ? pickPersonaLine(t, m.ai_player, trigger) : null;
          if (trigger && line) {
            personaState.current = markShown(
              personaState.current,
              Math.max(live.moveCount, expectedMoveCount.current),
              trigger,
            );
            showPersonaLine(line);
          }
        }
      } else if (msg.type === "score_result") {
        setScoringDetail(msg);
      } else if (msg.type === "estimate_result") {
        setEstimate(msg);
        if (msg.estimate_chance) setEstimateChance(msg.estimate_chance);
        // Auto-show the heatmap when the sheet opens — that's the whole
        // point of asking for an estimate, otherwise users see only the
        // numeric metrics and assume the heatmap is broken.
        setShowHeatmap(true);
        setEstimateLoading(false);
      } else if (msg.type === "game_over") {
        g.set({ gameOver: true, result: msg.result, aiThinking: false });
        if (msg.reason === "ai_resigned") setAiResigned(true);
        if (msg.reason === "timeout" || msg.reason === "abandoned") {
          // 시간을 넘긴 뒤 도착한 수는 기록되지 않는다 — 미리 그려 둔 돌을 되돌린다.
          if (preOptimisticBoard.current !== null) {
            g.set({ board: preOptimisticBoard.current });
            preOptimisticBoard.current = null;
            optimisticUserMove.current = null;
          }
          setEndReason(msg.reason);
          setEndNotice(true);
        }
      } else if (msg.type === "error") {
        if (msg.code === "SESSION_REPLACED") {
          // lib/ws.ts already stopped the retry loop. Freeze the board and
          // offer a manual takeover instead of fighting the other tab.
          setReplaced(true);
          setReady(false);
          g.set({ aiThinking: false });
          toast.error(t("errors.SESSION_REPLACED"));
          return;
        }
        if (msg.code === "estimate_limit_reached") {
          // 판 상태와 무관한 거절 — 낙관적 착수 되돌리기 없이 안내만 한다.
          setEstimateLoading(false);
          setEstimateChance(
            (c) =>
              msg.estimate_chance ??
              (c ? { ...c, free_remaining: 0, pass_remaining: 0, remaining: 0 } : c),
          );
          toast.error(t("errors.estimate_limit_reached"));
          return;
        }
        if (preOptimisticBoard.current !== null) {
          g.set({ board: preOptimisticBoard.current });
          preOptimisticBoard.current = null;
        }
        optimisticUserMove.current = null;
        // Clear the "last move" ring too — otherwise the red circle lingers
        // on the empty intersection the user just tried to click.
        g.set({ error: msg.code, aiThinking: false, lastAiMove: null });
        // Drop the optimistic advance so future state messages aren't
        // filtered out as stale.
        expectedMoveCount.current = g.moveCount;
        // An estimate request can fail on rate-limit; clear its spinner.
        setEstimateLoading(false);
        const errKey = msg.code && !/^\d+$/.test(msg.code) ? msg.code : "server_error";
        toast.error(t(`errors.${errKey}`));
      }
    }, {
      onAuthLost: () => {
        // Cookie/session no longer valid (purged after idle TTL, evicted by
        // another tab, or this game vanished). Stop the silent retry loop,
        // wipe local session state, and route back to the nickname gate.
        setSession(null);
        void setSessionToken(null);
        toast.error(t("errors.invalid_session"));
        router.replace("/");
      },
    });
    wsRef.current = ws;
    return () => {
      ws.close();
      g.reset();
      stateArrived.current = false;
      setReady(false);
      setAiResigned(false);
      setEndReason(null);
      setEndNotice(false);
      setScoringDetail(null);
      setEstimate(null);
      setEstimateLoading(false);
      setShowHeatmap(false);
      expectedMoveCount.current = 0;
      personaState.current = initialCommentaryState();
      if (personaTimer.current) clearTimeout(personaTimer.current);
      setPersonaLine(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId, wsEpoch]);

  // 상대 수가 오거나 대국이 끝나면 가착수는 의미를 잃는다.
  useEffect(() => {
    setPendingMove(null);
  }, [g.moveCount, g.gameOver, g.aiThinking]);

  const takeOverGame = () => {
    setReplaced(false);
    // Bumping the epoch re-runs the WS effect: the old (already closed)
    // socket is dropped and a fresh one evicts the other tab once.
    setWsEpoch((e) => e + 1);
  };

  const sendMove = (x: number, y: number) => {
    if (!ready || g.gameOver || g.aiThinking) return;
    const coord = xyToGtp(x, y, g.boardSize);
    const idx = y * g.boardSize + x;
    if (g.board[idx] !== ".") {
      g.set({ error: "OCCUPIED" });
      toast.error(t("errors.OCCUPIED"));
      return;
    }
    preOptimisticBoard.current = g.board;
    const userColor = g.toMove;
    // Resolve client-side captures so atari/catches vanish the instant the
    // user clicks — without this the captured stones linger on screen until
    // the server's authoritative state payload arrives.
    const newBoard = applyMoveWithCaptures(
      g.board,
      g.boardSize,
      x,
      y,
      userColor as "B" | "W",
    );
    optimisticUserMove.current = { x, y };
    // Reserve two move slots (user + AI) so a late initial-state payload
    // with a smaller move_count doesn't wipe the optimistic stone.
    expectedMoveCount.current = g.moveCount + 2;
    g.set({
      board: newBoard,
      aiThinking: true,
      error: null,
      lastAiMove: null,
    });
    setHint([]);
    setHintWinrate(null);
    playStoneClick();
    setPendingMove(null);
    wsRef.current?.send({ type: "move", coord });
    if (IS_APP_SHELL) {
      import("@capacitor/haptics")
        .then(({ Haptics, ImpactStyle }) =>
          Haptics.impact({ style: ImpactStyle.Light })
        )
        .catch(() => {});
    }
  };

  const pass = () => {
    // Confirmation dialog — if the AI passes in response, the game is
    // scored immediately. We want the user to think twice so they don't
    // accidentally end a game with yose plays still on the board.
    setConfirmPass(true);
  };
  const passConfirmed = () => {
    setConfirmPass(false);
    g.set({ aiThinking: true, error: null });
    wsRef.current?.send({ type: "pass" });
  };
  const undo = () => {
    if (g.undoCount >= UNDO_LIMIT) {
      toast.error(t("errors.UNDO_LIMIT_EXCEEDED"));
      return;
    }
    g.set({ error: null });
    wsRef.current?.send({ type: "undo", steps: 2 });
  };
  const requestScoring = () => {
    if (!g.endgamePhase) {
      toast.error(t("errors.NOT_IN_ENDGAME_PHASE"));
      return;
    }
    g.set({ error: null });
    wsRef.current?.send({ type: "score_request" });
  };
  const requestEstimate = () => {
    if (estimateLoading || g.gameOver || g.aiThinking) return;
    if (estimateChance?.remaining === 0) {
      toast.error(t("errors.estimate_limit_reached"));
      return;
    }
    setEstimateLoading(true);
    wsRef.current?.send({ type: "estimate_request" });
  };
  const handleBoardClick = (x: number, y: number) => {
    if (!confirmMode) {
      sendMove(x, y);
      return;
    }
    if (!ready || g.gameOver || g.aiThinking) return;
    if (g.board[y * g.boardSize + x] !== ".") {
      toast.error(t("errors.OCCUPIED"));
      return;
    }
    // 같은 자리를 다시 누르면 확정, 다른 자리면 가착수를 옮긴다.
    if (pendingMove && pendingMove.x === x && pendingMove.y === y) {
      sendMove(x, y);
      return;
    }
    setPendingMove({ x, y });
  };

  const resign = async () => {
    setConfirmResign(false);
    try {
      const summary = await api<{ result: string | null }>(
        `/api/games/${gameId}/resign`,
        { method: "POST" },
      );
      // The server records "W+R"/"B+R"; mirror it locally so the result
      // line isn't blank (the game_over WS event only fires for AI-driven
      // endings). Fall back to the user's colour if the body lacks it.
      const fallback = meta?.user_color === "white" ? "B+R" : "W+R";
      g.set({ gameOver: true, result: summary.result ?? fallback });
    } catch {
      toast.error(t("errors.validation"));
    }
  };
  const dismissCoachmark = () => {
    setHintCoachmark(false);
    try {
      window.localStorage.setItem("inkbaduk:hint-coachmark-seen", "1");
    } catch {
      // localStorage 차단 — 다음 대국에 다시 보일 뿐, 무해.
    }
  };

  const hintMe = async () => {
    if (hintLoading) return; // ignore double-taps
    // 힌트를 한 번 쓰면 안내 카드는 역할을 다한 것 — 모두 닫는다.
    if (hintCoachmark) dismissCoachmark();
    setHintHesitation(false);
    setHintLoading(true);
    try {
      const r = await api<{
        hints: { move: string; winrate: number; visits: number }[];
        winrate?: number;
        ai_chance?: AiChanceInfo | null;
      }>(`/api/games/${gameId}/hint`, { method: "POST" });
      if (r.ai_chance) setAiChance(r.ai_chance);
      setHint(r.hints);
      setHintWinrate(
        typeof r.winrate === "number"
          ? r.winrate
          : r.hints[0]?.winrate ?? null
      );
    } catch (e) {
      const key = errorMessageKey(e);
      if (key === "ai_chance_limit_reached") {
        setAiChance((c) =>
          c ? { ...c, free_remaining: 0, pass_remaining: 0, remaining: 0 } : c
        );
        toast.error(t("errors.ai_chance_limit_reached"));
      } else if (key === "rate_limited") {
        toast.error(t("errors.rate_limited"));
      } else {
        toast.error(t("errors.validation"));
      }
    } finally {
      setHintLoading(false);
    }
  };

  const lastMoveXy = useMemo(() => {
    if (g.lastAiMove) return gtpToXy(g.lastAiMove, g.boardSize);
    if (optimisticUserMove.current)
      return [optimisticUserMove.current.x, optimisticUserMove.current.y] as [
        number,
        number,
      ];
    return null;
  }, [g.lastAiMove, g.boardSize]);

  const overlay = useMemo(() => {
    return hint
      .slice(0, 3)
      .map((h, i) => {
        const xy = gtpToXy(h.move, g.boardSize);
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
      );
  }, [hint, g.boardSize]);

  const territoryMarkers = scoringDetail
    ? {
        black: scoringDetail.black_points,
        white: scoringDetail.white_points,
        dame: scoringDetail.dame_points,
        deadStones: scoringDetail.dead_stones,
      }
    : undefined;

  // Heatmap source: prefer the live mid-game estimate when both are open,
  // otherwise fall back to the scoring sheet's ownership read.
  const heatmapOwnership: number[] | undefined = useMemo(() => {
    if (!showHeatmap) return undefined;
    if (estimate && estimate.ownership.length > 0) return estimate.ownership;
    if (scoringDetail?.ownership && scoringDetail.ownership.length > 0)
      return scoringDetail.ownership;
    return undefined;
  }, [showHeatmap, estimate, scoringDetail]);

  return (
    <div className="flex flex-col gap-4 py-4 md:grid md:grid-cols-[minmax(0,1fr)_280px] md:grid-rows-[auto_1fr] md:gap-x-8 md:gap-y-6">
      <h1 className="sr-only">{t("game.playTitle")}</h1>
      <div className="flex flex-col gap-4 md:row-span-2">
        <PlayerCaption
          color={meta?.user_color === "black" ? "white" : "black"}
          name={
            meta?.ai_player
              ? t(`game.players.${meta.ai_player}.name`)
              : "KataGo"
          }
          rank={
            meta
              ? `${formatRank(meta.ai_rank, locale)} · ${t(`game.aiStyleName.${meta.ai_style}`)}`
              : t("game.aiRank")
          }
          subtitle={
            g.aiThinking
              ? t("game.thinking")
              : personaOn && personaLine
                ? `“${personaLine}”`
                : ""
          }
        />
        {personaOn && meta?.ai_player && ready && g.moveCount === 0 && !g.gameOver && !introDismissed && (
          <PersonaIntro
            playerId={meta.ai_player as PlayerId}
            rankLabel={`${formatRank(meta.ai_rank, locale)} · ${t(`game.aiStyleName.${meta.ai_style}`)}`}
            onDismiss={() => setIntroDismissed(true)}
          />
        )}
        <Board
          size={g.boardSize}
          board={g.board}
          lastMove={
            lastMoveXy ? { x: lastMoveXy[0], y: lastMoveXy[1] } : null
          }
          onClick={handleBoardClick}
          disabled={!ready || g.aiThinking || g.gameOver}
          overlay={overlay}
          territoryMarkers={territoryMarkers}
          ownership={heatmapOwnership}
          pendingMove={confirmMode ? pendingMove : null}
          pendingColor={g.toMove === "W" ? "W" : "B"}
          maxSize={PLAY_BOARD_MAX}
        />
        {confirmMode && pendingMove && !g.gameOver && !g.aiThinking && (
          <div
            role="status"
            className="flex flex-wrap items-center gap-3 rounded-sm border border-ink-faint bg-paper-deep px-3 py-2 font-sans text-sm"
          >
            <span className="text-ink">
              {t("game.moveConfirm.prompt", {
                coord: xyToGtp(pendingMove.x, pendingMove.y, g.boardSize),
              })}
            </span>
            <div className="ml-auto flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => setPendingMove(null)}>
                {t("game.cancel")}
              </Button>
              <Button size="sm" onClick={() => sendMove(pendingMove.x, pendingMove.y)}>
                {t("game.moveConfirm.confirm")}
              </Button>
            </div>
          </div>
        )}
        <div className="flex items-center justify-between gap-3">
          <PlayerCaption
            color={meta?.user_color === "white" ? "white" : "black"}
            name={nickname ?? t("game.you")}
            rank={t("game.yourRank")}
            subtitle={
              (meta?.user_color === "white" ? g.toMove === "W" : g.toMove === "B") &&
              !g.gameOver &&
              !g.aiThinking
                ? t("game.yourTurn")
                : ""
            }
          />
          {g.clock && !g.gameOver && (
            <GameClock
              clock={g.clock}
              frozen={g.aiThinking}
              onExpire={() => wsRef.current?.send({ type: "clock_check" })}
            />
          )}
        </div>

        {replaced && (
          <div
            role="alert"
            className="border border-danger bg-paper-deep px-3 py-2 flex flex-wrap items-center gap-3 font-sans text-sm"
          >
            <span className="text-ink leading-relaxed">
              {t("game.wsReplaced.message")}
            </span>
            <Button
              variant="outline"
              size="sm"
              className="ml-auto shrink-0"
              onClick={takeOverGame}
            >
              {t("game.wsReplaced.action")}
            </Button>
          </div>
        )}

        {hintCoachmark && !g.gameOver && (
          <HintNudge
            message={t("game.hintCoachmark", { n: aiChance?.free_per_game ?? 3 })}
            onDismiss={dismissCoachmark}
            dismissLabel={t("game.hintNudgeDismiss")}
          />
        )}
        {hintHesitation && !g.gameOver && !g.aiThinking && aiChance?.remaining !== 0 && (
          <HintNudge
            message={t("game.hintHesitation")}
            actionLabel={t("game.hint")}
            onAction={hintMe}
            onDismiss={() => setHintHesitation(false)}
            dismissLabel={t("game.hintNudgeDismiss")}
          />
        )}

        {g.gameOver && (
          <>
            <div className="rounded-sm border border-ink-faint bg-paper-deep p-4 font-serif text-lg flex items-center">
              <span>
                {endReason === "abandoned"
                  ? t("game.abandoned.title")
                  : `${t("game.result")}: ${formatGameResult(g.result, locale)}`}
              </span>
              <button
                type="button"
                className="ml-3 font-sans text-xs font-semibold tracking-label text-accent hover:underline"
                onClick={() => setKifuOpen(true)}
              >
                {t("game.viewKifu")}
              </button>
            </div>
            {endReason !== "abandoned" && <ResultShare
              gameId={gameId}
              size={g.boardSize}
              board={g.board}
              moveCount={g.moveCount}
              title={t("game.share.cardTitle", {
                nickname: nickname ?? t("game.you"),
                opponent: meta?.ai_player
                  ? t(`game.players.${meta.ai_player}.name`)
                  : t("game.share.vsFallback"),
              })}
              subtitle={
                meta
                  ? `${g.boardSize}×${g.boardSize} · ${formatRank(meta.ai_rank, locale)} · ${t(`game.aiStyleName.${meta.ai_style}`)}`
                  : `${g.boardSize}×${g.boardSize}`
              }
              resultText={formatGameResult(g.result, locale)}
              lastMove={lastMoveXy ? { x: lastMoveXy[0], y: lastMoveXy[1] } : null}
            />}
            <SaveGamesNudge variant="afterGame" />
          </>
        )}
      </div>

      <aside
        className="flex flex-col gap-6 md:col-start-2 md:row-start-2"
        aria-label={t("game.sidebarLabel")}
      >
        <AnalysisDensityToggle />
        {hint.length > 0 && hintWinrate !== null ? (
          <AnalysisOverlay topMoves={hint} winrate={hintWinrate} />
        ) : (
          <StatFigure value={g.moveCount} label={t("game.move")} />
        )}
        {showAnalyst && (
          <>
            <RuleDivider label={t("game.winrate")} />
            <WinrateBar
              value={g.winrateBlackSmoothed ?? g.winrateBlack}
              blackLabel={t("game.winrateBlack")}
              whiteLabel={t("game.winrateWhite")}
            />
            {typeof g.scoreLeadBlack === "number" && (
              <div className="font-mono text-xs tabular-nums text-ink-mute text-center -mt-1">
                {(() => {
                  const lead = g.scoreLeadBlack;
                  if (Math.abs(lead) < 0.05) return t("game.evenPosition");
                  const prefix = lead > 0 ? "B+" : "W+";
                  return `${prefix}${Math.abs(lead).toFixed(1)}`;
                })()}
              </div>
            )}
          </>
        )}
        <RuleDivider label={t("game.info")} />
        <DataBlock
          label={t("game.captures")}
          value={`● ${g.captures?.B ?? 0}  ○ ${g.captures?.W ?? 0}`}
        />
        <DataBlock
          label={t("game.toMove")}
          value={g.toMove === "B" ? t("game.colorBlack") : t("game.colorWhite")}
        />
        <RuleDivider label={t("settings.boardBg")} />
        <BoardBgSwitcher compact />
        <SoundToggle />
      </aside>

      {/* 조작 버튼 — 모바일은 화면 아래에 붙는 바, md 이상은 오른쪽 패널 맨 위.
          한 번만 렌더해 단축키 리스너가 중복 등록되지 않게 하고, 위치는 CSS로만
          바꾼다. 대국이 끝나면 모바일에선 결과 영역을 가리지 않도록 숨긴다. */}
      <div
        className={cn(
          "sticky bottom-0 z-30 -mx-4 border-t border-ink-faint bg-paper px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]",
          "md:static md:z-auto md:col-start-2 md:row-start-1 md:mx-0 md:border-0 md:bg-transparent md:p-0",
          g.gameOver && "max-md:hidden",
        )}
      >
          <GameControls
            onPass={pass}
            onResign={() => setConfirmResign(true)}
            onUndo={undo}
            onHint={hintMe}
            onScoreRequest={requestScoring}
            onEstimate={requestEstimate}
            disabled={g.gameOver || g.aiThinking || replaced}
            undosRemaining={Math.max(0, UNDO_LIMIT - g.undoCount)}
            hintsRemaining={aiChance ? aiChance.remaining : undefined}
            hintLinkNudge={
              showChanceLinkNudge && !g.gameOver
                ? {
                    message: t("game.chanceLinkNudge"),
                    actionLabel: t("game.chanceLinkAction"),
                    href: `${GOOGLE_START}?next=/settings`,
                    onDismiss: () => setChanceLinkDismissed(true),
                    dismissLabel: t("game.hintNudgeDismiss"),
                  }
                : null
            }
            hintBreakdown={
              aiChance
                ? {
                    free: aiChance.free_remaining,
                    pass: aiChance.pass_remaining,
                    unlimited: aiChance.unlimited,
                  }
                : null
            }
            scoringAvailable={g.endgamePhase && !g.gameOver}
            hintLoading={hintLoading}
            estimateLoading={estimateLoading}
            estimatesRemaining={estimateChance ? estimateChance.remaining : undefined}
            estimateBreakdown={
              estimateChance
                ? { free: estimateChance.free_remaining, pass: estimateChance.pass_remaining }
                : null
            }
          />
      </div>

      <Dialog open={confirmPass} onOpenChange={setConfirmPass}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("game.confirmPassTitle")}</DialogTitle>
            <DialogDescription>
              {t("game.confirmPassDesc")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirmPass(false)}>
              {t("game.cancel")}
            </Button>
            <Button onClick={passConfirmed}>
              {t("game.pass")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmResign} onOpenChange={setConfirmResign}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("game.confirmResignTitle")}</DialogTitle>
            <DialogDescription>
              {t("game.confirmResignDesc")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirmResign(false)}>
              {t("game.cancel")}
            </Button>
            <Button variant="destructive" onClick={resign}>
              {t("game.resign")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={pendingLeave}
        onOpenChange={(open) => {
          if (!open) {
            setPendingLeave(false);
            resolveNavigation(false);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("game.unloadGuardTitle")}</DialogTitle>
            <DialogDescription>
              {t(
                g.clock && !g.clock.server.unlimited
                  ? "game.unloadGuardClock"
                  : "game.unloadGuardBody",
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              onClick={() => {
                setPendingLeave(false);
                resolveNavigation(false);
              }}
            >
              {t("game.unloadGuardCancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setPendingLeave(false);
                resolveNavigation(true);
              }}
            >
              {t("game.unloadGuardConfirm")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={endNotice} onOpenChange={setEndNotice}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t(`game.${endReason ?? "timeout"}.title`)}</DialogTitle>
            <DialogDescription>{t(`game.${endReason ?? "timeout"}.body`)}</DialogDescription>
          </DialogHeader>
          <div className="flex justify-end">
            <Button onClick={() => setEndNotice(false)}>{t("game.confirm")}</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={aiResigned}
        onOpenChange={(open) => {
          if (!open) setAiResigned(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("game.aiResignedTitle")}</DialogTitle>
            <DialogDescription className="font-serif text-xl text-ink">
              {t("game.aiResignedBody")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end">
            <Button onClick={() => setAiResigned(false)}>
              {t("game.confirm")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Sheet
        modal={false}
        open={scoringDetail !== null}
        onOpenChange={(open) => {
          if (!open) setScoringDetail(null);
        }}
      >
        <SheetContent
          side="right"
          overlay={false}
          className="w-full sm:max-w-sm"
        >
          <div className="flex flex-col gap-1 mb-2">
            <SheetTitle className="font-serif text-lg font-semibold text-ink">
              {scoringDetail?.reason === "ai_passed"
                ? t("game.aiPassedScoredTitle")
                : t("game.scoringBreakdown")}
            </SheetTitle>
            <SheetDescription className="font-serif text-2xl text-ink">
              {formatGameResult(scoringDetail?.result, locale)}
            </SheetDescription>
          </div>
          {scoringDetail && (
            <div className="flex flex-col gap-3 font-mono tabular-nums text-sm mt-4">
              <div className="grid grid-cols-3 gap-2 border-b border-ink-faint pb-2">
                <span className="text-ink-mute">{t("game.blackTerritory")}</span>
                <span className="text-right">{scoringDetail.black_territory}</span>
                <span className="text-right text-ink-mute">
                  +{scoringDetail.black_captures} {t("game.blackCaptures")}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 border-b border-ink-faint pb-2">
                <span className="text-ink-mute">{t("game.whiteTerritory")}</span>
                <span className="text-right">{scoringDetail.white_territory}</span>
                <span className="text-right text-ink-mute">
                  +{scoringDetail.white_captures} {t("game.whiteCaptures")}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 border-b border-ink-faint pb-2">
                <span className="text-ink-mute">{t("game.komiLabel")}</span>
                <span />
                <span className="text-right">+{scoringDetail.komi}</span>
              </div>
              <div className="grid grid-cols-3 gap-2 font-semibold">
                <span>{t("game.totalLabel")}</span>
                <span className="text-right">● {scoringDetail.black_score}</span>
                <span className="text-right">○ {scoringDetail.white_score}</span>
              </div>
            </div>
          )}
          {scoringDetail?.ownership && scoringDetail.ownership.length > 0 && (
            <div className="mt-4 flex items-center justify-between border-t border-ink-faint pt-3">
              <span className="font-sans text-xs font-semibold tracking-label text-ink-mute">
                {t("game.heatmapToggle")}
              </span>
              <Button
                variant="outline"
                onClick={() => setShowHeatmap((v) => !v)}
                aria-pressed={showHeatmap}
                className="h-8 px-3 text-xs"
              >
                {showHeatmap ? t("game.heatmapOff") : t("game.heatmapOn")}
              </Button>
            </div>
          )}
          <div className="flex justify-end mt-6">
            <Button onClick={() => setScoringDetail(null)}>
              {t("game.close")}
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      <Sheet
        modal={false}
        open={estimate !== null}
        onOpenChange={(open) => {
          if (!open) {
            setEstimate(null);
            // Hide the heatmap on close unless the score sheet is also open.
            if (!scoringDetail) setShowHeatmap(false);
          }
        }}
      >
        <SheetContent
          side="right"
          overlay={false}
          className="w-full sm:max-w-sm"
        >
          <div className="flex flex-col gap-1 mb-2">
            <SheetTitle className="font-serif text-lg font-semibold text-ink">
              {t("game.estimateTitle")}
            </SheetTitle>
            <SheetDescription className="font-mono text-2xl tabular-nums text-ink">
              {estimate
                ? `${(estimate.winrate_black * 100).toFixed(1)}%`
                : ""}
            </SheetDescription>
          </div>
          {estimate && (
            <div className="flex flex-col gap-3 font-mono tabular-nums text-sm mt-4">
              <div className="grid grid-cols-2 gap-2 border-b border-ink-faint pb-2">
                <span className="text-ink-mute">{t("game.estimateWinrate")}</span>
                <span className="text-right">
                  {(estimate.winrate_black * 100).toFixed(1)}%
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <span className="text-ink-mute">{t("game.estimateScoreLead")}</span>
                <span className="text-right">
                  {(() => {
                    const lead = estimate.score_lead_black;
                    if (Math.abs(lead) < 0.05) return t("game.evenPosition");
                    const prefix = lead > 0 ? "B+" : "W+";
                    return `${prefix}${Math.abs(lead).toFixed(1)}`;
                  })()}
                </span>
              </div>
            </div>
          )}
          <div className="mt-4 flex items-center justify-between border-t border-ink-faint pt-3">
            <span className="font-sans text-xs font-semibold tracking-label text-ink-mute">
              {t("game.heatmapToggle")}
            </span>
            <Button
              variant="outline"
              onClick={() => setShowHeatmap((v) => !v)}
              aria-pressed={showHeatmap}
              className="h-8 px-3 text-xs"
            >
              {showHeatmap ? t("game.heatmapOn") : t("game.heatmapOff")}
            </Button>
          </div>
          <div className="flex justify-end mt-6">
            <Button
              onClick={() => {
                setEstimate(null);
                if (!scoringDetail) setShowHeatmap(false);
              }}
            >
              {t("game.close")}
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      <Dialog
        open={kifuOpen}
        onOpenChange={(open) => {
          if (!open) setKifuOpen(false);
        }}
      >
        <DialogContent
          className={
            "flex flex-col gap-0 overflow-hidden max-h-[90dvh] " +
            (kifuSize === "lg"
              ? "max-w-5xl"
              : kifuSize === "sm"
              ? "max-w-xl"
              : "max-w-3xl")
          }
        >
          <DialogHeader className="shrink-0">
            <div className="flex items-center justify-between gap-3">
              <DialogTitle>{t("game.kifuDialogTitle")}</DialogTitle>
              <div
                role="radiogroup"
                aria-label={t("review.dialogSize")}
                className="flex items-center gap-1 font-sans text-[10px] sm:text-xs tracking-tight"
              >
                {(["sm", "md", "lg"] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    role="radio"
                    aria-checked={kifuSize === s}
                    onClick={() => setKifuSize(s)}
                    className={
                      "px-2 py-1 border transition-base " +
                      (kifuSize === s
                        ? "border-accent text-accent bg-paper-deep"
                        : "border-ink-faint text-ink-mute hover:border-ink-mute")
                    }
                  >
                    {t(`review.size.${s}`)}
                  </button>
                ))}
              </div>
            </div>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pt-4">
            {kifuOpen && <ReviewPlayer gameId={gameId} />}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
