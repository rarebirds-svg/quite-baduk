// 어드민 "착수 직접 입력" — 바둑판으로 기록한 수순이 SGF로 조립돼 기존 업로드 API로 가는지 검증.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProGameRecorder } from "@/components/admin/ProGameRecorder";
import { DRAFT_KEY, EMPTY_META, parseDraft, serializeDraft } from "@/lib/proRecorder";

const board = () => screen.getByRole("application", { name: /Go board/ });

// 키보드로 한 수 둔다 — 첫 Enter는 커서(천원)를 띄우고, 화살표로 옮긴 뒤 Enter로 착수.
function playAt(keys: string[]) {
  for (const key of keys) fireEvent.keyDown(board(), { key });
  fireEvent.keyDown(board(), { key: "Enter" });
}

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function fillMeta() {
  fill("흑 기사명", "신진서");
  fill("백 기사명", "Ding Hao");
  fill("대회명", "삼성화재배");
  fill("회차", "31");
  fill("단계", "final");
  fill("국(판)", "2");
  fill("대국일", "2026-11-20");
  fill("결과", "B");
}

async function sentSgf(fetchMock: ReturnType<typeof vi.fn>): Promise<string> {
  const form = fetchMock.mock.calls[0][1].body as FormData;
  const file = form.get("files") as File;
  return await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(file);
  });
}

describe("ProGameRecorder", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(window, "confirm").mockReturnValue(true);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("바둑판으로 둔 수를 번갈아 기록하고 무르기·임시 저장이 된다", async () => {
    render(<ProGameRecorder />);
    fireEvent.keyDown(board(), { key: "Enter" }); // 커서 띄우기(K10)
    playAt([]); // 흑 K10
    playAt(["ArrowRight"]); // 백 L10
    expect(screen.getByText("2 / 2수 · L10")).toBeInTheDocument();
    expect(screen.getByText(/다음 3수 · 흑 차례/)).toBeInTheDocument();

    // 돌이 있는 자리는 기록되지 않는다.
    playAt([]);
    expect(screen.getByRole("status")).toHaveTextContent("이미 돌이 있는 자리입니다.");
    expect(screen.getByText("2 / 2수 · L10")).toBeInTheDocument();

    await waitFor(() =>
      expect(parseDraft(localStorage.getItem(DRAFT_KEY))?.moves).toEqual(["K10", "L10"]),
    );

    fireEvent.click(screen.getByRole("button", { name: "한 수 무르기" }));
    expect(screen.getByText("1 / 1수 · K10")).toBeInTheDocument();
    await waitFor(() =>
      expect(parseDraft(localStorage.getItem(DRAFT_KEY))?.moves).toEqual(["K10"]),
    );
  });

  it("임시 저장을 불러오고, 지난 수의 위치를 고칠 수 있다", async () => {
    localStorage.setItem(
      DRAFT_KEY,
      serializeDraft({ meta: { ...EMPTY_META, black: "Shin Jinseo" }, moves: ["Q16", "D4", "Q4"] }),
    );
    render(<ProGameRecorder />);
    await waitFor(() => expect(screen.getByText("3 / 3수 · Q4")).toBeInTheDocument());
    expect(screen.getByLabelText("흑 기사명")).toHaveValue("Shin Jinseo");

    fireEvent.click(screen.getByRole("button", { name: "한 수 앞으로" }));
    expect(screen.getByText("2 / 3수 · D4")).toBeInTheDocument();

    // 지난 장면에서는 새 수가 들어가지 않는다.
    fireEvent.keyDown(board(), { key: "Enter" });
    playAt([]);
    expect(screen.getByText("2 / 3수 · D4")).toBeInTheDocument();

    // '이 수 고치기' — 2수째를 K10으로.
    fireEvent.click(screen.getByRole("button", { name: "이 수 고치기" }));
    playAt([]);
    expect(screen.getByText("2 / 3수 · K10")).toBeInTheDocument();
    await waitFor(() =>
      expect(parseDraft(localStorage.getItem(DRAFT_KEY))?.moves).toEqual(["Q16", "K10", "Q4"]),
    );

    // 뒤 수와 겹치는 자리(Q4)로는 고칠 수 없다.
    fireEvent.click(screen.getByRole("button", { name: "이 수 고치기" }));
    playAt([..."RRRRRR"].map(() => "ArrowRight").concat([..."DDDDDD"].map(() => "ArrowDown")));
    expect(screen.getByRole("status")).toHaveTextContent("3수째를 둘 수 없게 됩니다");

    // '이후 수 지우기'
    fireEvent.click(screen.getByRole("button", { name: "이후 수 지우기" }));
    expect(screen.getByText("2 / 2수 · K10")).toBeInTheDocument();
  });

  it("정보를 다 채우고 확인란을 체크해야 등록되고, SGF를 업로드 API로 보낸다", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ inserted: 1, skipped: 0, failed: [] }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const onRegistered = vi.fn();
    render(<ProGameRecorder onRegistered={onRegistered} />);

    fireEvent.keyDown(board(), { key: "Enter" });
    playAt([]); // 흑 K10
    playAt(["ArrowRight"]); // 백 L10

    const register = screen.getByRole("button", { name: "기보 등록" });
    expect(register).toBeDisabled();
    expect(screen.getByText(/등록하려면 채워야 할 항목/)).toHaveTextContent("흑 기사명");

    fillMeta();
    expect(screen.getByText(/신진서 vs 딩하오 · 제31회 삼성화재배 결승 제2국/)).toHaveTextContent(
      "흑 불계승",
    );
    expect(register).toBeDisabled(); // 확인란 전

    fireEvent.click(screen.getByRole("checkbox"));
    expect(register).toBeEnabled();
    fireEvent.click(register);

    await waitFor(() => expect(onRegistered).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/pro-games",
      expect.objectContaining({ method: "POST", credentials: "include" }),
    );
    const sgf = await sentSgf(fetchMock);
    expect(sgf).toContain("PB[Shin Jinseo]PW[Ding Hao]EV[31st Samsung Cup Final]RO[2]");
    expect(sgf).toContain("DT[2026-11-20]RE[B+R];B[jj];W[kj])");

    // 등록 뒤: 수순·결과는 비우고 기사·대회 정보는 다음 판을 위해 남긴다.
    expect(screen.getByRole("status")).toHaveTextContent("등록했습니다");
    expect(screen.getByText("0 / 0수")).toBeInTheDocument();
    expect(screen.getByLabelText("흑 기사명")).toHaveValue("신진서");
    expect(screen.getByLabelText("결과")).toHaveValue("");
    expect(screen.getByRole("checkbox")).not.toBeChecked();
  });

  it("중복·로그인 만료를 알려주고 수순은 남긴다", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ inserted: 0, skipped: 1, failed: [] }),
      })
      .mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) });
    vi.stubGlobal("fetch", fetchMock);
    render(<ProGameRecorder />);
    fireEvent.keyDown(board(), { key: "Enter" });
    playAt([]);
    fillMeta();
    fireEvent.click(screen.getByRole("checkbox"));

    fireEvent.click(screen.getByRole("button", { name: "기보 등록" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("이미 등록돼 있어"),
    );
    fireEvent.click(screen.getByRole("button", { name: "기보 등록" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("관리자 로그인이 만료됐습니다"),
    );
    expect(screen.getByText("1 / 1수 · K10")).toBeInTheDocument();
  });
});
