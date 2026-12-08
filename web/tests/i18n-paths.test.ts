// URL 기반 다국어 경로 규칙 — 접두사 처리, 공개 영어판 판정, canonical·hreflang 조립.
import { describe, it, expect } from "vitest";

import {
  absoluteUrl,
  buildAlternates,
  hasEnglishVersion,
  localizePath,
  splitLocale,
} from "@/lib/i18n/paths";

describe("splitLocale", () => {
  it("strips the /en prefix", () => {
    expect(splitLocale("/en")).toEqual({ locale: "en", path: "/" });
    expect(splitLocale("/en/")).toEqual({ locale: "en", path: "/" });
    expect(splitLocale("/en/daily")).toEqual({ locale: "en", path: "/daily" });
  });
  it("treats unprefixed paths as Korean", () => {
    expect(splitLocale("/")).toEqual({ locale: "ko", path: "/" });
    expect(splitLocale("/english-tips")).toEqual({ locale: "ko", path: "/english-tips" });
  });
});

describe("localizePath", () => {
  it("adds and removes the prefix, keeping query and hash", () => {
    expect(localizePath("/", "en")).toBe("/en");
    expect(localizePath("/daily?d=1#x", "en")).toBe("/en/daily?d=1#x");
    expect(localizePath("/en/daily?d=1", "ko")).toBe("/daily?d=1");
    expect(localizePath("/en/daily", "en")).toBe("/en/daily");
  });
  it("leaves external and language-neutral paths alone", () => {
    expect(localizePath("https://example.com/a", "en")).toBe("https://example.com/a");
    expect(localizePath("//cdn.example.com/a", "en")).toBe("//cdn.example.com/a");
    expect(localizePath("/admin/stats", "en")).toBe("/admin/stats");
    expect(localizePath("/api/session", "en")).toBe("/api/session");
    expect(localizePath("#top", "en")).toBe("#top");
  });
});

describe("hasEnglishVersion", () => {
  it("covers translated public screens and pro game pages", () => {
    expect(hasEnglishVersion("/")).toBe(true);
    expect(hasEnglishVersion("/daily")).toBe(true);
    expect(hasEnglishVersion("/spectate/pro/42")).toBe(true);
  });
  it("excludes Korean-only content and private screens", () => {
    expect(hasEnglishVersion("/spectate/picks")).toBe(false);
    expect(hasEnglishVersion("/faq/board-sizes")).toBe(false);
    expect(hasEnglishVersion("/game/new")).toBe(false);
  });
});

describe("buildAlternates", () => {
  it("emits locale canonical and hreflang with English x-default", () => {
    expect(buildAlternates("/daily", "en")).toEqual({
      canonical: "https://inkbaduk.com/en/daily",
      languages: {
        ko: "https://inkbaduk.com/daily",
        en: "https://inkbaduk.com/en/daily",
        "x-default": "https://inkbaduk.com/en/daily",
      },
    });
    expect(buildAlternates("/", "ko").canonical).toBe("https://inkbaduk.com/");
    expect(absoluteUrl("/", "en")).toBe("https://inkbaduk.com/en");
  });
  it("points /en copies of Korean-only pages at the Korean canonical", () => {
    expect(buildAlternates("/faq/board-sizes", "en")).toEqual({
      canonical: "https://inkbaduk.com/faq/board-sizes",
    });
  });
});
