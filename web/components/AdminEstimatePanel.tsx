"use client";
// 관리자 전용 관전 형세판단 — 대국자에게는 아무 흔적도 남지 않는다(서버 전용 엔진, DB 기록 없음).
import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { Button } from "@/components/ui/button";

export interface AdminEstimate {
  upto: number;
  winrate_black: number;
  score_lead_black: number;
  ownership: number[];
}

// 수를 빠르게 넘길 때(슬라이더·화살표 키·라이브 한 수씩 진행) 요청이 몰리지 않게.
const DEBOUNCE_MS = 350;

/**
 * 켜져 있는 동안 지금 보고 있는 국면(idx)의 형세를 따라 읽는다.
 * 결과가 지금 국면과 다르면(요청 중) 이전 값을 감춰 엉뚱한 판단이 보이지 않게 한다.
 */
export function useAdminEstimate(gameId: number, idx: number, enabled: boolean) {
  const [estimate, setEstimate] = useState<AdminEstimate | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(idx);
  latest.current = idx;

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    const timer = setTimeout(async () => {
      try {
        const r = await api<AdminEstimate>(`/api/admin/spectate/${gameId}/estimate`, {
          method: "POST",
          body: JSON.stringify({ upto: idx }),
        });
        if (cancelled || r.upto !== latest.current) return;
        setEstimate(r);
        setError(null);
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof ApiError && e.status === 429 ? "rate_limited" : "failed");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [gameId, idx, enabled]);

  const current = enabled && estimate && estimate.upto === idx ? estimate : null;
  return { estimate: current, loading, error };
}

export function AdminEstimatePanel({
  enabled,
  onToggle,
  heatmap,
  onToggleHeatmap,
  estimate,
  loading,
  error,
}: {
  enabled: boolean;
  onToggle: () => void;
  heatmap: boolean;
  onToggleHeatmap: () => void;
  estimate: AdminEstimate | null;
  loading: boolean;
  error: string | null;
}) {
  const t = useT();
  const lead = estimate?.score_lead_black ?? 0;
  const leadLabel =
    Math.abs(lead) < 0.05
      ? t("game.evenPosition")
      : `${lead > 0 ? "B+" : "W+"}${Math.abs(lead).toFixed(1)}`;

  return (
    <section
      aria-label={t("spectate.adminEstimate.title")}
      className="flex flex-col gap-3 rounded-sm border border-ink-faint p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex flex-col">
          <span className="font-sans text-sm font-semibold text-ink">
            {t("spectate.adminEstimate.title")}
          </span>
          <span className="font-sans text-xs text-ink-soft">
            {t("spectate.adminEstimate.hint")}
          </span>
        </div>
        <Button
          variant={enabled ? "default" : "outline"}
          className="h-8 shrink-0 px-3 text-xs"
          onClick={onToggle}
          aria-pressed={enabled}
        >
          {enabled ? t("game.heatmapOn") : t("game.heatmapOff")}
        </Button>
      </div>

      {enabled && (
        <div className="flex flex-col gap-2 font-mono text-sm tabular-nums" aria-live="polite">
          {estimate ? (
            <>
              <div className="grid grid-cols-2 gap-2 border-b border-ink-faint pb-2">
                <span className="font-sans text-ink-mute">{t("game.estimateWinrate")}</span>
                <span className="text-right text-ink">
                  {(estimate.winrate_black * 100).toFixed(1)}%
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <span className="font-sans text-ink-mute">{t("game.estimateScoreLead")}</span>
                <span className="text-right text-ink">{leadLabel}</span>
              </div>
            </>
          ) : error ? (
            <p className="font-sans text-xs text-danger">
              {t(
                error === "rate_limited"
                  ? "spectate.adminEstimate.rateLimited"
                  : "spectate.adminEstimate.failed",
              )}
            </p>
          ) : (
            <p className="font-sans text-xs text-ink-mute">
              {loading ? t("game.estimateLoading") : "…"}
            </p>
          )}
          <div className="flex items-center justify-between border-t border-ink-faint pt-2">
            <span className="font-sans text-xs font-semibold uppercase tracking-label text-ink-mute">
              {t("game.heatmapToggle")}
            </span>
            <Button
              variant="outline"
              onClick={onToggleHeatmap}
              aria-pressed={heatmap}
              className="h-8 px-3 text-xs"
            >
              {heatmap ? t("game.heatmapOn") : t("game.heatmapOff")}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
