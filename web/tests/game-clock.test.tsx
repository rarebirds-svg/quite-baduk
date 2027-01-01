import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GameClock from "@/components/GameClock";
import { formatClock, mainSeconds, readClock, type ClockState } from "@/lib/clock";

const warning = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { warning } }));

const clock = (main_ms: number, period_ms = 30_000, periods = 3, running = true): ClockState => ({
  server: { unlimited: false, running, main_ms, period_ms, periods, byoyomi_ms: 30_000 },
  at: 0,
});

describe("readClock", () => {
  it("기본시간 → 초읽기 → 시간 초과 순서로 줄어든다", () => {
    const c = clock(10_000);
    expect(readClock(c, 4_000)).toEqual({ mainMs: 6_000, periodMs: 30_000, periods: 3 });
    expect(readClock(c, 10_000)).toEqual({ mainMs: 0, periodMs: 30_000, periods: 3 });
    expect(readClock(c, 15_000)).toEqual({ mainMs: 0, periodMs: 25_000, periods: 3 });
    expect(readClock(c, 40_000)).toEqual({ mainMs: 0, periodMs: 30_000, periods: 2 });
    expect(readClock(c, 100_000)?.periods).toBe(0);
  });
  it("초읽기 도중에 받은 상태도 이어서 센다", () => {
    expect(readClock(clock(0, 12_000, 2), 13_000)).toEqual({ mainMs: 0, periodMs: 29_000, periods: 1 });
  });
  it("멈춘 시계는 줄지 않는다", () => {
    expect(readClock(clock(5_000, 30_000, 3, false), 99_000)?.mainMs).toBe(5_000);
  });
  it("표시 형식과 배속", () => {
    expect(formatClock(61_200)).toBe("1:02");
    expect(mainSeconds(9, "fast")).toBe(150);
    expect(mainSeconds(19, "slow")).toBe(2400);
  });
});

describe("GameClock", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    warning.mockClear();
  });
  afterEach(() => vi.useRealTimers());
  const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  it("초읽기 진입을 한 번 알리고 마지막 10초를 경고하며 0초에 판정을 요청한다", () => {
    const onExpire = vi.fn();
    render(<GameClock clock={clock(2_000, 30_000, 1)} frozen={false} onExpire={onExpire} />);
    expect(screen.getByRole("timer")).toHaveTextContent("0:02");
    advance(3_000);
    expect(warning).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("timer")).toHaveTextContent("마지막 초읽기");
    advance(20_000);
    expect(screen.getByRole("timer")).toHaveTextContent("10초 안에 두세요");
    expect(onExpire).not.toHaveBeenCalled();
    advance(10_000);
    expect(onExpire).toHaveBeenCalled();
    expect(warning).toHaveBeenCalledTimes(1);
  });

  it("AI가 생각하는 동안 표시가 멈춘다", () => {
    const c = clock(60_000);
    const { rerender } = render(<GameClock clock={c} frozen={false} onExpire={() => {}} />);
    advance(5_000);
    expect(screen.getByRole("timer")).toHaveTextContent("0:55");
    rerender(<GameClock clock={c} frozen onExpire={() => {}} />);
    advance(20_000);
    expect(screen.getByRole("timer")).toHaveTextContent("0:55");
  });

  it("어드민은 무제한으로 표시한다", () => {
    render(<GameClock clock={{ server: { unlimited: true }, at: 0 }} frozen={false} onExpire={() => {}} />);
    expect(screen.getByText("무제한(관리자)")).toBeInTheDocument();
  });
});
