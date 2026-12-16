"use client";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { HintNudge } from "@/components/HintNudge";
import {
  IconPass,
  IconResign,
  IconUndo,
  IconHint,
  IconScore,
  IconEstimate,
} from "@/components/editorial/icons";
import { useT } from "@/lib/i18n";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

// 모바일: 아이콘 위·글자 아래의 좁은 버튼(하단 고정 바). md 이상: 아이콘과
// 글자를 한 줄에 둔 패널 버튼(오른쪽 패널, 2열).
const BTN =
  "flex flex-col h-auto py-2.5 px-1 gap-1 min-w-0 md:h-11 md:flex-row md:justify-start md:gap-2 md:px-3 md:py-0";
const LABEL =
  "font-sans text-[10px] sm:text-xs font-semibold tracking-tight md:tracking-label whitespace-nowrap";

// 단축키 표시 — 키보드가 있는(호버 가능한) 넓은 화면에서만 버튼 안에 보인다.
function Key({ k }: { k: string }) {
  return (
    <kbd
      aria-hidden
      className="ml-auto hidden h-5 min-w-[1.25rem] items-center justify-center border border-ink-faint px-1 font-mono text-[11px] font-medium text-ink-mute md:[@media(hover:hover)]:inline-flex"
    >
      {k}
    </kbd>
  );
}

export interface GameControlsProps {
  onPass: () => void;
  onResign: () => void;
  onUndo: () => void;
  onHint: () => void;
  onScoreRequest?: () => void;
  onEstimate?: () => void;
  disabled?: boolean;
  undosRemaining?: number;
  /**
   * 이 대국에서 더 쓸 수 있는 AI 찬스 횟수(무료 + 사용권). null이면 무제한,
   * undefined면 아직 모름(표시하지 않음). 0이면 버튼을 끈다.
   */
  hintsRemaining?: number | null;
  /** 무료·사용권 나눠 보기. 있으면 버튼은 "2+50", 넓은 화면엔 설명 한 줄을 붙인다. */
  hintBreakdown?: { free: number; pass: number; unlimited: boolean } | null;
  /** 무료 AI 찬스를 다 쓴 미연동 사용자용 연동 안내. 버튼 바로 아래에 보인다. */
  hintLinkNudge?: {
    message: string;
    actionLabel: string;
    href: string;
    onDismiss: () => void;
    dismissLabel: string;
  } | null;
  scoringAvailable?: boolean;
  /**
   * True while a hint request is in flight. The hint button shows a
   * loading label and is disabled to prevent double-tap re-fetches.
   */
  hintLoading?: boolean;
  /**
   * True while a mid-game score estimate is in flight. Same UX as
   * hintLoading — disable + label swap.
   */
  estimateLoading?: boolean;
  /** 이 대국에서 더 쓸 수 있는 예상 형세 횟수. null 무제한, undefined 모름, 0이면 버튼을 끈다. */
  estimatesRemaining?: number | null;
  /** 무료·사용권 나눠 보기. 사용권이 있으면 버튼에 "2+50"으로 보인다. */
  estimateBreakdown?: { free: number; pass: number } | null;
}

export default function GameControls({
  onPass,
  onResign,
  onUndo,
  onHint,
  onScoreRequest,
  onEstimate,
  disabled,
  undosRemaining,
  hintsRemaining,
  hintBreakdown,
  hintLinkNudge,
  scoringAvailable,
  hintLoading,
  estimateLoading,
  estimatesRemaining,
  estimateBreakdown,
}: GameControlsProps) {
  const t = useT();
  const undoDisabled =
    Boolean(disabled) ||
    (typeof undosRemaining === "number" && undosRemaining <= 0);
  const scoreDisabled = Boolean(disabled) || !scoringAvailable;
  const hintDisabled =
    Boolean(disabled) ||
    Boolean(hintLoading) ||
    (typeof hintsRemaining === "number" && hintsRemaining <= 0);
  const estimateDisabled =
    Boolean(disabled) ||
    Boolean(estimateLoading) ||
    (typeof estimatesRemaining === "number" && estimatesRemaining <= 0);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (disabled) return;
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      const k = e.key.toLowerCase();
      if (k === "p") {
        e.preventDefault();
        onPass();
      }
      if (k === "r") {
        e.preventDefault();
        onResign();
      }
      if (k === "u") {
        e.preventDefault();
        if (!undoDisabled) onUndo();
      }
      if (k === "h") {
        e.preventDefault();
        if (!hintDisabled) onHint();
      }
      if (k === "e" && onEstimate) {
        e.preventDefault();
        if (!estimateDisabled) onEstimate();
      }
      if (k === "s" && onScoreRequest && !scoreDisabled) {
        e.preventDefault();
        onScoreRequest();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [
    onPass,
    onResign,
    onUndo,
    onHint,
    onEstimate,
    onScoreRequest,
    disabled,
    undoDisabled,
    scoreDisabled,
    hintDisabled,
    estimateLoading,
    estimateDisabled,
  ]);

  const showScoreButton = Boolean(onScoreRequest);
  const showEstimateButton = Boolean(onEstimate);
  // 4 base + estimate + scoring → up to 6 columns. Tight on phones; the
  // labels truncate cleanly via tracking.
  const cols =
    4 + (showEstimateButton ? 1 : 0) + (showScoreButton ? 1 : 0);
  const gridClass =
    cols === 6
      ? "grid-cols-6"
      : cols === 5
      ? "grid-cols-5"
      : "grid-cols-4";

  const breakdownLine = hintBreakdown
    ? hintBreakdown.unlimited
      ? t("game.hintUnlimited")
      : hintBreakdown.pass > 0
        ? t("game.hintBreakdown", { free: hintBreakdown.free, pass: hintBreakdown.pass })
        : null
    : null;

  return (
    <div>
    <div className={`grid gap-2 ${gridClass} md:grid-cols-2`}>
        <Button
          onClick={onPass}
          disabled={disabled}
          variant="outline"
          className={BTN}
        >
          <IconPass />
          <span className={LABEL}>
            {t("game.pass")}
          </span>
          <Key k="P" />
        </Button>
        <Button
          onClick={onUndo}
          disabled={undoDisabled}
          variant="outline"
          className={BTN}
        >
          <IconUndo />
          <span className={LABEL}>
            {t("game.undo")}
            {typeof undosRemaining === "number" && (
              <span className="ml-1 font-mono tabular-nums text-ink-mute">
                {undosRemaining}/3
              </span>
            )}
          </span>
          <Key k="U" />
        </Button>
        <Button
          onClick={onHint}
          disabled={hintDisabled}
          variant="outline"
          className={`${BTN} text-accent border-accent`}
          aria-busy={hintLoading || undefined}
          aria-live="polite"
        >
          <IconHint />
          <span className={LABEL}>
            {hintLoading ? t("game.hintLoading") : t("game.hint")}
            {!hintLoading && typeof hintsRemaining === "number" && (
              <span
                className="ml-1 font-mono tabular-nums text-ink-mute"
                aria-label={t("game.hintRemainingAria", { n: hintsRemaining })}
              >
                {hintBreakdown && hintBreakdown.pass > 0
                  ? `${hintBreakdown.free}+${hintBreakdown.pass}`
                  : hintsRemaining}
              </span>
            )}
          </span>
          <Key k="H" />
        </Button>
        {showEstimateButton && (
          <Button
            onClick={onEstimate}
            disabled={estimateDisabled}
            variant="outline"
            className={`${BTN} text-gold border-gold`}
            aria-busy={estimateLoading || undefined}
            aria-live="polite"
          >
            <IconEstimate />
            <span className={LABEL}>
              {estimateLoading ? t("game.estimateLoading") : t("game.estimate")}
              {!estimateLoading && typeof estimatesRemaining === "number" && (
                <span
                  className="ml-1 font-mono tabular-nums text-ink-mute"
                  aria-label={t("game.estimateRemainingAria", { n: estimatesRemaining })}
                >
                  {estimateBreakdown && estimateBreakdown.pass > 0
                    ? `${estimateBreakdown.free}+${estimateBreakdown.pass}`
                    : estimatesRemaining}
                </span>
              )}
            </span>
            <Key k="E" />
          </Button>
        )}
        {showScoreButton && (
          // 계가 버튼은 종반(공배 단계)이 감지되기 전엔 비활성이라 초보자가
          // 언제 눌리는지 모른다. disabled 버튼은 hover 이벤트를 내지 않으므로
          // span으로 감싸 툴팁 트리거로 쓴다(포커스도 span이 받는다).
          <TooltipProvider delayDuration={200}>
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  className="flex min-w-0"
                  tabIndex={scoreDisabled && !disabled ? 0 : -1}
                >
                  <Button
                    onClick={onScoreRequest}
                    disabled={scoreDisabled}
                    variant="outline"
                    className={`${BTN} w-full data-[enabled=true]:border-moss data-[enabled=true]:text-moss`}
                    data-enabled={scoringAvailable ? "true" : "false"}
                  >
                    <IconScore />
                    <span className={LABEL}>
                      {t("game.requestScoring")}
                    </span>
                    <Key k="S" />
                  </Button>
                </span>
              </TooltipTrigger>
              {scoreDisabled && !disabled && (
                <TooltipContent className="max-w-[16rem] whitespace-normal font-sans">
                  {t("game.scoringLockedHint")}
                </TooltipContent>
              )}
            </Tooltip>
          </TooltipProvider>
        )}
        <Button
          onClick={onResign}
          disabled={disabled}
          variant="outline"
          className={`${BTN} border-ink-faint text-ink-mute hover:border-danger hover:text-danger`}
        >
          <IconResign />
          <span className={LABEL}>
            {t("game.resign")}
          </span>
          <Key k="R" />
        </Button>
    </div>
    {hintLinkNudge && (
      <div className="mt-2">
        <HintNudge
          message={hintLinkNudge.message}
          actionLabel={hintLinkNudge.actionLabel}
          actionHref={hintLinkNudge.href}
          stacked
          onDismiss={hintLinkNudge.onDismiss}
          dismissLabel={hintLinkNudge.dismissLabel}
        />
      </div>
    )}
    {breakdownLine && (
      <p className="mt-2 hidden font-sans text-xs tabular-nums text-ink-mute md:block">
        {t("game.hint")} · {breakdownLine}
      </p>
    )}
    </div>
  );
}
