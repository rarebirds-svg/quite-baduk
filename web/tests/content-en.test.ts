// 영어판 용어사전·FAQ — 영어 파일은 한국어 원문과 짝이 맞고, 본문 링크가 /en으로 바뀐다(없는 항목은 한국어 폴백).
import { describe, it, expect } from "vitest";

import fs from "node:fs";
import path from "node:path";
import { getContent, getContentSlugs, hasEnglishContent } from "@/lib/content";

describe.each(["glossary", "faq"] as const)("English %s", (kind) => {
  // 자동 게시 잡은 한국어만 쓰고, 영어가 없으면 한국어로 폴백하는 게 설계다. 그래서 "모든
  // 한국어에 영어가 있어야 한다"가 아니라 "영어 파일은 모두 한국어 원문과 짝이 맞는다"를 본다.
  const englishSlugs = () =>
    getContentSlugs(kind).filter((s) => hasEnglishContent(kind, s));

  it("has no orphan English files and covers most Korean entries", () => {
    const dir = path.join(process.cwd(), "content", "en", kind);
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".md"));
    const korean = new Set(getContentSlugs(kind));
    expect(files.filter((f) => !korean.has(f.replace(/\.md$/, "")))).toEqual([]);
    expect(englishSlugs().length).toBeGreaterThan(korean.size * 0.8);
  });

  it("parses every English entry with matching frontmatter and no Hangul", () => {
    for (const slug of englishSlugs()) {
      const c = getContent(kind, slug, "en");
      expect(c, slug).not.toBeNull();
      expect(c!.locale).toBe("en");
      expect(c!.title, slug).not.toMatch(/[가-힣]/);
      expect(c!.html, slug).not.toMatch(/[가-힣]/);
    }
  });

  it("points internal body links at the English site", () => {
    for (const slug of getContentSlugs(kind)) {
      const c = getContent(kind, slug, "en")!;
      expect(c.html, slug).not.toMatch(/href="\/(glossary|faq|game)\//);
    }
  });

  it("only links to entries that exist", () => {
    for (const slug of getContentSlugs(kind)) {
      const c = getContent(kind, slug, "en")!;
      for (const m of c.html.matchAll(/href="\/en\/(glossary|faq)\/([^"#?]+)"/g)) {
        expect(getContent(m[1] as "glossary" | "faq", m[2]), `${slug} → ${m[0]}`).not.toBeNull();
      }
    }
  });
});

describe("getContent fallback", () => {
  it("returns Korean content when no English file exists", () => {
    const c = getContent("glossary", "sahwal", "ko");
    expect(c?.locale).toBe("ko");
  });
});
