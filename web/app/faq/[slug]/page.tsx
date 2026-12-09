// FAQ 상세 — Breadcrumb + Hero + editorial-prose 본문 + 체험 CTA + prev/next (글로서리 상세와 동일 패턴).
import { notFound } from "next/navigation";
import Link from "@/components/LocaleLink";

import { getContent, getContentSlugs, htmlToText } from "../../../lib/content";
import { absoluteUrl } from "@/lib/i18n/paths";
import { requestLocale } from "@/lib/i18n/server";
import { translate, type Locale } from "@/lib/i18n/translate";
import { Hero } from "@/components/editorial/Hero";
import { RuleDivider } from "@/components/editorial/RuleDivider";
import PlayCta from "@/components/editorial/PlayCta";

interface AdjacentEntry {
  slug: string;
  title: string;
}

function adjacents(currentSlug: string, locale: Locale): { prev: AdjacentEntry | null; next: AdjacentEntry | null } {
  const slugs = getContentSlugs("faq");
  const idx = slugs.indexOf(currentSlug);
  if (idx < 0) return { prev: null, next: null };
  const toEntry = (s: string | undefined): AdjacentEntry | null => {
    if (!s) return null;
    const c = getContent("faq", s, locale);
    return c ? { slug: c.slug, title: c.title } : null;
  };
  return { prev: toEntry(slugs[idx - 1]), next: toEntry(slugs[idx + 1]) };
}

export default function FaqDetail({ params }: { params: { slug: string } }) {
  const locale = requestLocale();
  const c = getContent("faq", params.slug, locale);
  if (c === null) notFound();
  const { prev, next } = adjacents(params.slug, locale);
  const url = (p: string) => absoluteUrl(p, c.locale);

  // 검색 결과 Q&A 리치 표시를 위한 구조화 데이터 (schema.org QAPage).
  const qaJsonLd = {
    "@context": "https://schema.org",
    "@type": "QAPage",
    mainEntity: {
      "@type": "Question",
      name: c.title,
      acceptedAnswer: { "@type": "Answer", text: htmlToText(c.html) },
    },
  };

  // 탐색 경로 리치 표시를 위한 구조화 데이터 (schema.org BreadcrumbList).
  const breadcrumbJsonLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: translate(locale, "nav.home"), item: url("/") },
      { "@type": "ListItem", position: 2, name: translate(locale, "faq.volume"), item: url("/faq") },
      {
        "@type": "ListItem",
        position: 3,
        name: c.title,
        item: url(`/faq/${c.slug}`),
      },
    ],
  };

  return (
    <article className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:px-8" lang={c.locale}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(qaJsonLd).replace(/</g, "\\u003c") }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd).replace(/</g, "\\u003c") }}
      />
      <nav className="mb-6 flex items-center gap-2 font-mono text-xs uppercase tracking-label text-ink-faint">
        <Link href="/faq" className="transition-base hover:text-oxblood">
          FAQ
        </Link>
        <span aria-hidden>/</span>
        <span className="text-ink-mute">{c.title}</span>
      </nav>

      <Hero size="compact" volume="FAQ" title={c.title} subtitle={c.excerpt} />

      <div
        className="editorial-prose mt-8"
        dangerouslySetInnerHTML={{ __html: c.html }}
      />

      <PlayCta className="mt-12" />

      <RuleDivider weight="strong" className="mt-12" />

      <footer className="mt-6 flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-3 sm:flex-row sm:gap-6">
          {prev && (
            <Link
              href={`/faq/${prev.slug}`}
              className="group flex flex-col gap-1 font-sans text-sm text-ink-mute transition-base hover:text-oxblood"
            >
              <span className="font-mono text-[11px] font-semibold uppercase tracking-label text-ink-faint">
                ← {translate(locale, "glossary.prevEntry")}
              </span>
              <span className="font-serif text-base">{prev.title}</span>
            </Link>
          )}
          {next && (
            <Link
              href={`/faq/${next.slug}`}
              className="group flex flex-col gap-1 font-sans text-sm text-ink-mute transition-base hover:text-oxblood sm:items-end sm:text-right"
            >
              <span className="font-mono text-[11px] font-semibold uppercase tracking-label text-ink-faint">
                {translate(locale, "glossary.nextEntry")} →
              </span>
              <span className="font-serif text-base">{next.title}</span>
            </Link>
          )}
        </div>
      </footer>
    </article>
  );
}
