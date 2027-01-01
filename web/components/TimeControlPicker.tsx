"use client";
// 제한시간 배속 선택과 "기본 N분 + 초읽기" 설명 문구.
import type { BoardSize } from "@/lib/board";
import {
  BYOYOMI_PERIODS,
  BYOYOMI_SECONDS,
  TIME_CONTROLS,
  mainSeconds,
  type TimeControl,
} from "@/lib/clock";
import { useT } from "@/lib/i18n";
import { useAuthStore } from "@/store/authStore";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

export function TimeControlSummary({ size, value }: { size: BoardSize; value: TimeControl }) {
  const t = useT();
  const isAdmin = useAuthStore((s) => s.isAdmin);
  const total = mainSeconds(size, value);
  const s = total % 60;
  const params = { m: Math.floor(total / 60), s };
  const main = t(s ? "game.timeControl.minSec" : "game.timeControl.min", params);
  return (
    <span className="font-sans text-xs tabular-nums text-ink-mute">
      {isAdmin
        ? t("game.timeControl.unlimitedAdmin")
        : t("game.timeControl.summary", { main, sec: BYOYOMI_SECONDS, n: BYOYOMI_PERIODS })}
    </span>
  );
}

export interface TimeControlPickerProps {
  value: TimeControl;
  onChange: (v: TimeControl) => void;
}

export default function TimeControlPicker({ value, onChange }: TimeControlPickerProps) {
  const t = useT();
  return (
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={(v) => v && onChange(v as TimeControl)}
      aria-label={t("game.timeControl.label")}
    >
      {TIME_CONTROLS.map((c) => (
        <ToggleGroupItem key={c} value={c}>
          {t(`game.timeControl.${c}`)}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
