// 복기 일괄 분석이 429(분당 한도)를 만나면 기다렸다가 다시 요청하는지 검증한다.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import ReviewPlayer, { RATE_LIMIT_RETRY_MS } from "../../components/ReviewPlayer";
import { ApiError } from "../../lib/api";

const apiMock = vi.hoisted(() => vi.fn());
vi.mock("../../lib/api", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../lib/api")>();
  return { ...mod, api: apiMock };
});
vi.mock("../../lib/soundfx", () => ({
  isStoneSoundEnabled: () => false,
  setStoneSoundEnabled: () => {},
  playStoneClick: () => {},
}));

const GAME = {
  id: 9,
  board_size: 19,
  handicap: 0,
  status: "finished",
  result: "B+R",
  user_color: "black",
  moves: ["D4", "Q16"].map((c, i) => ({
    move_number: i + 1,
    color: i % 2 === 0 ? "B" : "W",
    coord: c,
    is_undone: false,
  })),
};

async function flush() {
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
}

function analyzeCalls(moveNum: number): number {
  return apiMock.mock.calls.filter(
    ([path]) => path === `/api/games/9/analyze?moveNum=${moveNum}`,
  ).length;
}

beforeEach(() => {
  apiMock.mockReset();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("ReviewPlayer — 일괄 분석 한도 초과", () => {
  it("429를 받은 국면은 완료로 세지 않고 기다렸다가 다시 요청한다", async () => {
    let limited = true;
    apiMock.mockImplementation(async (path: string) => {
      if (!path.includes("/analyze")) return GAME;
      if (path.endsWith("moveNum=1") && limited) throw new ApiError(429, "rate_limited");
      return { winrate: 0.5, top_moves: [] };
    });
    render(<ReviewPlayer gameId={9} autoplay={false} />);
    await flush();
    fireEvent.click(screen.getAllByRole("radio")[1]);
    await flush();

    // 국면 0은 끝났고 국면 1은 429로 대기 중이다. 뒤 국면으로 넘어가지 않는다.
    expect(analyzeCalls(0)).toBe(1);
    expect(analyzeCalls(1)).toBe(1);
    expect(analyzeCalls(2)).toBe(0);
    expect(screen.getAllByText(/1\s*\/\s*3/).length).toBeGreaterThan(0);

    limited = false;
    await act(async () => {
      vi.advanceTimersByTime(RATE_LIMIT_RETRY_MS);
    });
    await flush();

    expect(analyzeCalls(1)).toBe(2);
    expect(analyzeCalls(2)).toBe(1);
    expect(screen.queryByText(/\d\s*\/\s*3/)).toBeNull();
  });

  it("429가 아닌 실패는 다시 요청하지 않고 다음 국면으로 넘어간다", async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (!path.includes("/analyze")) return GAME;
      if (path.endsWith("moveNum=1")) throw new ApiError(403, "forbidden");
      return { winrate: 0.5, top_moves: [] };
    });
    render(<ReviewPlayer gameId={9} autoplay={false} />);
    await flush();
    fireEvent.click(screen.getAllByRole("radio")[1]);
    await flush();
    await act(async () => {
      vi.advanceTimersByTime(RATE_LIMIT_RETRY_MS * 2);
    });
    await flush();

    expect(analyzeCalls(1)).toBe(1);
    expect(analyzeCalls(2)).toBe(1);
  });
});
