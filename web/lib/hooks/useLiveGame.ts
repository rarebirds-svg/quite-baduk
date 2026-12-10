"use client";
// 복기 화면용 대국 로더 — 진행 중(status=active) 대국이면 주기적으로 다시 불러와
// 새 수를 반영한다. 끝난 대국은 한 번만 불러오고 폴링하지 않는다.
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { api } from "../api";

export const LIVE_POLL_MS = 4000;

export interface LiveMove {
  move_number: number;
  color: "B" | "W";
  coord: string | null;
  is_undone: boolean;
}

export interface LiveGameBase {
  id: number;
  status?: string;
  result: string | null;
  moves: LiveMove[];
}

/** 화면에 영향을 주는 필드만으로 만든 비교 키. 같으면 setState를 건너뛴다. */
export function gameSignature(g: LiveGameBase): string {
  const moves = g.moves
    .map((m) => `${m.color}${m.coord ?? "-"}${m.is_undone ? "u" : ""}`)
    .join(",");
  return `${g.status ?? ""}|${g.result ?? ""}|${moves}`;
}

export function isLiveStatus(status: string | undefined): boolean {
  return status === "active";
}

export interface LiveGameState<T> {
  game: T | null;
  error: string | null;
  isLive: boolean;
}

export function useLiveGame<T extends LiveGameBase>(
  gameId: number,
  pollMs: number = LIVE_POLL_MS,
): LiveGameState<T> {
  const [game, setGame] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const activeId = useRef(gameId);
  const sigRef = useRef<string | null>(null);

  const fetchGame = useCallback(
    async (initial: boolean) => {
      const id = gameId;
      try {
        const g = await api<T>(`/api/games/${id}`);
        if (activeId.current !== id) return;
        const sig = gameSignature(g);
        if (sig === sigRef.current) return;
        sigRef.current = sig;
        setGame(g);
        setError(null);
      } catch {
        if (activeId.current !== id) return;
        // 폴링 중 일시 오류는 무시하고 마지막 상태를 유지한다.
        if (initial) setError("load_failed");
      }
    },
    [gameId],
  );

  useEffect(() => {
    activeId.current = gameId;
    sigRef.current = null;
    setGame(null);
    setError(null);
    void fetchGame(true);
  }, [gameId, fetchGame]);

  // gameId가 바뀐 직후 한 렌더 동안 이전 대국이 보이지 않도록 걸러낸다.
  const current = game && game.id === gameId ? game : null;
  const isLive = isLiveStatus(current?.status);

  useEffect(() => {
    if (!isLive) return;
    const tick = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void fetchGame(false);
    };
    const id = setInterval(tick, pollMs);
    // 탭으로 돌아오면 다음 주기를 기다리지 않고 바로 따라잡는다.
    const onVisible = () => {
      if (document.visibilityState === "visible") void fetchGame(false);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [isLive, fetchGame, pollMs]);

  return { game: current, error, isLive };
}

/**
 * 수가 늘거나 줄었을 때 현재 위치를 조정한다.
 * - 마지막 수를 보고 있었으면 새 마지막 수로 따라간다.
 * - 지난 수를 보고 있었으면 그 자리에 둔다(강제 이동하지 않음).
 * - 무르기로 수가 줄면 범위 안으로만 당긴다.
 */
export function useFollowLatest(
  moveCount: number | null,
  setIdx: Dispatch<SetStateAction<number>>,
): void {
  const prev = useRef<number | null>(null);
  useEffect(() => {
    const before = prev.current;
    prev.current = moveCount;
    if (moveCount === null || before === null || before === moveCount) return;
    setIdx((i) => (i >= before ? moveCount : Math.min(i, moveCount)));
  }, [moveCount, setIdx]);
}

/** 두 수순이 처음 달라지는 인덱스(0부터). 같으면 -1. */
export function firstMoveDiff(a: LiveMove[], b: LiveMove[]): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i];
    const y = b[i];
    if (x.color !== y.color || x.coord !== y.coord || x.is_undone !== y.is_undone) return i;
  }
  return a.length === b.length ? -1 : n;
}
