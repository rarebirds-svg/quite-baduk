// 글로서리 상세 페이지 SEO 메타.
import type { Metadata } from "next";
import { alternatesFor, requestLocale } from "@/lib/i18n/server";
import type { ReactNode } from "react";

import { getContent, hasEnglishContent } from "../../../lib/content";

export function generateMetadata(
  { params }: { params: { slug: string } },
): Metadata {
  const locale = requestLocale();
  const c = getContent("glossary", params.slug, locale);
  if (c === null) return { robots: { index: false, follow: false } };
  const title = c.seoTitle ?? (c.locale === "en" ? `${c.title} — inkbaduk Go glossary` : `${c.title} — inkbaduk 바둑 용어`);
  const description = c.excerpt || (c.locale === "en" ? `"${c.title}" explained — Go glossary.` : `바둑 용어 "${c.title}" 해설.`);
  // 영어판 파일이 없는 항목은 /en으로 들어와도 한국어 원문을 정본으로 둔다.
  const alternates = alternatesFor(`/glossary/${c.slug}`, hasEnglishContent("glossary", c.slug));
  const canonical = alternates.canonical;
  return {
    // absolute — 루트 template("%s — Inkbaduk")의 브랜드 재부착을 막아 이중 브랜딩 방지.
    title: { absolute: title },
    description,
    alternates,
    openGraph: {
      title,
      description,
      url: canonical,
      type: "article",
      locale: c.locale === "en" ? "en_US" : "ko_KR",
      images: ["/og-image.png"],
    },
  };
}

export default function GlossaryLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
