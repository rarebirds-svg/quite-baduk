// 관전 화면: 한 번의 폴링에 두 수(사람 착수 + AI 응수)가 함께 와도 한 수씩 놓는지 검증.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import SpectateWatchScreen, { STEP_MS } from "../../components/screens/SpectateWatchScreen";

const apiMock = vi.hoisted(() => vi.fn());
vi.mock("../../lib/api", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../lib/api")>();
  return { ...mod, api: apiMock };
});

const POLL_MS = 4000;
const COORDS = ["D4", "Q16", "C3", "R17", "E5", "O3", "K10", "K11", "L10", "L11"];
function game(count: number, status = "active") {
  return {
    id: 5,
    board_size: 19,
    handicap: 0,
    status,
    result: null,
    user_color: "black",
    user_nickname: "tester",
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
async function advance(ms: number) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
  await flush();
}
const counter = () => screen.getByText(/^\d+ \/ \d+$/).textContent;

// 관전자 하트비트(/presence)는 대국 응답과 분리해서 돌려준다.
function serveGames(...games: ReturnType<typeof game>[]) {
  let i = 0;
  apiMock.mockImplementation(async (url: string) => {
    if (url.includes("/presence")) return { total: 0, guests: 0, viewers: [], heartbeat_sec: 10 };
    const g = games[Math.min(i, games.length - 1)];
    i += 1;
    return g;
  });
}

beforeEach(() => {
  apiMock.mockReset();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("SpectateWatchScreen — 새 수 한 수씩 진행", () => {
  it("첫 로드는 현재 국면으로 바로 간다", async () => {
    serveGames(game(4));
    render(<SpectateWatchScreen gameId={5} />);
    await flush();
    expect(counter()).toBe("4 / 4");
  });

  it("두 수가 함께 도착하면 한 수씩 놓는다", async () => {
    serveGames(game(2), game(4));
    render(<SpectateWatchScreen gameId={5} />);
    await flush();
    expect(counter()).toBe("2 / 2");

    await advance(POLL_MS);
    // 도착 직후에는 아직 이전 국면 — 곧 한 수씩 진행한다.
    expect(counter()).toBe("2 / 4");
    await advance(STEP_MS);
    expect(counter()).toBe("3 / 4");
    await advance(STEP_MS);
    expect(counter()).toBe("4 / 4");
  });

  it("지난 수를 보고 있으면 새 수가 와도 그 자리에 머문다", async () => {
    serveGames(game(2), game(4));
    render(<SpectateWatchScreen gameId={5} />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /이전|prev/i }));
    expect(counter()).toBe("1 / 2");

    await advance(POLL_MS);
    await advance(STEP_MS * 3);
    expect(counter()).toBe("1 / 4");
  });

  it("많이 밀렸으면 마지막 한 수 앞까지 건너뛴다", async () => {
    serveGames(game(2), game(10));
    render(<SpectateWatchScreen gameId={5} />);
    await flush();
    await advance(POLL_MS);
    expect(counter()).toBe("9 / 10");
    await advance(STEP_MS);
    expect(counter()).toBe("10 / 10");
  });
});
