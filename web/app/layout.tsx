import type { Metadata, Viewport } from "next";
import "./globals.css";
import TopNav from "@/components/TopNav";
import Footer from "@/components/Footer";
import MobileTabBar from "@/components/nav/MobileTabBar";
import AuthGate from "@/components/AuthGate";
import OfflineBanner from "@/components/OfflineBanner";
import PolicyNotice from "@/components/PolicyNotice";
import { ThemeProviderClient } from "@/components/ThemeProviderClient";
import { fontVariables } from "@/lib/fonts";
import { Toaster } from "sonner";
import AppShellBridge from "@/components/AppShellBridge";
import SkipToMainLink from "@/components/SkipToMainLink";
import VisitBeacon from "@/components/VisitBeacon";
import { LocaleProvider, type Locale } from "@/lib/i18n";
import { alternatesFor, requestLocale, requestPath } from "@/lib/i18n/server";

// --paper light: rgb(248 249 246) = #F8F9F6  (from globals.css :root)
// --paper dark:  rgb(30 33 32)   = #1E2120   (from globals.css .dark)

// 검색엔진 소유 확인 토큰 — 운영자가 각 웹마스터 도구 발급값으로 교체.
// 빈 값이면 해당 verification 메타태그는 출력되지 않는다.
// Google: DNS TXT 방식이라 코드 불필요(빈 값 유지).
// Naver: searchadvisor.naver.com HTML 태그.
// Baidu: ziyuan.baidu.com HTML 태그 — 단 계정 생성에 중국 본토 휴대폰
//        번호가 필요해 사실상 보류 상태. 토큰을 얻으면 여기에 넣는다.
const GOOGLE_SITE_VERIFICATION = "";
const NAVER_SITE_VERIFICATION = "2d39122f22d380e4b46daa65a00d0c7b0f4ff786";
const BAIDU_SITE_VERIFICATION = "";

const OTHER_VERIFICATION: Record<string, string> = {};
if (NAVER_SITE_VERIFICATION)
  OTHER_VERIFICATION["naver-site-verification"] = NAVER_SITE_VERIFICATION;
if (BAIDU_SITE_VERIFICATION)
  OTHER_VERIFICATION["baidu-site-verification"] = BAIDU_SITE_VERIFICATION;

const META = {
  ko: {
    title: "Inkbaduk · 조용한 승부",
    description:
      "KataGo Human-SL 인공지능과 두는 한국식 바둑. 9급부터 9단까지, 19인의 기풍을 골라 대국하고 복기에서 승부처를 분석합니다.",
    ogDescription: "KataGo Human-SL과 두는 한국식 바둑 (9×9 · 13×13 · 19×19)",
    twitterDescription: "KataGo Human-SL과 두는 한국식 바둑",
    ogLocale: "ko_KR",
  },
  en: {
    title: "Inkbaduk · Play Go against a human-like AI",
    description:
      "Free online Go (Baduk) against KataGo's Human-SL AI. Pick any level from 9 kyu to 9 dan, play on 9×9, 13×13 or 19×19, and review the key moments after every game. No sign-up needed.",
    ogDescription: "Play Go against a human-like AI, from beginner to 9 dan (9×9 · 13×13 · 19×19)",
    twitterDescription: "Play Go against a human-like AI — free, no sign-up",
    ogLocale: "en_US",
  },
} as const;

export function generateMetadata(): Metadata {
  const locale = requestLocale();
  const m = META[locale];
  return {
    metadataBase: new URL("https://inkbaduk.com"),
    title: { default: m.title, template: "%s — Inkbaduk" },
    description: m.description,
    keywords:
      locale === "en"
        ? ["Go", "Baduk", "Weiqi", "play Go online", "Go AI", "KataGo", "Human-SL", "learn Go", "Go game review", "Inkbaduk"]
        : [
            "바둑",
            "온라인 바둑",
            "AI 바둑",
            "KataGo",
            "Human-SL",
            "바둑 복기",
            "바둑 AI 대국",
            "Inkbaduk",
            "잉크바둑",
            "baduk",
            "go game",
          ],
    applicationName: "Inkbaduk",
    // 하위 화면이 자체 alternates를 두지 않으면 현재 경로 기준 canonical·hreflang을 쓴다.
    alternates: alternatesFor(requestPath()),
    manifest: "/manifest.json",
    appleWebApp: {
      capable: true,
      statusBarStyle: "default",
      title: "Inkbaduk",
    },
    icons: {
      icon: [
        { url: "/favicon.ico", sizes: "any" },
        { url: "/icons/icon.svg", type: "image/svg+xml" },
        { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
        { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      ],
      apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
    },
    openGraph: {
      title: m.title,
      description: m.ogDescription,
      siteName: "Inkbaduk",
      url: locale === "en" ? "https://inkbaduk.com/en" : "https://inkbaduk.com",
      locale: m.ogLocale,
      alternateLocale: locale === "en" ? ["ko_KR"] : ["en_US"],
      images: [{ url: "/og-image.png", width: 1200, height: 630, alt: "Inkbaduk" }],
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title: m.title,
      description: m.twitterDescription,
      images: ["/og-image.png"],
    },
    verification: {
      ...(GOOGLE_SITE_VERIFICATION
        ? { google: GOOGLE_SITE_VERIFICATION }
        : {}),
      ...(Object.keys(OTHER_VERIFICATION).length
        ? { other: OTHER_VERIFICATION }
        : {}),
    },
    formatDetection: { telephone: false },
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F8F9F6" },
    { media: "(prefers-color-scheme: dark)", color: "#1E2120" },
  ],
};

// 검색 결과 리치 표시를 위한 구조화 데이터 (schema.org).
const jsonLd = (locale: Locale) => ({
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": "https://inkbaduk.com/#website",
      url: "https://inkbaduk.com",
      name: "Inkbaduk",
      alternateName: "잉크바둑",
      description:
        locale === "en"
          ? "Play Go (Baduk) against KataGo's human-like Human-SL AI, from beginner to 9 dan, and review every game."
          : "KataGo Human-SL 인공지능과 두는 한국식 바둑 — 9급부터 9단까지, 기풍 선택과 복기 승부처 분석.",
      inLanguage: ["ko-KR", "en"],
    },
    {
      "@type": "Organization",
      "@id": "https://inkbaduk.com/#org",
      name: "Inkbaduk",
      url: "https://inkbaduk.com",
      logo: "https://inkbaduk.com/icons/icon-512.png",
    },
  ],
});

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const locale = requestLocale();
  return (
    <html lang={locale} className={fontVariables} suppressHydrationWarning>
      <head>
        <link
          rel="stylesheet"
          crossOrigin="anonymous"
          href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd(locale)) }}
        />
      </head>
      <body className="bg-paper text-ink">
        <LocaleProvider locale={locale}>
        <ThemeProviderClient>
          <AppShellBridge />
          <VisitBeacon />
          <OfflineBanner />
          <AuthGate>
            <div className="flex min-h-dvh flex-col">
              <SkipToMainLink />
              <PolicyNotice />
              <TopNav />
              <main id="main-content" className="p-4 max-w-7xl mx-auto w-full flex-1">
                {children}
              </main>
              <Footer />
              <MobileTabBar />
            </div>
          </AuthGate>
          <Toaster position="top-center" richColors={false} closeButton />
        </ThemeProviderClient>
        </LocaleProvider>
      </body>
    </html>
  );
}
