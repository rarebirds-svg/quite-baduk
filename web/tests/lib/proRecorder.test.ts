// 어드민 착수 직접 입력의 순수 로직 — 수순 검증, 대국 정보 표기, SGF 조립, 임시 저장.
import { describe, expect, it } from "vitest";
import { gtpToXy } from "@/lib/board";
import { parseSgf } from "@/lib/sgf";
import {
  EMPTY_META,
  PASS,
  RECORDER_SIZE,
  buildEvent,
  buildProSgf,
  buildResult,
  buildRound,
  canonicalPlayer,
  canonicalTournament,
  colorAt,
  emptyBoard,
  isDraftEmpty,
  parseDraft,
  replayRecorded,
  serializeDraft,
  sgfFileName,
  tryPlay,
  validateRecord,
  type RecorderMeta,
} from "@/lib/proRecorder";

const META: RecorderMeta = {
  ...EMPTY_META,
  black: "신진서",
  white: "Ding Hao",
  blackRank: "9p",
  whiteRank: "9p",
  tournament: "삼성화재배",
  edition: "31",
  stage: "final",
  gameNo: "2",
  date: "2026-11-20",
  winner: "B",
  method: "resign",
};

function place(board: string, coord: string, color: "B" | "W"): string {
  const [x, y] = gtpToXy(coord, 9)!;
  const res = tryPlay(board, null, 9, x, y, color);
  if ("error" in res) throw new Error(res.error);
  return res.board;
}

describe("tryPlay", () => {
  it("돌이 있는 자리는 거부", () => {
    const b = place(emptyBoard(9), "E5", "B");
    expect(tryPlay(b, null, 9, 4, 4, "W")).toEqual({ error: "occupied" });
  });

  it("자살수는 거부하지만 따내는 수는 허용", () => {
    // 흑이 A2·B1로 귀를 막으면 백 A1은 자살수.
    let b = place(emptyBoard(9), "A2", "B");
    b = place(b, "B1", "B");
    expect(tryPlay(b, null, 9, 0, 8, "W")).toEqual({ error: "suicide" });
    // 백이 A3·B2·C1로 흑 두 점의 바깥 활로를 메우면 백 A1은 두 점을 따내는 수.
    b = place(b, "A3", "W");
    b = place(b, "B2", "W");
    b = place(b, "C1", "W");
    const res = tryPlay(b, null, 9, 0, 8, "W");
    expect("board" in res).toBe(true);
    if ("board" in res) {
      expect(res.board[8 * 9 + 0]).toBe("W");
      expect(res.board[7 * 9 + 0]).toBe(".");
      expect(res.board[8 * 9 + 1]).toBe(".");
    }
  });
});

describe("replayRecorded", () => {
  // 패 모양: 흑 D5·E4·E6, 백 F4·F6·G5 뒤 백 E5, 흑 F5로 따냄 → 백이 E5를 바로 되딸 수 없다.
  const KO = ["D5", "F4", "E4", "F6", "E6", "G5", "A1", "E5", "F5"];

  it("흑부터 번갈아 두고 수마다 판을 남긴다", () => {
    const r = replayRecorded(["Q16", "D4", PASS, "Q4"]);
    expect(r.error).toBeNull();
    expect(r.boards).toHaveLength(5);
    const [x, y] = gtpToXy("Q16", RECORDER_SIZE)!;
    expect(r.boards[1][y * RECORDER_SIZE + x]).toBe("B");
    expect(r.boards[3]).toBe(r.boards[2]);
    expect(colorAt(3)).toBe("W");
  });

  it("패를 바로 되따내면 그 수 번호와 함께 오류", () => {
    expect(replayRecorded(KO, 9).error).toBeNull();
    expect(replayRecorded([...KO, "E5"], 9).error).toEqual({ at: 10, reason: "ko" });
  });

  it("팻감을 쓴 뒤에는 되딸 수 있다", () => {
    expect(replayRecorded([...KO, "A9", "J9", "E5"], 9).error).toBeNull();
  });

  it("잘못된 좌표는 invalid", () => {
    expect(replayRecorded(["Z99"]).error).toEqual({ at: 1, reason: "invalid" });
  });
});

describe("대국 정보 표기", () => {
  it("한글 기사명·기전명은 영문 표기로 통일", () => {
    expect(canonicalPlayer(" 신진서 ")).toBe("Shin Jinseo");
    expect(canonicalPlayer("Some  New Player")).toBe("Some New Player");
    expect(canonicalTournament("삼성화재배")).toBe("Samsung Cup");
    expect(canonicalTournament("농심신라면배")).toBe("Nongshim Cup");
  });

  it("EV는 기존 관례(서수 + 기전 + 단계), RO는 판 번호", () => {
    expect(buildEvent(META)).toBe("31st Samsung Cup Final");
    expect(buildRound(META)).toBe("2");
    expect(buildEvent({ ...META, edition: "22", stage: "semifinal" })).toBe(
      "22nd Samsung Cup Semifinal",
    );
    expect(buildEvent({ ...META, edition: "13", stage: "round16" })).toBe(
      "13th Samsung Cup Round of 16",
    );
    expect(buildEvent({ ...META, edition: "", stage: "" })).toBe("Samsung Cup");
    expect(buildEvent({ ...META, tournament: " " })).toBe("");
    expect(buildRound({ ...META, gameNo: "" })).toBe("");
  });

  it("RE 표기", () => {
    expect(buildResult(META)).toBe("B+R");
    expect(buildResult({ ...META, winner: "W", method: "points", margin: "1.5" })).toBe("W+1.5");
    expect(buildResult({ ...META, winner: "W", method: "points", margin: "" })).toBe("");
    expect(buildResult({ ...META, winner: "W", method: "points", margin: "1.3" })).toBe("");
    expect(buildResult({ ...META, method: "time" })).toBe("B+T");
    expect(buildResult({ ...META, method: "forfeit" })).toBe("B+F");
    expect(buildResult({ ...META, winner: "draw" })).toBe("Jigo");
    expect(buildResult({ ...META, winner: "void" })).toBe("Void");
    expect(buildResult({ ...META, winner: "" })).toBe("");
  });

  it("등록 전 빠진 항목을 알려준다", () => {
    expect(validateRecord(META, ["Q16"], "2026-12-15")).toEqual([]);
    expect(validateRecord(EMPTY_META, [], "2026-12-15")).toEqual([
      "black",
      "white",
      "tournament",
      "date",
      "result",
      "moves",
    ]);
    expect(validateRecord({ ...META, date: "2026-12-16" }, ["Q16"], "2026-12-15")).toEqual([
      "dateFuture",
    ]);
    expect(validateRecord({ ...META, komi: "six" }, [PASS], "2026-12-15")).toEqual([
      "komi",
      "moves",
    ]);
  });
});

describe("buildProSgf", () => {
  it("착수와 필요한 속성만 담는다", () => {
    const sgf = buildProSgf(META, ["Q16", "D4", PASS, "A19", "T1"]);
    expect(sgf).toContain("PB[Shin Jinseo]");
    expect(sgf).toContain("PW[Ding Hao]");
    expect(sgf).toContain("EV[31st Samsung Cup Final]");
    expect(sgf).toContain("RO[2]");
    expect(sgf).toContain("DT[2026-11-20]");
    expect(sgf).toContain("RE[B+R]");
    expect(sgf).toContain("KM[6.5]");
    expect(sgf).toContain(";B[pd];W[dp];B[];W[aa];B[ss])");
    expect(sgf).not.toMatch(/C\[/);
    // 기존 파서로 되읽어도 같은 수순.
    expect(parseSgf(sgf).moves.map((m) => m.coord)).toEqual(["Q16", "D4", null, "A19", "T1"]);
  });

  it("빈 선택 속성은 빼고 ]와 \\는 이스케이프", () => {
    const sgf = buildProSgf(
      { ...META, black: "A]B\\C", blackRank: "", whiteRank: "", gameNo: "" },
      ["Q16"],
    );
    expect(sgf).toContain("PB[A\\]B\\\\C]");
    expect(sgf).not.toContain("BR[");
    expect(sgf).not.toContain("RO[");
  });

  it("파일 이름", () => {
    expect(sgfFileName(META)).toBe("2026-11-20_Shin-Jinseo_Ding-Hao.sgf");
    expect(sgfFileName(EMPTY_META)).toBe("game.sgf");
  });
});

describe("임시 저장", () => {
  it("직렬화한 것을 그대로 되살린다", () => {
    const draft = { meta: META, moves: ["Q16", PASS, "D4"] };
    expect(parseDraft(serializeDraft(draft))).toEqual(draft);
  });

  it("손상된 값은 버린다", () => {
    expect(parseDraft(null)).toBeNull();
    expect(parseDraft("{")).toBeNull();
    expect(parseDraft(JSON.stringify({ moves: "Q16" }))).toBeNull();
    expect(parseDraft(JSON.stringify({ meta: {}, moves: ["I5"] }))).toBeNull();
    expect(parseDraft(JSON.stringify({ meta: {}, moves: ["Q20"] }))).toBeNull();
  });

  it("빠진 필드는 기본값으로 채운다", () => {
    expect(parseDraft(JSON.stringify({ meta: { black: "X", junk: 1 }, moves: [] }))).toEqual({
      meta: { ...EMPTY_META, black: "X" },
      moves: [],
    });
  });

  it("아무것도 입력하지 않았는지 판별", () => {
    expect(isDraftEmpty({ meta: EMPTY_META, moves: [] })).toBe(true);
    expect(isDraftEmpty({ meta: EMPTY_META, moves: ["Q16"] })).toBe(false);
    expect(isDraftEmpty({ meta: { ...EMPTY_META, black: "X" }, moves: [] })).toBe(false);
  });
});
