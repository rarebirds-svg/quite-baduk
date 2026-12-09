// 글로서리 인덱스 — server에서 데이터 fetch, client wrapper가 Hero + 검색 + 그리드 렌더.
import type { Metadata } from "next";
import { alternatesFor, pick, requestLocale } from "@/lib/i18n/server";

import { getContent, getContentSlugs } from "../../lib/content";
import { GlossaryClient } from "./_GlossaryClient";

// 콘텐츠 md 추가를 재빌드·재시작 없이 노출 — 요청 시 fs 재읽기.
export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return {
    // absolute — 루트 template의 브랜드 재부착(이중 브랜딩) 방지.
    title: { absolute: pick({ ko: "바둑 용어 — inkbaduk", en: "Go glossary — terms explained for beginners — inkbaduk" }) },
    description: pick({
      ko: "단·급·계가·축·패 등 바둑 용어 해설.",
      en: "Go terms explained for beginners: atari, ladder, ko, seki, komi, life and death, ranks and more.",
    }),
  alternates: alternatesFor("/glossary"),
  };
}

export default function GlossaryIndex() {
  const locale = requestLocale();
  const slugs = getContentSlugs("glossary");
  const items = slugs
    .map((s) => getContent("glossary", s, locale))
    .filter((c): c is NonNullable<typeof c> => c !== null)
    .map((c) => ({ slug: c.slug, title: c.title, excerpt: c.excerpt }));

  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:px-8">
      <GlossaryClient items={items} />
    </div>
  );
}
