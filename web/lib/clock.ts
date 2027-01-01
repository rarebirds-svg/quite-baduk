// 대국 시계 표시 계산 — 서버가 보낸 잔여(받은 순간 기준)에서 흐른 시간을 뺀다. 판정은 서버가 한다.
import type { BoardSize } from "@/lib/board";

export const TIME_CONTROLS = ["fast", "normal", "slow"] as const;
export type TimeControl = (typeof TIME_CONTROLS)[number];
export const DEFAULT_TIME_CONTROL: TimeControl = "normal";

export const BYOYOMI_SECONDS = 30;
export const BYOYOMI_PERIODS = 3;

// 백엔드 app/core/clock.py의 main_time_ms와 같은 값.
const MAIN_SECONDS: Record<BoardSize, number> = { 9: 300, 13: 600, 19: 1200 };
const SPEED: Record<TimeControl, number> = { fast: 0.5, normal: 1, slow: 2 };

export function mainSeconds(size: BoardSize, control: TimeControl): number {
  return MAIN_SECONDS[size] * SPEED[control];
}

export type ServerClock =
  | { unlimited: true }
  | {
      unlimited: false;
      running: boolean;
      main_ms: number;
      period_ms: number;
      periods: number;
      byoyomi_ms: number;
    };

export interface ClockState {
  server: ServerClock;
  /** 받은 시각(Date.now). */
  at: number;
}

export interface ClockReading {
  mainMs: number;
  periodMs: number;
  periods: number;
}

export function readClock(clock: ClockState, now: number): ClockReading | null {
  const c = clock.server;
  if (c.unlimited) return null;
  const elapsed = c.running ? Math.max(0, now - clock.at) : 0;
  if (elapsed < c.main_ms) {
    return { mainMs: c.main_ms - elapsed, periodMs: c.byoyomi_ms, periods: c.periods };
  }
  const left = c.period_ms + (c.periods - 1) * c.byoyomi_ms - (elapsed - c.main_ms);
  if (c.periods <= 0 || left <= 0) return { mainMs: 0, periodMs: 0, periods: 0 };
  const periods = Math.ceil(left / c.byoyomi_ms);
  return { mainMs: 0, periodMs: left - (periods - 1) * c.byoyomi_ms, periods };
}

/** 남은 밀리초 → "m:ss"(올림 — 0초는 실제로 다 썼을 때만 보인다). */
export function formatClock(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
