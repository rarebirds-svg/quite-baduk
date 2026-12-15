// 홈 "새로 들어온 기보" — 서버가 고른 기보를 카드로 그리고 관전 화면으로 보내는지 확인.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

vi.mock("@/lib/api", () => ({ api: vi.fn(), API_BASE: "", authHeaders: () => ({}) }));
import { api } from "@/lib/api";
import { FreshProGames, formatAddedDate } from "@/components/editorial/FreshProGames";
import { setLocale } from "@/lib/i18n";

const RESPONSE = {
  updated_at: "2026-12-12T18:11:14Z",
  rows: [
    {
      id: 6512,
      black_player: "Sada Atsushi",
      white_player: "Fukuoka Kotaro",
      black_rank: "7p",
      white_rank: null,
      event: "21st Hiroshima-Aluminum Cup",
      round: null,
      game_date: "2026-11-29",
      result: "W+R",
      move_count: 228,
    },
    {
      id: 6688,
      black_player: "Shida Tatsuya",
      white_player: "Ichiriki Ryo",
      black_rank: null,
      white_rank: null,
      event: "51st Tengen Title",
      round: null,
      game_date: "2025-11-09",
      result: "W+R",
      move_count: 182,
    },
  ],
};

describe("FreshProGames", () => {
  // 중괄호 필수 — 화살표가 mock을 반환하면 Vitest가 그것을 cleanup으로 호출한다.
  beforeEach(() => {
    vi.mocked(api).mockClear();
  });
  // 화면을 먼저 내린 뒤 로케일을 되돌린다(마운트된 채 바꾸면 act 경고).
  afterEach(() => {
    cleanup();
    setLocale("ko");
  });

  it("고른 기보를 한글 이름·기전명과 함께 보여 주고 관전 화면으로 잇는다", async () => {
    vi.mocked(api).mockResolvedValue(RESPONSE);
    render(<FreshProGames />);
    await waitFor(() => expect(screen.getByText("새로 들어온 기보")).toBeTruthy());
    expect(vi.mocked(api)).toHaveBeenCalledWith("/api/spectate/pro/fresh?limit=3");

    expect(screen.getByText("사다 아쓰시")).toBeTruthy();
    expect(screen.getByText("후쿠오카 고타로")).toBeTruthy();
    expect(screen.getByText("7단")).toBeTruthy();
    expect(screen.getByText("제21회 히로시마 알루미늄배")).toBeTruthy();
    expect(screen.getByText("제51회 일본 천원전")).toBeTruthy();
    expect(screen.getByText("228수")).toBeTruthy();

    const cards = screen.getAllByRole("link").filter((a) =>
      (a.getAttribute("href") ?? "").startsWith("/spectate/pro/"),
    );
    expect(cards.map((a) => a.getAttribute("href"))).toEqual([
      "/spectate/pro/6512",
      "/spectate/pro/6688",
    ]);
    expect(screen.getByRole("link", { name: /프로 기보 더 보기/ }).getAttribute("href")).toBe(
      "/spectate/pro",
    );
    expect(screen.getByText(new RegExp(`최근 추가 ${formatAddedDate(RESPONSE.updated_at)}`))).toBeTruthy();
  });

  it("영어에서는 원문 이름과 영어 문구를 쓴다", async () => {
    setLocale("en");
    vi.mocked(api).mockResolvedValue(RESPONSE);
    render(<FreshProGames />);
    await waitFor(() => expect(screen.getByText("Newly added game records")).toBeTruthy());
    expect(screen.getByText("Sada Atsushi")).toBeTruthy();
    expect(screen.getByText("51st Tengen Title")).toBeTruthy();
  });

  it("고를 기보가 없으면 아무것도 그리지 않는다", async () => {
    vi.mocked(api).mockResolvedValue({ rows: [], updated_at: null });
    const { container } = render(<FreshProGames />);
    await waitFor(() => expect(vi.mocked(api)).toHaveBeenCalled());
    expect(container.innerHTML).toBe("");
  });

  it("API가 실패하면 조용히 숨긴다", async () => {
    vi.mocked(api).mockImplementation(() => Promise.reject(new Error("down")));
    const { container } = render(<FreshProGames />);
    await waitFor(() => expect(vi.mocked(api)).toHaveBeenCalled());
    expect(container.innerHTML).toBe("");
  });
});

describe("formatAddedDate", () => {
  it("읽을 수 없는 값은 빈 문자열", () => {
    expect(formatAddedDate(null)).toBe("");
    expect(formatAddedDate("not-a-date")).toBe("");
  });
  it("YYYY-MM-DD 꼴로 돌려준다", () => {
    expect(formatAddedDate("2026-12-12T18:11:14Z")).toMatch(/^2026-12-1[23]$/);
  });
});
