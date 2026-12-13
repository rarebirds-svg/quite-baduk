"use client";
import { useEffect, useState } from "react";
import { useT, useLocale, switchLocale, type Locale } from "@/lib/i18n";
import { useTheme } from "next-themes";
import { api } from "@/lib/api";
import { useAuthStore } from "@/store/authStore";
import { setSessionToken } from "@/lib/sessionToken";
import RankPicker, { RANKS, type Rank } from "@/components/RankPicker";
import BoardBgSwitcher from "@/components/BoardBgSwitcher";
import AnalysisDensityToggle from "@/components/AnalysisDensityToggle";
import MoveConfirmToggle from "@/components/MoveConfirmToggle";
import SoundToggle from "@/components/SoundToggle";
import PersonaCommentToggle from "@/components/PersonaCommentToggle";
import AccountLink from "@/components/AccountLink";
import { Suspense } from "react";
import { useLocaleRouter } from "@/lib/hooks/useLocaleRouter";
import { Button } from "@/components/ui/button";

const SELECT =
  "h-10 rounded-sm border border-ink-faint bg-paper px-3 font-sans text-sm text-ink transition-base focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30";
const LABEL = "font-sans text-sm font-medium text-ink";

export default function SettingsPage() {
  const t = useT();
  const [locale] = useLocale();
  const { theme, setTheme } = useTheme();
  const [rank, setRank] = useState<Rank>("5k");
  const router = useLocaleRouter();
  const setSession = useAuthStore((s) => s.setSession);

  useEffect(() => {
    // Older builds supported a wider kyu range (18k/15k/12k/10k) that no
    // longer validates server-side. Ignore anything not in the current list
    // so the backend doesn't reject the saved value with 422.
    const saved = localStorage.getItem("preferred_rank");
    const valid = (RANKS as readonly string[]).includes(saved ?? "")
      ? (saved as Rank)
      : "5k";
    if (saved !== valid) localStorage.setItem("preferred_rank", valid);
    setRank(valid);
  }, []);

  const endSession = async () => {
    try {
      await api("/api/session/end", { method: "POST" });
    } catch {}
    await setSessionToken(null);
    setSession(null);
    router.push("/");
  };

  return (
    <div className="mx-auto mt-6 max-w-md space-y-5">
      <h1 className="border-b border-ink-faint pb-4 font-sans text-2xl font-semibold text-ink">{t("settings.heading")}</h1>
      <label className="flex flex-col gap-1">
        <span className={LABEL}>{t("settings.preferredRank")}</span>
        <RankPicker value={rank} onChange={(r) => { setRank(r); localStorage.setItem("preferred_rank", r); }} />
      </label>
      <label className="flex flex-col gap-1">
        <span className={LABEL}>{t("settings.language")}</span>
        <select value={locale} onChange={(e) => switchLocale(e.target.value as Locale)} className={SELECT}>
          <option value="ko">{t("nav.langKo")}</option>
          <option value="en">{t("nav.langEn")}</option>
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className={LABEL}>{t("settings.theme")}</span>
        <select value={theme ?? "system"} onChange={(e) => setTheme(e.target.value)} className={SELECT}>
          <option value="light">{t("settings.themeLight")}</option>
          <option value="dark">{t("settings.themeDark")}</option>
          <option value="system">{t("settings.themeSystem")}</option>
        </select>
      </label>
      <BoardBgSwitcher />
      <div className="flex flex-col gap-1">
        <AnalysisDensityToggle />
        <span className="text-xs text-ink-mute">{t("settings.analysisViewHint")}</span>
      </div>
      <div className="flex flex-col gap-1">
        <MoveConfirmToggle />
        <span className="text-xs text-ink-mute">{t("settings.moveConfirmHint")}</span>
      </div>
      <SoundToggle />
      <div className="flex flex-col gap-1">
        <PersonaCommentToggle />
        <span className="text-xs text-ink-mute">{t("settings.personaCommentaryHint")}</span>
      </div>
      {/* useSearchParams를 쓰는 자식은 Suspense 경계가 필요하다(Next 14 정적 렌더). */}
      <Suspense fallback={null}>
        <AccountLink className="mt-2" />
      </Suspense>
      <div className="pt-6 border-t border-ink-faint">
        <Button variant="outline" onClick={endSession}>
          {t("session.endSession")}
        </Button>
      </div>
    </div>
  );
}
