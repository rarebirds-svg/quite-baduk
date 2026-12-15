// 프로 기보 기전·단계·국수 표기 포매터 테스트.
import { describe, it, expect, beforeEach } from "vitest";
import { formatProEvent } from "@/lib/proEvent";
import { setLocale } from "@/lib/i18n";

describe("formatProEvent (ko)", () => {
  beforeEach(() => setLocale("ko"));

  it("기전+단계+국수", () => {
    expect(formatProEvent("10th Chunlan Cup Final", "Final 3", "ko")).toBe(
      "제10회 춘란배 결승 제3국",
    );
  });
  it("Final 키워드 없어도 국수로 결승 판정", () => {
    expect(formatProEvent("10th Ing Cup", "2", "ko")).toBe(
      "제10회 응씨배 결승 제2국",
    );
  });
  it("준결승·8강·N강은 결승으로 잘못 읽지 않는다", () => {
    expect(formatProEvent("31st Samsung Cup Semifinal", "2", "ko")).toBe(
      "제31회 삼성화재배 준결승 제2국",
    );
    expect(formatProEvent("16th Chunlan Cup Quarterfinal", null, "ko")).toBe(
      "제16회 춘란배 8강",
    );
    expect(formatProEvent("31st LG Cup Round of 16", null, "ko")).toBe(
      "제31회 LG배 16강",
    );
  });
  it("연승전(농심배)은 판 번호가 있어도 결승이 아니다", () => {
    expect(formatProEvent("28th Nongshim Cup", "8", "ko")).toBe(
      "제28회 농심신라면배 제8국",
    );
  });
  it("예선", () => {
    expect(formatProEvent("Ing Cup, Korean preliminary", null, "ko")).toBe(
      "응씨배 예선",
    );
  });
  it("미지 기전은 원문 + 국수", () => {
    expect(formatProEvent("Dosaku Castle Game", "1", "ko")).toBe(
      "Dosaku Castle Game 제1국",
    );
  });
  it("event 없으면 빈 문자열", () => {
    expect(formatProEvent(null, "3", "ko")).toBe("");
  });
});

describe("formatProEvent (en)", () => {
  beforeEach(() => setLocale("en"));

  it("원문 유지 + Game N", () => {
    expect(formatProEvent("10th Chunlan Cup Final", "Final 3", "en")).toBe(
      "10th Chunlan Cup Final · Game 3",
    );
  });
  it("국수 없으면 원문만", () => {
    expect(formatProEvent("Ing Cup, Korean preliminary", null, "en")).toBe(
      "Ing Cup, Korean preliminary",
    );
  });
});

describe("formatProEvent — 일반 base", () => {
  it("ko: 비-Cup 기전도 한글 (Castle Game)", () => {
    setLocale("ko");
    expect(formatProEvent("Castle Game", null, "ko")).toBe("어성기");
  });
  it("ko: 서수+base+국수 (Agon-Kiriyama)", () => {
    setLocale("ko");
    expect(formatProEvent("32nd Agon-Kiriyama Cup", "4", "ko")).toBe(
      "제32회 아곤·기리야마배 결승 제4국",
    );
  });
  it("ko: 미매핑 base는 원문 폴백", () => {
    setLocale("ko");
    expect(formatProEvent("All Japan #1", null, "ko")).toBe("All Japan #1");
  });
});

describe("formatProEvent — 홈 추천에 뜨는 일본 기전", () => {
  it("테이케이배 계열을 한글로", () => {
    expect(formatProEvent("5th Teikei Legend Cup", "Final", "ko")).toBe("제5회 테이케이 레전드배");
    expect(formatProEvent("5th Teikei Shunei Cup Final", null, "ko")).toBe(
      "제5회 테이케이 슌에이배 결승",
    );
    expect(formatProEvent("5th Teikei Woman's Legend Cup", null, "ko")).toBe(
      "제5회 테이케이 여자 레전드배",
    );
    expect(formatProEvent("5th Teikei Legend Cup", "Final", "en")).toBe("5th Teikei Legend Cup");
  });
});
