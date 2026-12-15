"use client";
// 어드민 "착수 직접 입력" — 운영자가 공개 중계를 보며 바둑판을 눌러 착수만 기록하고,
// 대국 정보와 함께 프로 기보로 등록한다. 관리자 전용이라 한국어 고정(AGENTS.md 예외).
// 외부 SGF를 내려받지 않고 직접 기록한다는 원칙은 docs/ops/runbooks/pro-game-manual-entry.md.
import { useEffect, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from "lucide-react";
import Board from "@/components/Board";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { gtpToXy, xyToGtp } from "@/lib/board";
import { formatGameResult } from "@/lib/formatResult";
import { formatProEvent } from "@/lib/proEvent";
import { PLAYER_KO, localizePlayer, localizeRank } from "@/lib/proLocale";
import {
  DRAFT_KEY,
  EMPTY_META,
  PASS,
  RECORDER_SIZE,
  buildEvent,
  buildProSgf,
  buildResult,
  buildRound,
  canonicalPlayer,
  colorAt,
  isDraftEmpty,
  parseDraft,
  replayRecorded,
  serializeDraft,
  sgfFileName,
  tryPlay,
  validateRecord,
  type MetaProblem,
  type MoveError,
  type RecordedMove,
  type RecorderMeta,
  type Stage,
  type WinMethod,
  type Winner,
} from "@/lib/proRecorder";

interface UploadResult {
  inserted: number;
  skipped: number;
  failed: string[];
}

type Notice = { kind: "info" | "error" | "ok"; text: string } | null;

const FIELD_LABEL = "block font-sans text-xs font-semibold text-ink-mute";
const SELECT =
  "h-10 w-full rounded-sm border border-ink-faint bg-paper px-3 font-sans text-sm text-ink transition-base focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30";

// 자주 입력할 기전 — 표기 맵(proLocale.TOURNAMENT_KO)에 있어 한국어판에 한글로 보인다.
const TOURNAMENT_OPTIONS = [
  "Samsung Cup",
  "LG Cup",
  "Chunlan Cup",
  "Ing Cup",
  "Nongshim Cup",
  "Lanke Cup",
  "Mlily Cup",
  "Bailing Cup",
  "Nanyang Cup",
  "Myeongin",
  "GS Caltex Cup",
  "KBS Cup",
];

const MOVE_ERROR_TEXT: Record<MoveError, string> = {
  occupied: "이미 돌이 있는 자리입니다.",
  suicide: "둘 수 없는 자리입니다(자살수). 위치를 다시 확인하세요.",
  ko: "패를 바로 되딸 수 없습니다. 위치나 앞 수를 다시 확인하세요.",
};

const PROBLEM_TEXT: Record<MetaProblem, string> = {
  black: "흑 기사명",
  white: "백 기사명",
  tournament: "대회명",
  date: "대국일",
  dateFuture: "대국일(오늘 이후 날짜는 등록할 수 없습니다)",
  komi: "덤",
  result: "결과",
  moves: "착수(한 수 이상)",
};

function localToday(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function Stone({ color }: { color: "B" | "W" }) {
  return (
    <span
      aria-hidden
      className={`inline-block h-3 w-3 rounded-full border border-ink ${
        color === "B" ? "bg-ink" : "bg-paper"
      }`}
    />
  );
}

export function ProGameRecorder({ onRegistered }: { onRegistered?: () => void }) {
  const [meta, setMeta] = useState<RecorderMeta>(EMPTY_META);
  const [moves, setMoves] = useState<RecordedMove[]>([]);
  const [cursor, setCursor] = useState(0);
  const [fixMode, setFixMode] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  // 임시 저장 불러오기 — 창을 닫거나 새로고침해도 기록하던 수순이 남는다.
  useEffect(() => {
    const draft = parseDraft(window.localStorage.getItem(DRAFT_KEY));
    if (draft) {
      const check = replayRecorded(draft.moves);
      const kept = check.error ? draft.moves.slice(0, check.error.at - 1) : draft.moves;
      setMeta(draft.meta);
      setMoves(kept);
      setCursor(kept.length);
      if (kept.length > 0)
        setNotice({ kind: "info", text: `임시 저장된 ${kept.length}수를 불러왔습니다.` });
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    const draft = { meta, moves };
    if (isDraftEmpty(draft)) window.localStorage.removeItem(DRAFT_KEY);
    else window.localStorage.setItem(DRAFT_KEY, serializeDraft(draft));
  }, [loaded, meta, moves]);

  const boards = useMemo(() => replayRecorded(moves).boards, [moves]);
  const shown = Math.min(cursor, boards.length - 1);
  const board = boards[shown];
  const atEnd = shown === moves.length;
  const lastCoord = shown > 0 ? moves[shown - 1] : null;
  const lastXy = lastCoord && lastCoord !== PASS ? gtpToXy(lastCoord, RECORDER_SIZE) : null;

  const set = <K extends keyof RecorderMeta>(key: K, value: RecorderMeta[K]) =>
    setMeta((m) => ({ ...m, [key]: value }));

  const goTo = (n: number) => {
    setCursor(Math.max(0, Math.min(moves.length, n)));
    setFixMode(false);
    setNotice(null);
  };

  const onBoardClick = (x: number, y: number) => {
    const coord = xyToGtp(x, y, RECORDER_SIZE);
    if (fixMode && shown >= 1) {
      // 보고 있는 수의 위치만 바꾼다. 뒤 수순이 그대로 성립해야 받아들인다.
      const next = moves.slice();
      next[shown - 1] = coord;
      const check = replayRecorded(next);
      if (check.error) {
        setNotice({
          kind: "error",
          text: `이 자리로 바꾸면 ${check.error.at}수째를 둘 수 없게 됩니다. 다른 자리를 고르세요.`,
        });
        return;
      }
      setMoves(next);
      setFixMode(false);
      setNotice({ kind: "ok", text: `${shown}수째를 ${coord}(으)로 고쳤습니다.` });
      return;
    }
    if (!atEnd) {
      setNotice({
        kind: "info",
        text: "지난 장면을 보는 중입니다. 맨 끝으로 가서 이어 두거나, '이 수 고치기'·'이후 수 지우기'를 쓰세요.",
      });
      return;
    }
    const res = tryPlay(
      board,
      shown >= 1 ? boards[shown - 1] : null,
      RECORDER_SIZE,
      x,
      y,
      colorAt(shown),
    );
    if ("error" in res) {
      setNotice({ kind: "error", text: MOVE_ERROR_TEXT[res.error] });
      return;
    }
    setMoves((m) => [...m, coord]);
    setCursor(shown + 1);
    setNotice(null);
  };

  const onPass = () => {
    if (!atEnd) return;
    setMoves((m) => [...m, PASS]);
    setCursor(shown + 1);
    setNotice(null);
  };

  const onUndo = () => {
    if (!atEnd || moves.length === 0) return;
    setMoves((m) => m.slice(0, -1));
    setCursor(shown - 1);
    setNotice(null);
  };

  const onTruncate = () => {
    if (atEnd) return;
    const removed = moves.length - shown;
    if (!window.confirm(`${shown + 1}수째부터 ${removed}수를 지울까요?`)) return;
    setMoves((m) => m.slice(0, shown));
    setFixMode(false);
    setNotice(null);
  };

  const onReset = () => {
    if (!window.confirm("기록하던 수순과 대국 정보를 모두 지우고 새로 시작할까요?")) return;
    setMeta(EMPTY_META);
    setMoves([]);
    setCursor(0);
    setFixMode(false);
    setConfirmed(false);
    setNotice(null);
  };

  const today = localToday();
  const problems = validateRecord(meta, moves, today);
  const event = buildEvent(meta);
  const round = buildRound(meta);
  const result = buildResult(meta);
  const stoneCount = moves.filter((m) => m !== PASS).length;

  const onDownload = () => {
    const blob = new Blob([buildProSgf(meta, moves)], { type: "application/x-go-sgf" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = sgfFileName(meta);
    a.click();
    URL.revokeObjectURL(url);
  };

  const onRegister = async () => {
    if (problems.length > 0 || !confirmed || busy) return;
    if (
      stoneCount < 50 &&
      !window.confirm(`착수가 ${stoneCount}수뿐입니다. 이대로 등록할까요?`)
    )
      return;
    const form = new FormData();
    form.append(
      "files",
      new File([buildProSgf(meta, moves)], sgfFileName(meta), {
        type: "application/x-go-sgf",
      }),
    );
    setBusy(true);
    try {
      const res = await fetch("/api/admin/pro-games", {
        method: "POST",
        body: form,
        credentials: "include",
      });
      if (!res.ok) {
        setNotice({
          kind: "error",
          text:
            res.status === 401 || res.status === 403
              ? "관리자 로그인이 만료됐습니다. 다시 로그인한 뒤 등록하세요. 기록한 수순은 남아 있습니다."
              : `등록하지 못했습니다(오류 ${res.status}). 기록한 수순은 남아 있습니다.`,
        });
        return;
      }
      const body = (await res.json()) as UploadResult;
      if (body.inserted > 0) {
        // 같은 대회의 다음 판을 이어 입력하기 쉽게 기사·대회 정보는 남기고 수순과 결과만 비운다.
        setMoves([]);
        setCursor(0);
        setFixMode(false);
        setConfirmed(false);
        setMeta((m) => ({ ...m, winner: "", margin: "", gameNo: "" }));
        setNotice({
          kind: "ok",
          text: "등록했습니다. 관전 > 프로 기보의 '최근 기보'에서 바로 볼 수 있습니다.",
        });
        onRegistered?.();
      } else if (body.skipped > 0) {
        setNotice({ kind: "info", text: "같은 기보가 이미 등록돼 있어 추가하지 않았습니다." });
      } else {
        setNotice({
          kind: "error",
          text: `등록하지 못했습니다: ${body.failed.join(", ") || "알 수 없는 오류"}`,
        });
      }
    } catch {
      setNotice({
        kind: "error",
        text: "서버에 연결하지 못했습니다. 기록한 수순은 남아 있으니 잠시 뒤 다시 등록하세요.",
      });
    } finally {
      setBusy(false);
    }
  };

  const blackName = canonicalPlayer(meta.black);
  const whiteName = canonicalPlayer(meta.white);
  const preview = [
    blackName && whiteName
      ? `${localizePlayer(blackName, "ko")} ${localizeRank(meta.blackRank.trim() || null, "ko")} vs ${localizePlayer(whiteName, "ko")} ${localizeRank(meta.whiteRank.trim() || null, "ko")}`
          .replace(/\s+/g, " ")
          .trim()
      : null,
    event ? formatProEvent(event, round || null, "ko") : null,
    meta.date || null,
    result ? formatGameResult(result, "ko") : null,
  ].filter(Boolean);

  const noticeClass =
    notice?.kind === "error"
      ? "text-danger"
      : notice?.kind === "ok"
        ? "text-moss"
        : "text-ink-mute";

  return (
    <section
      aria-label="착수 직접 입력"
      className="space-y-4 rounded-sm border border-ink-faint p-3"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-sans text-sm font-semibold text-ink">착수 직접 입력</h2>
        <p className="font-sans text-xs text-ink-mute">
          바둑판을 눌러 흑부터 차례로 기록합니다. 기록 내용은 이 브라우저에 자동으로 임시
          저장됩니다.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-3">
          <div className="flex justify-center">
            <Board
              size={RECORDER_SIZE}
              board={board}
              lastMove={lastXy ? { x: lastXy[0], y: lastXy[1] } : null}
              onClick={onBoardClick}
              maxSize="min(80vh, 100%, 720px)"
            />
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button
              size="icon"
              variant="outline"
              aria-label="처음으로"
              onClick={() => goTo(0)}
              disabled={shown === 0}
            >
              <ChevronsLeft size={16} strokeWidth={1.5} />
            </Button>
            <Button
              size="icon"
              variant="outline"
              aria-label="한 수 앞으로"
              onClick={() => goTo(shown - 1)}
              disabled={shown === 0}
            >
              <ChevronLeft size={16} strokeWidth={1.5} />
            </Button>
            <span
              className="min-w-[7rem] text-center font-mono text-sm tabular-nums text-ink"
              aria-live="polite"
            >
              {shown} / {moves.length}수
              {lastCoord ? ` · ${lastCoord === PASS ? "패스" : lastCoord}` : ""}
            </span>
            <Button
              size="icon"
              variant="outline"
              aria-label="한 수 뒤로"
              onClick={() => goTo(shown + 1)}
              disabled={atEnd}
            >
              <ChevronRight size={16} strokeWidth={1.5} />
            </Button>
            <Button
              size="icon"
              variant="outline"
              aria-label="맨 끝으로"
              onClick={() => goTo(moves.length)}
              disabled={atEnd}
            >
              <ChevronsRight size={16} strokeWidth={1.5} />
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2">
            {atEnd ? (
              <span className="flex items-center gap-2 font-sans text-xs text-ink-mute">
                <Stone color={colorAt(shown)} />
                다음 {shown + 1}수 · {colorAt(shown) === "B" ? "흑" : "백"} 차례
              </span>
            ) : (
              <span className="font-sans text-xs text-ink-mute">
                {shown}수째 장면을 보는 중
              </span>
            )}
            <Button size="sm" variant="outline" onClick={onUndo} disabled={!atEnd || moves.length === 0}>
              한 수 무르기
            </Button>
            <Button size="sm" variant="outline" onClick={onPass} disabled={!atEnd}>
              패스
            </Button>
            <Button
              size="sm"
              variant={fixMode ? "default" : "outline"}
              aria-pressed={fixMode}
              onClick={() => {
                setFixMode((v) => !v);
                setNotice(
                  fixMode
                    ? null
                    : { kind: "info", text: `${shown}수째의 올바른 자리를 바둑판에서 누르세요.` },
                );
              }}
              disabled={shown === 0 || lastCoord === PASS}
            >
              이 수 고치기
            </Button>
            <Button size="sm" variant="outline" onClick={onTruncate} disabled={atEnd}>
              이후 수 지우기
            </Button>
          </div>

          <p role="status" className={`min-h-[1.25rem] text-center font-sans text-xs ${noticeClass}`}>
            {notice?.text ?? ""}
          </p>
        </div>

        <div className="space-y-3">
          <datalist id="pro-recorder-players">
            {Object.entries(PLAYER_KO).map(([en, ko]) => (
              <option key={en} value={en} label={ko} />
            ))}
          </datalist>
          <datalist id="pro-recorder-tournaments">
            {TOURNAMENT_OPTIONS.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>

          <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-2">
            <label className={FIELD_LABEL}>
              흑 기사명
              <Input
                className="mt-1"
                list="pro-recorder-players"
                value={meta.black}
                onChange={(e) => set("black", e.target.value)}
                placeholder="Shin Jinseo 또는 신진서"
              />
            </label>
            <label className={FIELD_LABEL}>
              흑 단
              <Input
                className="mt-1"
                value={meta.blackRank}
                onChange={(e) => set("blackRank", e.target.value)}
                placeholder="9p"
              />
            </label>
            <label className={FIELD_LABEL}>
              백 기사명
              <Input
                className="mt-1"
                list="pro-recorder-players"
                value={meta.white}
                onChange={(e) => set("white", e.target.value)}
                placeholder="Ding Hao 또는 딩하오"
              />
            </label>
            <label className={FIELD_LABEL}>
              백 단
              <Input
                className="mt-1"
                value={meta.whiteRank}
                onChange={(e) => set("whiteRank", e.target.value)}
                placeholder="9p"
              />
            </label>
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-2">
            <label className={FIELD_LABEL}>
              대회명
              <Input
                className="mt-1"
                list="pro-recorder-tournaments"
                value={meta.tournament}
                onChange={(e) => set("tournament", e.target.value)}
                placeholder="Samsung Cup 또는 삼성화재배"
              />
            </label>
            <label className={FIELD_LABEL}>
              회차
              <Input
                className="mt-1"
                inputMode="numeric"
                value={meta.edition}
                onChange={(e) => set("edition", e.target.value.replace(/\D/g, ""))}
                placeholder="31"
              />
            </label>
            <label className={FIELD_LABEL}>
              단계
              <select
                className={`${SELECT} mt-1`}
                value={meta.stage}
                onChange={(e) => set("stage", e.target.value as Stage)}
              >
                <option value="">해당 없음</option>
                <option value="final">결승</option>
                <option value="semifinal">준결승</option>
                <option value="quarterfinal">8강</option>
                <option value="round16">16강</option>
                <option value="round32">32강</option>
              </select>
            </label>
            <label className={FIELD_LABEL}>
              국(판)
              <Input
                className="mt-1"
                inputMode="numeric"
                value={meta.gameNo}
                onChange={(e) => set("gameNo", e.target.value.replace(/\D/g, ""))}
                placeholder="2"
              />
            </label>
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-2">
            <label className={FIELD_LABEL}>
              대국일
              <Input
                className="mt-1"
                type="date"
                max={today}
                value={meta.date}
                onChange={(e) => set("date", e.target.value)}
              />
            </label>
            <label className={FIELD_LABEL}>
              덤
              <Input
                className="mt-1"
                inputMode="decimal"
                value={meta.komi}
                onChange={(e) => set("komi", e.target.value)}
              />
            </label>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <label className={FIELD_LABEL}>
              결과
              <select
                className={`${SELECT} mt-1`}
                value={meta.winner}
                onChange={(e) => set("winner", e.target.value as Winner)}
              >
                <option value="">선택</option>
                <option value="B">흑 승</option>
                <option value="W">백 승</option>
                <option value="draw">무승부</option>
                <option value="void">무효</option>
              </select>
            </label>
            <label className={FIELD_LABEL}>
              승리 방식
              <select
                className={`${SELECT} mt-1`}
                value={meta.method}
                onChange={(e) => set("method", e.target.value as WinMethod)}
                disabled={meta.winner !== "B" && meta.winner !== "W"}
              >
                <option value="resign">불계</option>
                <option value="points">집 차이</option>
                <option value="time">시간</option>
                <option value="forfeit">반칙</option>
              </select>
            </label>
            <label className={FIELD_LABEL}>
              집 차이
              <Input
                className="mt-1"
                inputMode="decimal"
                value={meta.margin}
                onChange={(e) => set("margin", e.target.value)}
                placeholder="1.5"
                disabled={
                  (meta.winner !== "B" && meta.winner !== "W") || meta.method !== "points"
                }
              />
            </label>
          </div>

          <div className="space-y-1 rounded-sm bg-paper-deep p-2 font-sans text-xs text-ink-mute">
            <p className="font-semibold text-ink">한국어판에 보이는 모습</p>
            <p>{preview.length > 0 ? preview.join(" · ") : "대국 정보를 입력하면 여기에 보입니다."}</p>
            <p>
              목록에 없는 기사·대회는 적은 그대로 보입니다. 영문 표기로 적으면 영어판에서도
              자연스럽습니다.
            </p>
          </div>

          <label className="flex items-start gap-2 font-sans text-xs text-ink">
            <input
              type="checkbox"
              className="mt-0.5 accent-accent"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            <span>
              끝난 대국이고, 공개 중계를 보며 착수만 직접 기록했습니다. 다른 사이트의 기보
              파일을 옮긴 것이 아닙니다.
            </span>
          </label>

          {problems.length > 0 && (
            <p className="font-sans text-xs text-ink-mute">
              등록하려면 채워야 할 항목: {problems.map((p) => PROBLEM_TEXT[p]).join(", ")}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <Button onClick={onRegister} disabled={problems.length > 0 || !confirmed || busy}>
              기보 등록
            </Button>
            <Button variant="outline" onClick={onDownload} disabled={moves.length === 0}>
              SGF로 내려받기
            </Button>
            <Button variant="ghost" onClick={onReset}>
              새로 시작
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
