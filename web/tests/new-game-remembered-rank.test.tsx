// 새 대국 화면 — 구글 계정 사용자는 기억된 급수가 기본값, 비로그인은 기존 기본값(5급).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const apiMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/hooks/useLocaleRouter", () => ({
  useLocaleRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/lib/api", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/api")>();
  return { ...mod, api: apiMock };
});
vi.mock("@/components/OpponentCuration", () => ({ default: () => null }));
vi.mock("@/components/RankAdvisor", () => ({ default: () => null }));

import NewGamePage from "@/app/game/new/page";

beforeEach(() => {
  apiMock.mockReset();
  localStorage.clear();
});

describe("새 대국 급수 기본값", () => {
  it("계정에 기억된 급수가 있으면 그 값으로 채운다", async () => {
    apiMock.mockResolvedValueOnce({
      id: 1,
      nickname: "a",
      account: { provider: "google", email: "a@x.io", preferred_rank: "2d" },
    });
    render(<NewGamePage />);
    expect(await screen.findByRole("combobox", { name: "급수" })).toHaveTextContent("2단");
  });

  it("비로그인 세션은 기존 기본값(5급)을 유지한다", async () => {
    apiMock.mockResolvedValueOnce({ id: 1, nickname: "a", account: null });
    render(<NewGamePage />);
    expect(await screen.findByRole("combobox", { name: "급수" })).toHaveTextContent("5급");
  });

  it("알 수 없는 값은 무시한다", async () => {
    apiMock.mockResolvedValueOnce({
      id: 1,
      nickname: "a",
      account: { provider: "google", email: null, preferred_rank: "10k" },
    });
    render(<NewGamePage />);
    expect(await screen.findByRole("combobox", { name: "급수" })).toHaveTextContent("5급");
  });
});
