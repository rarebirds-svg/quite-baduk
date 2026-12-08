// 글로서리 상세 페이지 SEO 메타.
import type { Metadata } from "next";
import { alternatesFor } from "@/lib/i18n/server";
import type { ReactNode } from "react";

import { getContent } from "../../../lib/content";

const BASE = "https://inkbaduk.com";

export function generateMetadata(
  { params }: { params: { slug: string } },
): Metadata {
  const c = getContent("glossary", params.slug);
  if (c === null) return { robots: { index: false, follow: false } };
  const title = c.seoTitle ?? `${c.title} — inkbaduk 바둑 용어`;
  const description = c.excerpt || `바둑 용어 "${c.title}" 해설.`;
  const canonical = `${BASE}/glossary/${c.slug}`;
  return {
    // absolute — 루트 template("%s — Inkbaduk")의 브랜드 재부착을 막아 이중 브랜딩 방지.
    title: { absolute: title },
    description,
    alternates: alternatesFor(`/glossary/${c.slug}`),
    openGraph: {
      title,
      description,
      url: canonical,
      type: "article",
      locale: "ko_KR",
      images: ["/og-image.png"],
    },
  };
}

export default function GlossaryLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
