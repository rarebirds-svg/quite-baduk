// 예상 형세 버튼 — AI 찬스처럼 남은 횟수를 보이고, 0이면 끈다.
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import GameControls from "@/components/GameControls";

const base = {
  onPass: vi.fn(),
  onResign: vi.fn(),
  onUndo: vi.fn(),
  onHint: vi.fn(),
  onEstimate: vi.fn(),
};

function estimateButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: /예상 형세|Estimate/ }) as HTMLButtonElement;
}

describe("GameControls estimate limit", () => {
  it("shows free remaining and stays enabled", () => {
    render(<GameControls {...base} estimatesRemaining={2} estimateBreakdown={{ free: 2, pass: 0 }} />);
    expect(estimateButton().disabled).toBe(false);
    expect(estimateButton().textContent).toContain("2");
  });

  it("shows free+pass when the account has estimate passes", () => {
    render(<GameControls {...base} estimatesRemaining={50} estimateBreakdown={{ free: 0, pass: 50 }} />);
    expect(estimateButton().textContent).toContain("0+50");
  });

  it("disables the button when nothing is left", () => {
    render(<GameControls {...base} estimatesRemaining={0} estimateBreakdown={{ free: 0, pass: 0 }} />);
    expect(estimateButton().disabled).toBe(true);
  });

  it("shows no count when unlimited", () => {
    render(<GameControls {...base} estimatesRemaining={null} />);
    expect(estimateButton().disabled).toBe(false);
    expect(estimateButton().textContent).not.toMatch(/\d/);
  });
});
