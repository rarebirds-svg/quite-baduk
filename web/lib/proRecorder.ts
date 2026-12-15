// 관리자 "착수 직접 입력" 화면의 순수 로직 — 수순 검증, SGF 조립, 임시 저장.
// 화면(components/admin/ProGameRecorder.tsx)은 이 모듈의 함수만 조합한다.
import { COLS, applyMoveWithCaptures, gtpToXy, totalCells } from "@/lib/board";
import { PLAYER_KO, TOURNAMENT_KO } from "@/lib/proLocale";

export const RECORDER_SIZE = 19;
export const PASS = "pass";
export const DRAFT_KEY = "inkbaduk:admin:pro-recorder-draft:v1";

// 기록된 한 수 — GTP 좌표("Q16") 또는 "pass". 색은 순서로 정해진다(흑부터 번갈아).
export type RecordedMove = string;
export type StoneColor = "B" | "W";
export type MoveError = "occupied" | "suicide" | "ko";

export type Stage = "" | "final" | "semifinal" | "quarterfinal" | "round16" | "round32";
export type Winner = "" | "B" | "W" | "draw" | "void";
export type WinMethod = "resign" | "points" | "time" | "forfeit";

export interface RecorderMeta {
  black: string;
  white: string;
  blackRank: string;
  whiteRank: string;
  tournament: string;
  edition: string;
  stage: Stage;
  gameNo: string;
  date: string;
  komi: string;
  winner: Winner;
  method: WinMethod;
  margin: string;
}

export const EMPTY_META: RecorderMeta = {
  black: "",
  white: "",
  blackRank: "",
  whiteRank: "",
  tournament: "",
  edition: "",
  stage: "",
  gameNo: "",
  date: "",
  komi: "6.5",
  winner: "",
  method: "resign",
  margin: "",
};

export function colorAt(index: number): StoneColor {
  return index % 2 === 0 ? "B" : "W";
}

export function emptyBoard(size = RECORDER_SIZE): string {
  return ".".repeat(totalCells(size));
}

// (x, y) 돌이 속한 무리에 활로가 하나라도 있는지.
function hasLiberty(board: string, size: number, x: number, y: number): boolean {
  const color = board[y * size + x];
  const seen = new Set<number>();
  const stack: [number, number][] = [[x, y]];
  while (stack.length) {
    const [cx, cy] = stack.pop()!;
    const k = cy * size + cx;
    if (seen.has(k)) continue;
    seen.add(k);
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
      const cell = board[ny * size + nx];
      if (cell === ".") return true;
      if (cell === color && !seen.has(ny * size + nx)) stack.push([nx, ny]);
    }
  }
  return false;
}

/**
 * 한 수를 두어 본다. 프로 대국에는 반칙수가 없으므로 둘 수 없는 자리는 곧 잘못
 * 누른 자리다 — 돌이 있는 곳, 자살수, 패 바로 되따냄을 막아 입력 실수를 걸러낸다.
 * `beforeOpponent`는 상대가 직전 수를 두기 전의 판(패 판정용)이다.
 */
export function tryPlay(
  board: string,
  beforeOpponent: string | null,
  size: number,
  x: number,
  y: number,
  color: StoneColor,
): { board: string } | { error: MoveError } {
  if (board[y * size + x] !== ".") return { error: "occupied" };
  const next = applyMoveWithCaptures(board, size, x, y, color);
  if (!hasLiberty(next, size, x, y)) return { error: "suicide" };
  if (beforeOpponent !== null && next === beforeOpponent) return { error: "ko" };
  return { board: next };
}

export interface ReplayResult {
  // boards[i] = i수까지 둔 판. boards[0]은 빈 판.
  boards: string[];
  // 수순 중 둘 수 없는 수가 있으면 그 수 번호(1부터)와 이유.
  error: { at: number; reason: MoveError | "invalid" } | null;
}

export function replayRecorded(moves: RecordedMove[], size = RECORDER_SIZE): ReplayResult {
  const boards = [emptyBoard(size)];
  for (let i = 0; i < moves.length; i++) {
    const cur = boards[i];
    if (moves[i] === PASS) {
      boards.push(cur);
      continue;
    }
    const xy = gtpToXy(moves[i], size);
    if (!xy) return { boards, error: { at: i + 1, reason: "invalid" } };
    const res = tryPlay(cur, i >= 1 ? boards[i - 1] : null, size, xy[0], xy[1], colorAt(i));
    if ("error" in res) return { boards, error: { at: i + 1, reason: res.error } };
    boards.push(res.board);
  }
  return { boards, error: null };
}

// ── 대국 정보 → SGF 속성 ─────────────────────────────────────────

function reverseMap(map: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  // 같은 한글 표기에 영문 철자가 둘이면 먼저 나온 쪽을 쓴다.
  for (const [en, ko] of Object.entries(map)) if (!(ko in out)) out[ko] = en;
  return out;
}

const PLAYER_EN = reverseMap(PLAYER_KO);
const TOURNAMENT_EN = reverseMap(TOURNAMENT_KO);

// 한글로 적은 기사명·기전명이 표기 맵에 있으면 영문 표기로 바꾼다. 저장은 영문으로
// 통일해야 한국어판·영어판 양쪽에서 바르게 보인다(한글은 표시 단계에서 붙인다).
export function canonicalPlayer(input: string): string {
  const name = input.trim().replace(/\s+/g, " ");
  return PLAYER_EN[name] ?? name;
}

export function canonicalTournament(input: string): string {
  const name = input.trim().replace(/\s+/g, " ");
  return TOURNAMENT_EN[name] ?? name;
}

function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  const suffix = { 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th";
  return `${n}${suffix}`;
}

const STAGE_EN: Record<Exclude<Stage, "">, string> = {
  final: "Final",
  semifinal: "Semifinal",
  quarterfinal: "Quarterfinal",
  round16: "Round of 16",
  round32: "Round of 32",
};

// EV 표기 — 기존 기보의 관례("31st LG Cup Final")를 그대로 따른다.
export function buildEvent(meta: RecorderMeta): string {
  const base = canonicalTournament(meta.tournament);
  if (!base) return "";
  const edition = Number.parseInt(meta.edition, 10);
  const parts = [
    Number.isFinite(edition) && edition > 0 ? ordinal(edition) : null,
    base,
    meta.stage ? STAGE_EN[meta.stage] : null,
  ].filter(Boolean);
  return parts.join(" ");
}

// RO 표기 — 판 번호 숫자만("2").
export function buildRound(meta: RecorderMeta): string {
  const n = Number.parseInt(meta.gameNo, 10);
  return Number.isFinite(n) && n > 0 ? String(n) : "";
}

// RE 표기 — "B+R", "W+1.5", "B+T", "B+F", "Jigo", "Void". 못 만들면 빈 문자열.
export function buildResult(meta: RecorderMeta): string {
  if (meta.winner === "draw") return "Jigo";
  if (meta.winner === "void") return "Void";
  if (meta.winner !== "B" && meta.winner !== "W") return "";
  if (meta.method === "resign") return `${meta.winner}+R`;
  if (meta.method === "time") return `${meta.winner}+T`;
  if (meta.method === "forfeit") return `${meta.winner}+F`;
  const margin = meta.margin.trim();
  if (!/^\d+(\.5)?$/.test(margin) || Number(margin) <= 0) return "";
  return `${meta.winner}+${margin}`;
}

export type MetaProblem =
  | "black"
  | "white"
  | "tournament"
  | "date"
  | "dateFuture"
  | "komi"
  | "result"
  | "moves";

// 등록 전에 채워야 할 항목. `today`는 YYYY-MM-DD(운영자 현지 날짜).
export function validateRecord(
  meta: RecorderMeta,
  moves: RecordedMove[],
  today: string,
): MetaProblem[] {
  const problems: MetaProblem[] = [];
  if (!canonicalPlayer(meta.black)) problems.push("black");
  if (!canonicalPlayer(meta.white)) problems.push("white");
  if (!buildEvent(meta)) problems.push("tournament");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.date)) problems.push("date");
  else if (meta.date > today) problems.push("dateFuture");
  if (!/^\d+(\.\d+)?$/.test(meta.komi.trim())) problems.push("komi");
  if (!buildResult(meta)) problems.push("result");
  if (moves.filter((m) => m !== PASS).length === 0) problems.push("moves");
  return problems;
}

function sgfText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/]/g, "\\]");
}

function sgfPoint(move: RecordedMove, size: number): string {
  if (move === PASS) return "";
  const xy = gtpToXy(move, size);
  if (!xy) return "";
  return String.fromCharCode(97 + xy[0]) + String.fromCharCode(97 + xy[1]);
}

/**
 * 기록한 수순과 대국 정보로 SGF 한 판을 만든다. 해설·변화도는 애초에 넣지 않는다.
 * 서버(POST /api/admin/pro-games)가 다시 정제하므로 여기서는 필요한 속성만 적는다.
 */
export function buildProSgf(
  meta: RecorderMeta,
  moves: RecordedMove[],
  size = RECORDER_SIZE,
): string {
  const props: [string, string][] = [
    ["GM", "1"],
    ["FF", "4"],
    ["CA", "UTF-8"],
    ["SZ", String(size)],
    ["KM", meta.komi.trim() || "6.5"],
    ["PB", canonicalPlayer(meta.black)],
    ["PW", canonicalPlayer(meta.white)],
    ["BR", meta.blackRank.trim()],
    ["WR", meta.whiteRank.trim()],
    ["EV", buildEvent(meta)],
    ["RO", buildRound(meta)],
    ["DT", meta.date],
    ["RE", buildResult(meta)],
  ];
  const root = props
    .filter(([, v]) => v !== "")
    .map(([k, v]) => `${k}[${sgfText(v)}]`)
    .join("");
  const body = moves.map((m, i) => `;${colorAt(i)}[${sgfPoint(m, size)}]`).join("");
  return `(;${root}${body})\n`;
}

// 내려받는 파일 이름 — 서버 응답의 실패 목록에 그대로 나온다.
export function sgfFileName(meta: RecorderMeta): string {
  const slug = (s: string) =>
    canonicalPlayer(s)
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "");
  const parts = [meta.date, slug(meta.black), slug(meta.white)].filter(Boolean);
  return `${parts.join("_") || "game"}.sgf`;
}

// ── 임시 저장(브라우저 localStorage) ─────────────────────────────

export interface RecorderDraft {
  meta: RecorderMeta;
  moves: RecordedMove[];
}

export function serializeDraft(draft: RecorderDraft): string {
  return JSON.stringify(draft);
}

const GTP_RE = new RegExp(`^[${COLS}]([1-9]|1[0-9])$`);

// 저장된 문자열을 되살린다. 형식이 어긋나면(다른 버전·손상) null.
export function parseDraft(raw: string | null): RecorderDraft | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<RecorderDraft>;
    if (!data || typeof data !== "object" || !Array.isArray(data.moves)) return null;
    const moves = data.moves.filter(
      (m): m is string => typeof m === "string" && (m === PASS || GTP_RE.test(m)),
    );
    if (moves.length !== data.moves.length) return null;
    const meta = { ...EMPTY_META };
    const src = (data.meta ?? {}) as Record<string, unknown>;
    for (const key of Object.keys(EMPTY_META) as (keyof RecorderMeta)[]) {
      const v = src[key];
      if (typeof v === "string") (meta as Record<string, string>)[key] = v;
    }
    return { meta, moves };
  } catch {
    return null;
  }
}

export function isDraftEmpty(draft: RecorderDraft): boolean {
  return draft.moves.length === 0 && serializeDraft({ ...draft, moves: [] }) ===
    serializeDraft({ meta: EMPTY_META, moves: [] });
}
