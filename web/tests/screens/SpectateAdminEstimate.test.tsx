// 관전 화면의 관리자 전용 형세판단 — 일반 관전자에겐 없고, 관리자는 지금 국면 기준으로 요청한다.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import SpectateWatchScreen from "../../components/screens/SpectateWatchScreen";
import { useAuthStore } from "../../store/authStore";

const apiMock = vi.hoisted(() => vi.fn());
vi.mock("../../lib/api", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../lib/api")>();
  return { ...mod, api: apiMock };
});

const GAME = {
  id: 5,
  board_size: 9,
  handicap: 0,
  status: "finished",
  result: "B+R",
  user_color: "black",
  user_nickname: "tester",
  moves: ["E5", "C3", "G7"].map((c, i) => ({
    move_number: i + 1,
    color: i % 2 === 0 ? "B" : "W",
    coord: c,
    is_undone: false,
  })),
};

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  apiMock.mockReset();
  apiMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.includes("/estimate")) {
      const { upto } = JSON.parse(String(init?.body));
      return { upto, winrate_black: 0.625, score_lead_black: 3.4, ownership: Array(81).fill(0) };
    }
    if (url.includes("/presence")) return { total: 0, guests: 0, viewers: [], heartbeat_sec: 10 };
    return GAME;
  });
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  useAuthStore.setState({ isAdmin: false });
});

const estimateCalls = () => apiMock.mock.calls.filter(([u]) => String(u).includes("/estimate"));

describe("SpectateWatchScreen — 관리자 형세판단", () => {
  it("일반 관전자에게는 패널이 없고 요청도 없다", async () => {
    useAuthStore.setState({ isAdmin: false });
    render(<SpectateWatchScreen gameId={5} />);
    await flush();
    expect(screen.queryByRole("region", { name: /형세판단|Position estimate/ })).toBeNull();
    expect(estimateCalls()).toHaveLength(0);
  });

  it("관리자가 켜면 지금 국면으로 요청하고, 수를 옮기면 다시 읽는다", async () => {
    useAuthStore.setState({ isAdmin: true });
    render(<SpectateWatchScreen gameId={5} />);
    await flush();
    const panel = screen.getByRole("region", { name: /형세판단|Position estimate/ });
    expect(estimateCalls()).toHaveLength(0); // 켜기 전엔 요청 없음

    fireEvent.click(panel.querySelector("button[aria-pressed]")!);
    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    await flush();
    expect(estimateCalls()).toHaveLength(1);
    expect(estimateCalls()[0][0]).toBe("/api/admin/spectate/5/estimate");
    expect(JSON.parse(String(estimateCalls()[0][1].body))).toEqual({ upto: 3 });
    expect(screen.getByText("62.5%")).toBeTruthy();
    expect(screen.getByText("B+3.4")).toBeTruthy();

    fireEvent.keyDown(window, { key: "ArrowLeft" });
    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    await flush();
    expect(estimateCalls()).toHaveLength(2);
    expect(JSON.parse(String(estimateCalls()[1][1].body))).toEqual({ upto: 2 });
  });
});
