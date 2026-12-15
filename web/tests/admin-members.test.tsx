// 어드민 회원 현황 화면이 요약·목록·이메일 가림 안내·오류를 렌더하는지 검증.
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { api, session } = vi.hoisted(() => ({ api: vi.fn(), session: { nickname: "대공" } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/store/authStore", () => ({ useAuthStore: () => ({ session }) }));
vi.mock("@/lib/api", () => ({ api, authFailure: () => null }));

import AdminMembersPage from "@/app/admin/members/page";

const member = {
  id: 1, nickname: "밥", email: "bob@x.io", session_id: 7,
  joined_at: "2026-12-14T01:00:00Z", last_seen_at: "2026-12-15T01:00:00Z", last_game_at: null,
  games: 12, wins: 5, losses: 6, preferred_ai_rank: null,
  pass_unlimited: false, pass_remaining: 42, pass_granted: 50,
};
const summary = {
  total: 31, new_recent: 3, active_recent: 8, with_games: 20, passes_used: 77, recent_days: 7,
};

describe("AdminMembersPage", () => {
  beforeEach(() => { api.mockReset(); });

  it("요약과 회원 목록을 보여준다", async () => {
    api.mockResolvedValue({
      summary, emails_masked: false,
      rows: [member, { ...member, id: 2, nickname: null, session_id: null, pass_unlimited: true }],
    });
    render(<AdminMembersPage />);
    expect(await screen.findByRole("link", { name: "밥" })).toHaveAttribute("href", "/admin/sessions/7");
    expect(screen.getByText("31")).toBeInTheDocument();
    expect(screen.getByText("42 / 50")).toBeInTheDocument();
    expect(screen.getByText("무제한")).toBeInTheDocument();
    expect(screen.queryByText(/이메일 일부를 가렸습니다/)).toBeNull();
  });

  it("가린 이메일이면 안내를 띄운다", async () => {
    api.mockResolvedValue({ summary, emails_masked: true, rows: [] });
    render(<AdminMembersPage />);
    expect(await screen.findByText(/이메일 일부를 가렸습니다/)).toBeInTheDocument();
    expect(screen.getByText("아직 구글 계정을 연동한 회원이 없습니다.")).toBeInTheDocument();
  });

  it("불러오기에 실패하면 오류를 알린다", async () => {
    api.mockRejectedValue(new Error("boom"));
    render(<AdminMembersPage />);
    expect(await screen.findByText(/불러오지 못했습니다/)).toBeInTheDocument();
  });
});
