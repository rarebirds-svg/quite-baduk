// 어드민 방문 통계 페이지가 집계를 렌더하는지 검증.
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/store/authStore", () => ({ useAuthStore: () => ({ session: { nickname: "대공" } }) }));
const overview = {
  totals: { pageviews: 42, unique_visitors: 30 },
  daily: [], top_pages: [{ path: "/faq", pageviews: 20, uniques: 15 }],
  sources: [{ source: "search", referrer_host: "google.com", pageviews: 30 }],
  countries: [{ country: "KR", pageviews: 40, uniques: 28 }],
};
const funnel = {
  window_days: 30,
  overall: { key: "all", visitors: 200, sessions: 50, first_move: 40, finished: 10, returned: 7 },
  by_locale: [{ key: "en", visitors: 120, sessions: 20, first_move: 15, finished: 4, returned: 2 }],
  by_country: [{ key: "US", visitors: 90, sessions: 12, first_move: 9, finished: 3, returned: 1 }],
};
vi.mock("@/lib/api", () => ({
  api: vi.fn((url: string) =>
    Promise.resolve(url.startsWith("/api/admin/funnel") ? funnel : overview),
  ),
  authFailure: () => null,
  ApiError: class extends Error { status = 0 },
}));

import AnalyticsPage from "@/app/admin/analytics/page";

describe("AnalyticsPage", () => {
  it("KPI·인기페이지 렌더", async () => {
    render(<AnalyticsPage />);
    await waitFor(() => expect(screen.getByText("42")).toBeInTheDocument());
    expect(screen.getByText("/faq")).toBeInTheDocument();
  });

  it("입문 퍼널 렌더", async () => {
    render(<AnalyticsPage />);
    await waitFor(() => expect(screen.getByText("영어")).toBeInTheDocument());
    expect(screen.getByText("US")).toBeInTheDocument();
  });
});
