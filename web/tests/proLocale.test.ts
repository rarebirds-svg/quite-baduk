// 프로 기보 기사명·단 한글 표기 헬퍼 테스트.
import { describe, it, expect } from "vitest";
import { localizePlayer, localizeRank } from "@/lib/proLocale";

describe("localizePlayer", () => {
  it("ko: 매핑 있으면 한글", () => {
    expect(localizePlayer("Lee Changho", "ko")).toBe("이창호");
    expect(localizePlayer("Honinbo Dosaku", "ko")).toBe("혼인보 도사쿠");
  });
  it("ko: 매핑 없으면 원문", () => {
    expect(localizePlayer("Nonexistent Player", "ko")).toBe("Nonexistent Player");
  });
  it("en: 항상 원문", () => {
    expect(localizePlayer("Lee Changho", "en")).toBe("Lee Changho");
  });
});

describe("localizeRank", () => {
  it("ko: 선행 단 토큰만 한글", () => {
    expect(localizeRank("9p", "ko")).toBe("9단");
    expect(localizeRank("9p, Kisei, Judan, Oza", "ko")).toBe("9단");
    expect(localizeRank("7d", "ko")).toBe("7단");
  });
  it("ko: 단 없이 타이틀만 적힌 기록은 타이틀을 한글로", () => {
    expect(localizeRank("Honinbo", "ko")).toBe("본인방");
    expect(localizeRank("Meijin/Gosei", "ko")).toBe("명인·고세이");
    expect(localizeRank("Kisei, Judan", "ko")).toBe("기성·십단");
    // 낯선 표기가 섞이면 원문 그대로.
    expect(localizeRank("Honinbo, insei", "ko")).toBe("Honinbo, insei");
    expect(localizeRank("Honinbo", "en")).toBe("Honinbo");
  });
  it("ko: 비표준/빈값", () => {
    expect(localizeRank("insei", "ko")).toBe("insei");
    expect(localizeRank(null, "ko")).toBe("");
  });
  it("en: 원문", () => {
    expect(localizeRank("9p, Kisei", "en")).toBe("9p, Kisei");
    expect(localizeRank(null, "en")).toBe("");
  });
});

describe("repairMojibake / placeholder names", () => {
  it("restores UTF-8 names that were decoded as Latin-1", async () => {
    const { repairMojibake, localizePlayer } = await import("@/lib/proLocale");
    const broken = Array.from(new TextEncoder().encode("福井正一"), (b) => String.fromCharCode(b)).join("");
    expect(repairMojibake(broken)).toBe("福井正一");
    expect(localizePlayer(broken, "en")).toBe("福井正一");
  });
  it("leaves correct names alone", async () => {
    const { repairMojibake } = await import("@/lib/proLocale");
    expect(repairMojibake("Lee Changho")).toBe("Lee Changho");
    expect(repairMojibake("이창호")).toBe("이창호");
    expect(repairMojibake("Müller")).toBe("Müller");
  });
  it("shows colour-only placeholder names in English on the English site", async () => {
    const { localizePlayer } = await import("@/lib/proLocale");
    expect(localizePlayer("흑", "en")).toBe("Black");
    expect(localizePlayer("흑", "ko")).toBe("흑");
  });
});
