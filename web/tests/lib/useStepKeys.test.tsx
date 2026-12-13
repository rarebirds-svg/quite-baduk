import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { useStepKeys } from "../../lib/hooks/useStepKeys";

function Harness({ h, enabled = true }: { h: Parameters<typeof useStepKeys>[0]; enabled?: boolean }) {
  useStepKeys(h, enabled);
  return <input aria-label="scrub" type="range" />;
}

function handlers() {
  return { onPrev: vi.fn(), onNext: vi.fn(), onFirst: vi.fn(), onLast: vi.fn() };
}

describe("useStepKeys", () => {
  it("화살표·Home·End 키를 각 핸들러로 보낸다", () => {
    const h = handlers();
    render(<Harness h={h} />);
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "Home" });
    fireEvent.keyDown(window, { key: "End" });
    expect(h.onPrev).toHaveBeenCalledTimes(1);
    expect(h.onNext).toHaveBeenCalledTimes(1);
    expect(h.onFirst).toHaveBeenCalledTimes(1);
    expect(h.onLast).toHaveBeenCalledTimes(1);
  });

  it("입력 요소에 포커스가 있으면 가로채지 않는다", () => {
    const h = handlers();
    const { getByLabelText } = render(<Harness h={h} />);
    fireEvent.keyDown(getByLabelText("scrub"), { key: "ArrowLeft" });
    expect(h.onPrev).not.toHaveBeenCalled();
  });

  it("꺼져 있거나 보조키와 함께면 동작하지 않는다", () => {
    const h = handlers();
    const { rerender } = render(<Harness h={h} enabled={false} />);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    rerender(<Harness h={h} />);
    fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true });
    expect(h.onNext).not.toHaveBeenCalled();
    expect(h.onPrev).not.toHaveBeenCalled();
  });
});
