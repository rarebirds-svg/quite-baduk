"use client";
// 전 페이지 공통 푸터 — InkBaduk 워드마크·정책 링크·저작권을 담는다.
import Link from "@/components/LocaleLink";
import { Globe } from "lucide-react";
import { useT, useLocale, switchLocale } from "@/lib/i18n";
import { BrandMark } from "@/components/editorial/BrandMark";
import { IS_APP_SHELL } from "@/lib/appShell";
import { useChromeMode } from "@/lib/hooks/useChromeMode";

const ALL_FOOTER_LINKS = [
  { href: "/spectate/pro", key: "home.footerPro" },
  { href: "/glossary", key: "home.footerGlossary" },
  { href: "/faq", key: "home.footerFaq" },
  { href: "/privacy", key: "home.footerPrivacy" },
  { href: "/terms", key: "home.footerTerms" },
  { href: "/support", key: "home.footerSupport" },
];

// 앱 셸 빌드에서 제외되는 웹 전용 경로 — 스토어 정책(/support)과 미포함 라우트.
const WEB_ONLY_HREFS = new Set(["/support", "/supporters", "/glossary", "/faq"]);

export default function Footer() {
  const t = useT();
  const [locale] = useLocale();
  const { mode } = useChromeMode();
  const year = new Date().getFullYear();
  const otherLocale = locale === "ko" ? "en" : "ko";
  const links = IS_APP_SHELL
    ? ALL_FOOTER_LINKS.filter((l) => !WEB_ONLY_HREFS.has(l.href))
    : ALL_FOOTER_LINKS;

  // 대국 화면은 판과 조작부만 남긴다 — 바닥글 링크는 나가기 뒤의 화면에서 만난다.
  if (mode === "focus") return null;

  return (
    <footer className="mt-20 border-t border-ink-faint">
      <div className="mx-auto max-w-7xl px-4 py-8">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
          {/* 워드마크 — 본문 헤더와 같은 BrandMark + serif Inkbaduk */}
          <div className="flex flex-col gap-1.5">
            <Link
              href="/"
              className="flex items-center gap-2"
              aria-label="Inkbaduk"
            >
              <BrandMark size={20} />
              <span className="font-serif text-lg font-semibold tracking-tight text-ink">
                Inkbaduk
              </span>
            </Link>
            <p className="font-sans text-xs text-ink-mute">
              {t("footer.tagline")}
            </p>
          </div>

          {/* 정책·후원 링크 */}
          <nav
            aria-label={t("footer.navLabel")}
            className="flex flex-col gap-2 sm:items-end"
          >
            <ul className="flex flex-wrap gap-x-5 gap-y-1">
              {links.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="inline-block py-1 font-sans text-xs font-semibold tracking-label text-ink-mute transition-base hover:text-accent"
                  >
                    {t(link.key)}
                  </Link>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <button
                type="button"
                lang={otherLocale}
                onClick={() => switchLocale(otherLocale)}
                className="inline-flex items-center gap-1.5 py-1 font-sans text-xs text-ink-mute underline-offset-4 transition-base hover:text-accent hover:underline"
              >
                <Globe size={16} strokeWidth={1.5} aria-hidden />
                {t("footer.switchLanguage")}
              </button>
              <p className="font-mono text-[11px] tabular-nums text-ink-mute">
                © {year} Inkbaduk · 잉크바둑
              </p>
            </div>
          </nav>
        </div>
      </div>
    </footer>
  );
}
