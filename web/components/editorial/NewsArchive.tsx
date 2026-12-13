"use client";
// 주요 뉴스 목록 — 홈 속보로 게시했던 소식을 최신순으로 보여 준다.
import { ExternalLink } from "lucide-react";
import { useT, useLocale } from "@/lib/i18n";
import type { NewsArchiveItem } from "@/lib/newsHook";
import { Hero } from "@/components/editorial/Hero";
import { EmptyState } from "@/components/editorial/EmptyState";
import PlayCta from "@/components/editorial/PlayCta";

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^(www|m|w|v)\./, "");
  } catch {
    return url;
  }
}

function formatDate(iso: string, locale: "ko" | "en"): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  // 날짜만 있는 값이라 시간대에 따라 하루 밀리지 않도록 UTC로 고정해 표기한다.
  return new Intl.DateTimeFormat(locale === "ko" ? "ko-KR" : "en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function NewsArchive({ items }: { items: NewsArchiveItem[] }) {
  const t = useT();
  const [locale] = useLocale();

  return (
    <div className="mx-auto max-w-3xl px-2 py-8 sm:px-6 md:py-12">
      <Hero title={t("news.title")} subtitle={t("news.subtitle")} />

      {items.length === 0 ? (
        <EmptyState className="mt-8 rounded-sm" title={t("news.empty")} />
      ) : (
        <ol className="mt-2 flex flex-col">
          {items.map((item) => {
            const title = locale === "ko" ? item.title_ko : item.title_en;
            const body = locale === "ko" ? item.body_ko : item.body_en;
            return (
              <li key={item.source_url} className="border-b border-ink-faint py-7">
                <article className="flex flex-col gap-2">
                  <time
                    dateTime={item.updated_at}
                    className="font-mono text-xs tabular-nums text-ink-mute"
                  >
                    {formatDate(item.updated_at, locale)}
                  </time>
                  {title && (
                    <h2 className="font-sans text-lg font-semibold leading-snug text-ink">{title}</h2>
                  )}
                  <p className="font-sans text-sm leading-relaxed text-ink">{body}</p>
                  <a
                    href={item.source_url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="inline-flex items-center gap-1 self-start py-1 font-sans text-xs text-ink-mute underline-offset-4 transition-base hover:text-accent hover:underline"
                  >
                    {t("news.source")} · {hostOf(item.source_url)}
                    <ExternalLink size={16} strokeWidth={1.5} aria-hidden />
                  </a>
                </article>
              </li>
            );
          })}
        </ol>
      )}

      <PlayCta className="mt-10" />
    </div>
  );
}
