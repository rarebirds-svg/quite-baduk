"use client";
// 사용자 시계 — 남은 기본시간과 초읽기 횟수를 보여 주고, 초읽기 진입과 마지막 10초를 알린다.
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/cn";
import { useT } from "@/lib/i18n";
import { BYOYOMI_PERIODS, formatClock, readClock, type ClockState } from "@/lib/clock";

const WARN_MS = 10_000;
const TICK_MS = 200;
// 0초가 된 뒤 서버에 판정을 물어보는 간격.
const EXPIRE_RETRY_MS = 1_500;

export interface GameClockProps {
  clock: ClockState;
  /** AI가 생각하는 동안 — 서버 응답을 기다리지 않고 표시를 멈춘다. */
  frozen: boolean;
  onExpire: () => void;
}

export default function GameClock({ clock, frozen, onExpire }: GameClockProps) {
  const t = useT();
  const [now, setNow] = useState(clock.at);
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  const ticking = !clock.server.unlimited && clock.server.running && !frozen;
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, [ticking, clock]);

  const r = readClock(clock, Math.max(now, clock.at));
  const expired = r !== null && r.periods === 0;
  const inByoyomi = r !== null && r.mainMs === 0 && !expired;
  const warning = inByoyomi && r.periodMs <= WARN_MS;

  useEffect(() => {
    if (!expired || !ticking) return;
    onExpireRef.current();
    const id = setInterval(() => onExpireRef.current(), EXPIRE_RETRY_MS);
    return () => clearInterval(id);
  }, [expired, ticking]);

  // 기본시간이 남아 있다가 초읽기로 넘어간 순간에만 알린다(새로고침으로 들어온 경우는 제외).
  const hadMain = useRef(false);
  useEffect(() => {
    if (r && r.mainMs > 0) hadMain.current = true;
    else if (inByoyomi && hadMain.current) {
      hadMain.current = false;
      toast.warning(t("game.clock.byoyomiStart", { n: BYOYOMI_PERIODS }));
    }
  }, [r, inByoyomi, t]);

  if (r === null) {
    return (
      <span className="shrink-0 font-sans text-xs text-ink-mute">
        {t("game.timeControl.unlimitedAdmin")}
      </span>
    );
  }

  const periodsText =
    r.periods === 1
      ? t("game.clock.lastPeriod")
      : t("game.clock.periodsLeft", { n: r.periods });
  const note = expired
    ? t("game.clock.expired")
    : warning
      ? t("game.clock.hurry", { periods: periodsText })
      : inByoyomi
        ? periodsText
        : t("game.clock.byoyomiAhead", { n: r.periods });

  return (
    <div
      role="timer"
      aria-label={t("game.clock.label")}
      className={cn(
        "flex shrink-0 flex-col items-end rounded-sm border px-3 py-1 transition-base",
        warning || expired
          ? "border-danger text-danger"
          : inByoyomi
            ? "border-accent text-accent"
            : "border-ink-faint text-ink",
      )}
    >
      <span className="font-mono text-xl font-semibold leading-6 tabular-nums">
        {formatClock(r.mainMs > 0 ? r.mainMs : r.periodMs)}
      </span>
      {/* 문구는 단계가 바뀔 때만 달라지므로 스크린리더가 매초 읽지 않는다. */}
      <span
        aria-live={warning ? "assertive" : "polite"}
        className={cn("font-sans text-xs leading-4", !inByoyomi && !expired && "text-ink-mute")}
      >
        {note}
      </span>
    </div>
  );
}
