// 추천 수(AI 찬스·복기·일일 챌린지) 표시의 가독성 — 채운 원 + 충분한 명도 대비.
import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import Board from "@/components/Board";

const EMPTY = ".".repeat(81);

function luminance(rgb: string): number {
  const c = (rgb.match(/\d+/g) ?? []).slice(0, 3).map((v) => {
    const s = Number(v) / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("Board overlay markers", () => {
  it("fills every rank with a fixed colour at WCAG AA contrast against its label", () => {
    const { container } = render(
      <Board
        size={9}
        board={EMPTY}
        overlay={(["primary", "secondary", "tertiary"] as const).map((color, i) => ({
          x: i, y: 0, color, label: String(i + 1),
        }))}
      />,
    );
    const marks = container.querySelectorAll("[data-overlay]");
    expect(marks).toHaveLength(3);
    marks.forEach((m) => {
      const fill = m.querySelector("circle")!.getAttribute("fill")!;
      const text = m.querySelector("text")!;
      // CSS 변수면 다크 모드에서 옅은 색으로 바뀌어 밝은 판 위에서 안 보인다.
      expect(fill).toMatch(/^rgb\(\d/);
      expect(contrast(fill, text.getAttribute("fill")!)).toBeGreaterThanOrEqual(4.5);
      expect(Number(text.getAttribute("font-size"))).toBeGreaterThan(15);
    });
  });

  it("keeps long labels inside the marker and larger than before", () => {
    const { container } = render(
      <Board size={9} board={EMPTY} overlay={[{ x: 4, y: 4, color: "primary", label: "100%" }]} />,
    );
    const size = Number(container.querySelector("[data-overlay] text")!.getAttribute("font-size"));
    const r = Number(container.querySelector("[data-overlay] circle")!.getAttribute("r"));
    expect(size).toBeGreaterThan(9);
    expect(size * 0.6 * 4).toBeLessThan(r * 2);
  });

  it("does not hide a stone that already sits on the recommended point", () => {
    const board = "B" + ".".repeat(80);
    const { container } = render(
      <Board size={9} board={board} overlay={[{ x: 0, y: 0, color: "primary", label: "1" }]} />,
    );
    const stone = Number(container.querySelector("[data-stone]")!.getAttribute("r"));
    const mark = Number(container.querySelector("[data-overlay] circle")!.getAttribute("r"));
    expect(mark).toBeLessThan(stone);
  });
});
