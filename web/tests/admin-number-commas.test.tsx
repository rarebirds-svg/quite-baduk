// 어드민 콘솔 화면의 개수 표기에 천 단위 콤마가 붙는지 검증.
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { api, session, router } = vi.hoisted(() => ({
  api: vi.fn(),
  session: { nickname: "대공" },
  router: { replace: vi.fn() },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useParams: () => ({ id: "7" }),
}));
vi.mock("@/store/authStore", () => ({
  useAuthStore: () => ({ session, setIsAdmin: vi.fn() }),
}));
vi.mock("@/lib/api", () => ({ api, ApiError: class extends Error {}, authFailure: () => null }));
vi.mock("@/components/ReviewPlayer", () => ({ default: () => null }));
vi.mock("@/components/admin/ProGameRecorder", () => ({ ProGameRecorder: () => null }));

import AdminPage from "@/app/admin/page";
import AnalyticsPage from "@/app/admin/analytics/page";
import AdminMembersPage from "@/app/admin/members/page";
import AdminProGamesPage from "@/app/admin/pro-games/page";
import AdminSessionDetailPage from "@/app/admin/sessions/[id]/page";
import AdminStatsPage from "@/app/admin/stats/page";
import { BarChart } from "@/components/admin/stats/StatsWidgets";

const at = "2026-12-14T01:00:00Z";

describe("어드민 숫자 천 단위 콤마", () => {
  beforeEach(() => { api.mockReset(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("콘솔 요약·필터·세션 표·쪽 번호에 붙고 대국 번호에는 붙지 않는다", async () => {
    const game = {
      id: 98765, session_id: null, nickname: "밥", status: "finished", result: "B+R", winner: "user",
      board_size: 19, handicap: 0, ai_rank: "5k", ai_style: "balanced", ai_player: null,
      user_rank: null, user_country: null, move_count: 211, undo_count: 0, hint_count: 0,
      is_live_ws: false, started_at: at, finished_at: at,
    };
    api.mockImplementation(async (url: string) => {
      if (url.startsWith("/api/admin/sessions")) {
        return [{
          id: 1, nickname: "앨리스", country: null, created_at: at, last_seen_at: at,
          game_count: 4321, active_game_count: 0, is_connected_ws: false,
        }];
      }
      if (url.startsWith("/api/admin/games")) return { rows: [game], total: 12345, offset: 0, limit: 10 };
      if (url.startsWith("/api/admin/summary")) {
        return {
          total_games: 12345, active_games: 1001, finished_games: 8002, resigned_games: 3003,
          ai_resigned_games: 1004, decisive_games: 10, user_wins: 5, user_win_rate: 0.5,
          total_moves: 1234567, total_undos: 0, total_hints: 0, avg_moves_per_game: 100,
          live_sessions: 0, live_ws_games: 0,
        };
      }
      return { mode: "mock", is_alive: true, model_name: null, human_model_name: null, backend_started_at: at };
    });
    render(<AdminPage />);
    expect(await screen.findByText("1,234,567")).toBeInTheDocument();
    expect(screen.getAllByText("12,345")).toHaveLength(2); // 요약 + 필터 버튼
    expect(screen.getByText("1,004")).toBeInTheDocument();
    expect(screen.getByText("4,321")).toBeInTheDocument();
    expect(screen.getByText(/1 \/ 1,235/)).toBeInTheDocument();
    expect(screen.getByText("#98765")).toBeInTheDocument();
  });

  it("방문 통계와 퍼널에 붙는다", async () => {
    const row = { key: "ko", visitors: 5001, sessions: 4002, first_move: 3003, finished: 2004, returned: 1005 };
    api.mockImplementation(async (url: string) => {
      if (url.startsWith("/api/admin/funnel")) {
        return { window_days: 30, overall: { ...row, visitors: 6001 }, by_locale: [row], by_country: [] };
      }
      if (url.startsWith("/api/admin/search-queries")) {
        return [{ query: "바둑", page: null, clicks: 1100, impressions: 22000, ctr: 0, position: null, source: "naver" }];
      }
      return {
        totals: { pageviews: 45678, unique_visitors: 7890 },
        daily: [{ date: "2026-12-14", pageviews: 3456, uniques: 1 }],
        top_pages: [{ path: "/", pageviews: 2345, uniques: 1 }],
        sources: [], countries: [],
      };
    });
    render(<AnalyticsPage />);
    expect(await screen.findByText("45,678")).toBeInTheDocument();
    expect(screen.getByText("7,890")).toBeInTheDocument();
    expect(screen.getByText("2,345")).toBeInTheDocument();
    expect(screen.getByTitle("2026-12-14 · 3,456회")).toBeInTheDocument();
    expect(await screen.findByText("1,100↑ / 22,000노출")).toBeInTheDocument();
    expect(await screen.findByText("6,001")).toBeInTheDocument();
    expect(screen.getByText("5,001")).toBeInTheDocument();
  });

  it("회원 현황에 붙는다", async () => {
    api.mockResolvedValue({
      summary: { total: 3100, new_recent: 3, active_recent: 8, with_games: 20, passes_used: 7700, recent_days: 7 },
      emails_masked: false,
      rows: [{
        id: 1, nickname: "밥", email: null, session_id: null, joined_at: at, last_seen_at: at, last_game_at: null,
        games: 2500, wins: 1300, losses: 1200, preferred_ai_rank: null,
        pass_unlimited: false, pass_remaining: 1042, pass_granted: 1050,
      }],
    });
    render(<AdminMembersPage />);
    expect(await screen.findByText("3,100")).toBeInTheDocument();
    expect(screen.getByText("7,700")).toBeInTheDocument();
    expect(screen.getByText("2,500")).toBeInTheDocument();
    expect(screen.getByText("1,300-1,200")).toBeInTheDocument();
    expect(screen.getByText("1,042 / 1,050")).toBeInTheDocument();
  });

  it("세션 상세 요약에 붙는다", async () => {
    api.mockResolvedValue({
      nickname: "밥", session: null, total_games: 1500, active_games: 0, wins: 0, losses: 0,
      total_moves: 98765, total_undos: 0, total_hints: 0, history: [], games: [],
    });
    render(<AdminSessionDetailPage />);
    expect(await screen.findByText("1,500")).toBeInTheDocument();
    expect(screen.getByText("98,765")).toBeInTheDocument();
  });

  it("통계 화면의 하루 평균에 소수 첫째 자리를 유지한 채 붙는다", async () => {
    api.mockResolvedValue({
      daily_logins: [{ date: "2026-12-13", count: 2469 }, { date: "2026-12-14", count: 0 }],
      daily_games: [{ date: "2026-12-13", started: 5000, finished: 4000 }, { date: "2026-12-14", started: 0, finished: 0 }],
      hourly_activity: [], rank_distribution: [], ai_player_picks: [], ai_style_picks: [],
      board_size_picks: [], handicap_picks: [], nickname_summary: [],
      window_days_daily: 2, window_days_hourly: 30,
    });
    render(<AdminStatsPage />);
    expect(await screen.findByText("1,234.5")).toBeInTheDocument();
    expect(screen.getByText(/2,000\.0/)).toBeInTheDocument();
  });

  it("기보 업로드 결과 건수에 붙는다", async () => {
    api.mockResolvedValue({ rows: [] });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ inserted: 1200, skipped: 3400, failed: Array(1001).fill("x.sgf") }),
    }));
    const { container } = render(<AdminProGamesPage />);
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [new File(["(;)"], "a.sgf")] },
    });
    fireEvent.click(screen.getByRole("button"));
    expect(await screen.findByText(/1,200.*3,400.*1,001/)).toBeInTheDocument();
  });

  it("통계 차트의 눈금·막대 값·툴팁에 붙는다", () => {
    render(
      <BarChart
        ariaLabel="접속"
        points={[{ key: "a", values: { count: 1234 } }]}
        series={[{ key: "count", label: "접속", tone: "accent" }]}
        xLabel={(k) => k}
      />,
    );
    expect(screen.getByText("2,000")).toBeInTheDocument();
    expect(screen.getAllByText("1,234")).toHaveLength(2); // 막대 값 + 스크린리더 표
    expect(screen.getByTitle("a · 접속 1,234")).toBeInTheDocument();
  });
});
