"use client";
// 랜딩의 원클릭 시작 폼 — 닉네임 한 줄로 세션과 기본 대국을 만들어 대국 화면으로 보낸다.
import { useState } from "react";
import Link from "@/components/LocaleLink";
import GoogleContinueLink from "@/components/GoogleContinueLink";
import { ArrowRight } from "lucide-react";
import { errorMessageKey } from "@/lib/api";
import { useT } from "@/lib/i18n";
import type { BoardSize } from "@/lib/board";
import { gamePlayHref } from "@/lib/routes";
import { ensureSession, isNicknameFormatValid, quickStart, QUICK_START_GAME } from "@/lib/quickStart";
import { useAuthStore } from "@/store/authStore";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import RankPicker, { type Rank } from "@/components/RankPicker";
import BoardSizePicker from "@/components/BoardSizePicker";
import { TimeControlSummary } from "@/components/TimeControlPicker";
import { useLocaleRouter } from "@/lib/hooks/useLocaleRouter";

// 랜딩의 다른 요소(보드 프리뷰 등)가 이 입력에 포커스를 줄 수 있도록 id를 공개한다.
export const QUICK_START_INPUT_ID = "quickstart-nickname";

// autoFocus는 랜딩처럼 폼이 화면의 주역일 때만 켠다. 콘텐츠 본문 하단에 삽입될
// 때는 꺼서 페이지가 열리자마자 CTA로 스크롤이 튀는 것을 막는다.
export default function QuickStartForm({ autoFocus = true }: { autoFocus?: boolean }) {
  const t = useT();
  const router = useLocaleRouter();
  const session = useAuthStore((s) => s.session);

  const [nickname, setNickname] = useState("");
  const [boardSize, setBoardSize] = useState<BoardSize>(QUICK_START_GAME.board_size);
  const [rank, setRank] = useState<Rank>(QUICK_START_GAME.ai_rank);
  const [busy, setBusy] = useState<"play" | "details" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 세션이 있으면 닉네임 입력 자체가 없으므로 형식 검증도 건너뛴다.
  const ready = session !== null || isNicknameFormatValid(nickname);
  const formatHint = !session && nickname.trim() !== "" && !ready;

  async function onPlay(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !ready) return;
    setError(null);
    setBusy("play");
    try {
      const id = await quickStart(nickname, { board_size: boardSize, ai_rank: rank });
      router.push(gamePlayHref(id));
    } catch (err) {
      setError(t(`errors.${errorMessageKey(err)}`));
      setBusy(null);
    }
  }

  // 비로그인 사용자의 "상세 설정" — /game/new는 세션이 없으면 홈으로 되돌리므로
  // 먼저 세션을 만든 뒤 이동한다.
  async function onDetails() {
    if (busy || !ready) return;
    setError(null);
    setBusy("details");
    try {
      await ensureSession(nickname);
      router.push("/game/new");
    } catch (err) {
      setError(t(`errors.${errorMessageKey(err)}`));
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <div className="flex items-center gap-2">
          <Label className="text-xs font-semibold tracking-label text-ink-mute">
            {t("game.boardSize")}
          </Label>
          <BoardSizePicker value={boardSize} onChange={setBoardSize} />
        </div>
        <div className="flex items-center gap-2">
          <Label
            htmlFor="quickstart-rank"
            className="text-xs font-semibold tracking-label text-ink-mute"
          >
            {t("game.rank")}
          </Label>
          <div className="w-32">
            <RankPicker value={rank} onChange={setRank} triggerId="quickstart-rank" />
          </div>
        </div>
        <TimeControlSummary size={boardSize} value={QUICK_START_GAME.time_control} />
      </div>

      <form onSubmit={onPlay} className="flex flex-col gap-3 md:flex-row md:items-start">
        {session ? (
          <p className="flex-1 font-sans text-sm text-ink-mute md:py-3">
            {t("quickstart.playingAs", { nickname: session.nickname })}
          </p>
        ) : (
          <div className="flex-1">
            <Input
              id={QUICK_START_INPUT_ID}
              autoFocus={autoFocus}
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder={t("session.nicknamePlaceholder")}
              maxLength={32}
              className="h-12 text-base"
              aria-label={t("session.nicknameHeading")}
              aria-describedby="quickstart-hint"
              aria-invalid={formatHint}
              autoComplete="off"
            />
            <p
              id="quickstart-hint"
              aria-live="polite"
              className="mt-2 font-sans text-sm text-ink-mute min-h-[1.25rem]"
            >
              {formatHint ? t("session.nicknameInvalid") : ""}
            </p>
          </div>
        )}
        <Button type="submit" size="lg" disabled={busy !== null || !ready}>
          {busy === "play"
            ? t("quickstart.starting")
            : session
              ? t("quickstart.submitSession")
              : t("quickstart.submit")}
          <ArrowRight size={16} strokeWidth={1.5} aria-hidden />
        </Button>
      </form>

      {error && (
        <p role="alert" className="font-sans text-sm text-danger">
          {error}{" "}
          <Link href="/game/new" className="underline underline-offset-4">
            {t("quickstart.retryDetails")}
          </Link>
        </p>
      )}

      {session ? (
        <Link
          href="/game/new"
          className="self-start font-sans text-sm text-ink-mute underline underline-offset-4 transition-base hover:text-accent"
        >
          {t("quickstart.details")}
        </Link>
      ) : (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="self-start px-0 text-ink-mute hover:text-accent"
          onClick={onDetails}
          disabled={busy !== null || !ready}
        >
          {t("quickstart.details")}
        </Button>
      )}
      {!session && <GoogleContinueLink />}
    </div>
  );
}
