// FAQ 인덱스 — server fetch + client wrapper (Hero + accordion + CTA).
import type { Metadata } from "next";
import { alternatesFor, pick, requestLocale } from "@/lib/i18n/server";

import { getContent, getContentSlugs, htmlToText } from "../../lib/content";
import { FaqClient } from "./_FaqClient";

// 콘텐츠 md 추가를 재빌드·재시작 없이 노출 — 요청 시 fs 재읽기.
export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return {
    // absolute — 루트 template의 브랜드 재부착(이중 브랜딩) 방지.
    title: { absolute: pick({ ko: "자주 묻는 질문 — inkbaduk", en: "FAQ — playing Go against AI on inkbaduk" }) },
    description: pick({
      ko: "inkbaduk의 AI 바둑·복기·세션 등에 대한 자주 묻는 질문.",
      en: "Answers about playing Go against KataGo on inkbaduk: levels, handicaps, rules, scoring, reviews and saving your games.",
    }),
  alternates: alternatesFor("/faq"),
  };
}

export default function FaqIndex() {
  const locale = requestLocale();
  const slugs = getContentSlugs("faq");
  const items = slugs
    .map((s) => getContent("faq", s, locale))
    .filter((c): c is NonNullable<typeof c> => c !== null)
    .map((c) => ({ slug: c.slug, title: c.title, html: c.html }));

  // 검색 결과 FAQ 리치 표시를 위한 구조화 데이터 (schema.org FAQPage).
  const faqJsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((it) => ({
      "@type": "Question",
      name: it.title,
      acceptedAnswer: { "@type": "Answer", text: htmlToText(it.html) },
    })),
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:px-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd).replace(/</g, "\\u003c") }}
      />
      <FaqClient items={items} />
    </div>
  );
}
