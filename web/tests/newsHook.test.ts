// news-hook.json 로더의 계약(필드 형태·누락/손상 파일 처리)을 검증한다 — 시드 내용 자체는 주간 자동화가 덮어쓰므로 값 고정 assert는 하지 않는다.
import fs from "node:fs";
import { describe, it, expect, vi, afterEach } from "vitest";
import { getNewsHook } from "../lib/newsHook";

describe("getNewsHook", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("실제 시드 파일에서 6개 필드를 모두 비어있지 않은 문자열로 반환한다", () => {
    const data = getNewsHook();
    expect(data).not.toBeNull();
    const fields = [
      "updated_at",
      "source_url",
      "body_ko",
      "body_en",
      "guide_ko",
      "guide_en",
    ] as const;
    for (const field of fields) {
      expect(typeof data![field]).toBe("string");
      expect(data![field].length).toBeGreaterThan(0);
    }
  });

  it("updated_at은 YYYY-MM-DD 형식이다", () => {
    const data = getNewsHook();
    expect(data!.updated_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("source_url은 https 프로토콜의 유효한 URL이다", () => {
    const data = getNewsHook();
    expect(new URL(data!.source_url).protocol).toBe("https:");
  });

  it("파일이 없으면 null을 반환한다", () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(false);
    expect(getNewsHook()).toBeNull();
  });

  it("JSON이 손상돼 있으면 예외를 던지지 않고 null을 반환한다", () => {
    vi.spyOn(fs, "existsSync").mockReturnValue(true);
    vi.spyOn(fs, "readFileSync").mockReturnValue("{ not valid json");
    expect(getNewsHook()).toBeNull();
  });
});

describe("getNewsArchive", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("실제 아카이브를 최신순으로, 출처가 겹치지 않게 돌려준다", async () => {
    const { getNewsArchive } = await import("../lib/newsHook");
    const items = getNewsArchive();
    expect(items.length).toBeGreaterThan(0);
    const dates = items.map((i) => i.updated_at);
    expect([...dates].sort().reverse()).toEqual(dates);
    expect(new Set(items.map((i) => i.source_url)).size).toBe(items.length);
    for (const i of items) {
      expect(i.updated_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(new URL(i.source_url).protocol).toBe("https:");
      expect(i.body_ko.length).toBeGreaterThan(0);
      expect(i.body_en.length).toBeGreaterThan(0);
    }
  });

  it("지금 홈에 걸린 속보가 아카이브에 없으면 맨 앞에 합친다", async () => {
    const { getNewsArchive } = await import("../lib/newsHook");
    const real = fs.readFileSync.bind(fs);
    const fresh = {
      updated_at: "2099-01-01",
      source_url: "https://example.com/fresh",
      body_ko: "새 소식",
      body_en: "Fresh news",
      guide_ko: "안내",
      guide_en: "Guide",
    };
    vi.spyOn(fs, "readFileSync").mockImplementation(((p: fs.PathOrFileDescriptor, ...rest: unknown[]) =>
      String(p).endsWith("news-hook.json")
        ? JSON.stringify(fresh)
        : (real as (...a: unknown[]) => unknown)(p, ...rest)) as typeof fs.readFileSync);
    const items = getNewsArchive();
    expect(items[0].source_url).toBe("https://example.com/fresh");
    expect(items.filter((i) => i.source_url === fresh.source_url)).toHaveLength(1);
  });

  it("아카이브 파일이 깨져 있어도 현재 속보만으로 버틴다", async () => {
    const { getNewsArchive } = await import("../lib/newsHook");
    const real = fs.readFileSync.bind(fs);
    vi.spyOn(fs, "readFileSync").mockImplementation(((p: fs.PathOrFileDescriptor, ...rest: unknown[]) =>
      String(p).endsWith("news-archive.json")
        ? "{ not json"
        : (real as (...a: unknown[]) => unknown)(p, ...rest)) as typeof fs.readFileSync);
    const items = getNewsArchive();
    expect(items).toHaveLength(1);
  });
});
