// 진행 중 대국을 복기 패널로 볼 때 새 수가 실시간으로 반영되는지 검증한다.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import ReviewPlayer from "../../components/ReviewPlayer";
import { FOLLOW_STEP_MS, LIVE_POLL_MS } from "../../lib/hooks/useLiveGame";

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

const COORDS = ["D4", "Q16", "C3", "R17", "E5", "O3"];
function game(count: number, status = "active", result: string | null = null) {
  return {
    id: 9,
    board_size: 19,
    handicap: 0,
    status,
    result,
    user_color: "black",
    moves: COORDS.slice(0, count).map((c, i) => ({
      move_number: i + 1,
      color: i % 2 === 0 ? "B" : "W",
      coord: c,
      is_undone: false,
    })),
  };
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}
async function tick() {
  await act(async () => {
    vi.advanceTimersByTime(LIVE_POLL_MS);
  });
  await flush();
}

async function step() {
  await act(async () => {
    vi.advanceTimersByTime(FOLLOW_STEP_MS);
  });
}

beforeEach(() => {
  apiMock.mockReset();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("ReviewPlayer — 진행 중 대국", () => {
  it("현재 국면에서 시작하고 새 수를 따라간다", async () => {
    apiMock.mockResolvedValueOnce(game(2)).mockResolvedValueOnce(game(4));
    render(<ReviewPlayer gameId={9} />);
    await flush();
    expect(screen.getByText(/2 \/ 2/)).toBeTruthy();
    await tick();
    // 사람 착수 + AI 응수가 함께 와도 한 수씩 놓는다. 따라가는 동안 뒤처짐 안내는 숨긴다.
    expect(screen.getByText(/2 \/ 4/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /현재 국면으로|Jump to latest/ })).toBeNull();
    await step();
    expect(screen.getByText(/3 \/ 4/)).toBeTruthy();
    await step();
    expect(screen.getByText(/4 \/ 4/)).toBeTruthy();
  });

  it("지난 수를 보는 중에는 위치를 지키고 따라잡기 버튼을 보여 준다", async () => {
    apiMock.mockResolvedValueOnce(game(2)).mockResolvedValueOnce(game(4));
    render(<ReviewPlayer gameId={9} />);
    await flush();
    const slider = screen.getByRole("slider");
    fireEvent.change(slider, { target: { value: "1" } });
    await tick();
    expect(screen.getByText(/1 \/ 4/)).toBeTruthy();
    const toLive = screen.getByRole("button", { name: /현재 국면으로|Jump to latest/ });
    fireEvent.click(toLive);
    expect(screen.getByText(/4 \/ 4/)).toBeTruthy();
  });
});
