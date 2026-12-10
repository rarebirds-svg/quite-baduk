// 진행 중 대국 복기의 실시간 반영 — 폴링, 위치 따라가기, 종료 후 정지를 검증한다.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, renderHook, screen } from "@testing-library/react";
import { useState } from "react";
import {
  LIVE_POLL_MS,
  firstMoveDiff,
  gameSignature,
  useFollowLatest,
  useLiveGame,
  type LiveGameBase,
  type LiveMove,
} from "../../lib/hooks/useLiveGame";

const apiMock = vi.hoisted(() => vi.fn());
vi.mock("../../lib/api", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../lib/api")>();
  return { ...mod, api: apiMock };
});

function mv(n: number, coord: string): LiveMove {
  return { move_number: n, color: n % 2 === 1 ? "B" : "W", coord, is_undone: false };
}
const COORDS = ["D4", "Q16", "C3", "R17", "E5", "O3"];
function g(count: number, status = "active", result: string | null = null): LiveGameBase {
  return {
    id: 1,
    status,
    result,
    moves: COORDS.slice(0, count).map((c, i) => mv(i + 1, c)),
  };
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  apiMock.mockReset();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("useLiveGame", () => {
  it("진행 중 대국은 주기적으로 다시 불러와 새 수를 반영한다", async () => {
    apiMock.mockResolvedValueOnce(g(2)).mockResolvedValueOnce(g(4));
    const { result } = renderHook(() => useLiveGame<LiveGameBase>(1));
    await flush();
    expect(result.current.game?.moves).toHaveLength(2);
    expect(result.current.isLive).toBe(true);

    await act(async () => {
      vi.advanceTimersByTime(LIVE_POLL_MS);
    });
    await flush();
    expect(result.current.game?.moves).toHaveLength(4);
    expect(apiMock).toHaveBeenCalledTimes(2);
  });

  it("대국이 끝나면 폴링을 멈춘다", async () => {
    apiMock.mockResolvedValueOnce(g(2)).mockResolvedValueOnce(g(3, "finished", "B+R"));
    const { result } = renderHook(() => useLiveGame<LiveGameBase>(1));
    await flush();
    await act(async () => {
      vi.advanceTimersByTime(LIVE_POLL_MS);
    });
    await flush();
    expect(result.current.isLive).toBe(false);
    expect(result.current.game?.result).toBe("B+R");
    await act(async () => {
      vi.advanceTimersByTime(LIVE_POLL_MS * 3);
    });
    expect(apiMock).toHaveBeenCalledTimes(2);
  });

  it("끝난 대국은 폴링하지 않는다", async () => {
    apiMock.mockResolvedValue(g(3, "finished", "W+1.5"));
    renderHook(() => useLiveGame<LiveGameBase>(1));
    await flush();
    await act(async () => {
      vi.advanceTimersByTime(LIVE_POLL_MS * 3);
    });
    expect(apiMock).toHaveBeenCalledTimes(1);
  });

  it("변화가 없으면 같은 객체를 유지한다", async () => {
    apiMock.mockResolvedValueOnce(g(2)).mockResolvedValueOnce(g(2));
    const { result } = renderHook(() => useLiveGame<LiveGameBase>(1));
    await flush();
    const first = result.current.game;
    await act(async () => {
      vi.advanceTimersByTime(LIVE_POLL_MS);
    });
    await flush();
    expect(result.current.game).toBe(first);
  });

  it("폴링 중 오류는 마지막 상태를 유지한다", async () => {
    apiMock.mockResolvedValueOnce(g(2)).mockRejectedValueOnce(new Error("net"));
    const { result } = renderHook(() => useLiveGame<LiveGameBase>(1));
    await flush();
    await act(async () => {
      vi.advanceTimersByTime(LIVE_POLL_MS);
    });
    await flush();
    expect(result.current.error).toBeNull();
    expect(result.current.game?.moves).toHaveLength(2);
  });
});

function Follower({ count, start }: { count: number | null; start: number }) {
  const [idx, setIdx] = useState(start);
  useFollowLatest(count, setIdx);
  return <span data-testid="idx">{idx}</span>;
}

describe("useFollowLatest", () => {
  it("마지막 수를 보던 중이면 새 마지막 수로 따라간다", () => {
    const { rerender } = render(<Follower count={2} start={2} />);
    rerender(<Follower count={4} start={2} />);
    expect(screen.getByTestId("idx").textContent).toBe("4");
  });

  it("지난 수를 보던 중이면 위치를 옮기지 않는다", () => {
    const { rerender } = render(<Follower count={5} start={1} />);
    rerender(<Follower count={7} start={1} />);
    expect(screen.getByTestId("idx").textContent).toBe("1");
  });

  it("무르기로 수가 줄면 범위 안으로 당긴다", () => {
    const { rerender } = render(<Follower count={5} start={5} />);
    rerender(<Follower count={3} start={5} />);
    expect(screen.getByTestId("idx").textContent).toBe("3");
  });
});

describe("helpers", () => {
  it("firstMoveDiff는 처음 달라지는 수를 찾는다", () => {
    expect(firstMoveDiff(g(3).moves, g(3).moves)).toBe(-1);
    expect(firstMoveDiff(g(3).moves, g(5).moves)).toBe(3);
    expect(firstMoveDiff(g(4).moves, g(2).moves)).toBe(2);
    const changed = g(3).moves.map((m, i) => (i === 1 ? { ...m, coord: "K10" } : m));
    expect(firstMoveDiff(g(3).moves, changed)).toBe(1);
  });

  it("gameSignature는 결과·수순 변화를 구분한다", () => {
    expect(gameSignature(g(2))).toBe(gameSignature(g(2)));
    expect(gameSignature(g(2))).not.toBe(gameSignature(g(3)));
    expect(gameSignature(g(2))).not.toBe(gameSignature(g(2, "finished", "B+R")));
  });
});
