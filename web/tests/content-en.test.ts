// 영어판 용어사전·FAQ — 모든 한국어 항목에 같은 slug의 영어판이 있고, 본문 링크가 /en으로 바뀐다.
import { describe, it, expect } from "vitest";

import { getContent, getContentSlugs, hasEnglishContent } from "@/lib/content";

describe.each(["glossary", "faq"] as const)("English %s", (kind) => {
  it("has an English file for every Korean entry", () => {
    const missing = getContentSlugs(kind).filter((s) => !hasEnglishContent(kind, s));
    expect(missing).toEqual([]);
  });

  it("parses every English entry with matching frontmatter and no Hangul", () => {
    for (const slug of getContentSlugs(kind)) {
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
