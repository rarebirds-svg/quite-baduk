"use client";
// 힌트 발견·적시 권유를 위한 작은 안내 카드. 대국 화면에서 코치마크
// (첫 대국 1회)와 망설임 프롬프트(같은 자리 장고 시) 두 용도로 쓴다.
import { Lightbulb, X } from "lucide-react";

export interface HintNudgeProps {
  message: string;
  /** 액션 버튼 라벨. 없으면 버튼 미표시 (코치마크처럼 안내만). */
  actionLabel?: string;
  onAction?: () => void;
  /** onAction 대신 링크로 보낼 때(새 탭). */
  actionHref?: string;
  /** 좁은 자리(조작부 아래)용 — 문구 아래에 동작 줄을 둔다. */
  stacked?: boolean;
  onDismiss: () => void;
  dismissLabel: string;
}

export function HintNudge({
  message,
  actionLabel,
  onAction,
  actionHref,
  stacked = false,
  onDismiss,
  dismissLabel,
}: HintNudgeProps) {
  return (
    <div
      role="status"
      className={`border border-accent bg-paper-deep px-3 py-2 flex items-baseline gap-2 font-sans text-sm ${stacked ? "flex-wrap" : ""}`}
      aria-live="polite"
    >
      <Lightbulb
        size={14}
        strokeWidth={1.5}
        className="text-accent shrink-0 translate-y-0.5"
        aria-hidden
      />
      <span className={`text-ink leading-relaxed ${stacked ? "min-w-0 flex-1" : ""}`}>{message}</span>
      <div
        className={
          stacked
            ? "flex w-full items-baseline justify-end gap-3 pl-5"
            : "ml-auto flex items-baseline gap-2 shrink-0"
        }
      >
        {actionLabel && actionHref && (
          <a
            href={actionHref}
            target="_blank"
            rel="noopener"
            className="font-sans text-xs font-semibold tracking-label text-accent hover:underline"
          >
            {actionLabel}
          </a>
        )}
        {actionLabel && onAction && !actionHref && (
          <button
            type="button"
            onClick={onAction}
            className="font-sans text-xs font-semibold tracking-label text-accent hover:underline"
          >
            {actionLabel}
          </button>
        )}
        <button
          type="button"
          onClick={onDismiss}
          aria-label={dismissLabel}
          className="text-ink-soft hover:text-ink"
        >
          <X size={14} strokeWidth={1.5} />
        </button>
      </div>
    </div>
  );
}
