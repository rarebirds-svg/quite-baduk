import { StatFigure } from "@/components/editorial/StatFigure";
import { RuleDivider } from "@/components/editorial/RuleDivider";
import { cn } from "@/lib/cn";

export interface AnalysisOverlayProps {
  topMoves: { move: string; winrate: number; visits: number }[];
  winrate: number;
  className?: string;
}

export default function AnalysisOverlay({
  topMoves,
  winrate,
  className,
}: AnalysisOverlayProps) {
  const pct = (winrate * 100).toFixed(1);
  const trend = winrate > 0.5 ? "up" : winrate < 0.5 ? "down" : null;
  return (
    <div className={cn("flex flex-col gap-4", className)}>
      <StatFigure value={pct} unit="%" label="WIN RATE" trend={trend} />
      <RuleDivider label="TOP MOVES" />
      <ol className="flex flex-col font-mono text-xs">
        {topMoves.slice(0, 5).map((m, i) => (
          <li
            key={m.move}
            className="grid grid-cols-[1.5rem_1fr_4rem_auto] items-center gap-2 border-b border-ink-faint/40 py-1.5"
          >
            {/* 판 위 표시와 같은 모양 — 1순위는 강조색, 나머지는 회색 채움 */}
            <span
              className={cn(
                "flex h-5 w-5 items-center justify-center rounded-full text-xs font-bold tabular-nums text-paper",
                i === 0 ? "bg-accent" : "bg-ink-mute",
              )}
            >
              {i + 1}
            </span>
            <span className="text-ink font-semibold">{m.move}</span>
            <span className="text-ink-mute tabular-nums text-right">
              {(m.winrate * 100).toFixed(1)}%
            </span>
            <span className="text-ink-mute tabular-nums text-right">{m.visits}v</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
