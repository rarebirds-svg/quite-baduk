// 글로서리 상세 페이지 — 마크다운 본문을 server-side 렌더.
import Link from "@/components/LocaleLink";
import { notFound } from "next/navigation";

import { getContent } from "../../../lib/content";
import { absoluteUrl } from "@/lib/i18n/paths";
import { requestLocale } from "@/lib/i18n/server";
import { translate } from "@/lib/i18n/translate";
import PlayCta from "@/components/editorial/PlayCta";
import ShareButtons from "@/components/editorial/ShareButtons";

export default function GlossaryDetail({
  params,
}: {
  params: { slug: string };
}) {
  const locale = requestLocale();
  const c = getContent("glossary", params.slug, locale);
  if (c === null) notFound();
  const url = (p: string) => absoluteUrl(p, c.locale);

  // 관련 용어 — 존재하는 항목만 링크로 노출(크롤 가능한 내부링크).
  const relatedItems = (c.related ?? [])
    .map((slug) => getContent("glossary", slug, locale))
    .filter((r): r is NonNullable<typeof r> => r !== null);

  // 검색 결과 용어 리치 표시를 위한 구조화 데이터 (schema.org DefinedTerm).
  const definedTermJsonLd = {
    "@context": "https://schema.org",
    "@type": "DefinedTerm",
    name: c.title,
    description: c.excerpt,
    inDefinedTermSet: url("/glossary"),
  };

  // 탐색 경로 리치 표시를 위한 구조화 데이터 (schema.org BreadcrumbList).
  const breadcrumbJsonLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: translate(locale, "nav.home"), item: url("/") },
      {
        "@type": "ListItem",
        position: 2,
        name: translate(locale, "breadcrumb.glossary"),
        item: url("/glossary"),
      },
      {
        "@type": "ListItem",
        position: 3,
        name: c.title,
        item: url(`/glossary/${c.slug}`),
      },
    ],
  };

  return (
    <article className="prose" lang={c.locale}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(definedTermJsonLd).replace(/</g, "\\u003c") }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd).replace(/</g, "\\u003c") }}
      />
      <header>
        <h1>{c.title}</h1>
      </header>
      <div dangerouslySetInnerHTML={{ __html: c.html }} />
      {relatedItems.length > 0 && (
        <nav aria-label={translate(locale, "glossary.related")} className="not-prose mt-10 border-t border-ink-faint pt-6">
          <h2 className="mb-3 font-mono text-xs uppercase tracking-label text-ink-faint">
            {translate(locale, "glossary.related")}
          </h2>
          <ul className="flex flex-wrap gap-x-4 gap-y-2">
            {relatedItems.map((r) => (
              <li key={r.slug}>
                <Link
                  href={`/glossary/${r.slug}`}
                  className="font-sans text-sm text-oxblood transition-base hover:underline"
                >
                  {r.title}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <ShareButtons
        title={c.title}
        url={url(`/glossary/${c.slug}`)}
        className="mt-10 border-t border-ink-faint pt-6"
      />
      <PlayCta className="mt-12" />
    </article>
  );
}
