"use client";
// 구글 계정 연동(옵트인) 카드 — 설정 화면용. 닉네임 세션은 그대로 두고,
// 전적·기보를 계정에 묶어 다른 기기·만료 뒤에도 이어 볼 수 있게 한다.
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Link2, Unlink } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { IS_APP_SHELL } from "@/lib/appShell";
import { useGoogleLinkEnabled } from "@/lib/hooks/useGoogleLink";
import { useAuthStore, type Session } from "@/store/authStore";
import { Button } from "@/components/ui/button";
import { useLocaleRouter } from "@/lib/hooks/useLocaleRouter";

export const GOOGLE_START = "/api/auth/google/start";

export default function AccountLink({ className = "" }: { className?: string }) {
  const t = useT();
  const router = useLocaleRouter();
  const params = useSearchParams();
  const session = useAuthStore((s) => s.session);
  const setSession = useAuthStore((s) => s.setSession);
  const enabled = useGoogleLinkEnabled(); // 앱 셸은 항상 false(OAuth 리다이렉트는 후속 과제)
  const [busy, setBusy] = useState(false);
  const [wallet, setWallet] = useState<AiChanceWallet | null>(null);

  // 구글에서 돌아온 결과(?linked=1 / ?link_error=)를 한 번 알리고 URL을 정리한다.
  useEffect(() => {
    const linked = params?.get("linked");
    const err = params?.get("link_error");
    if (!linked && !err) return;
    if (linked) {
      toast.success(t("settings.account.linked"));
      api<Session>("/api/session").then(setSession).catch(() => undefined);
    } else {
      toast.error(t(`settings.account.error_${err}`) === `settings.account.error_${err}`
        ? t("settings.account.error_generic")
        : t(`settings.account.error_${err}`));
    }
    router.replace("/settings");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const accountKey = session?.account?.email ?? (session?.account ? "linked" : "none");
  useEffect(() => {
    if (!session) return;
    api<AiChanceWallet>("/api/ai-chance").then(setWallet).catch(() => setWallet(null));
  }, [session, accountKey]);

  if (!enabled || IS_APP_SHELL) return null;
  const account = session?.account ?? null;

  const unlink = async () => {
    setBusy(true);
    try {
      await api("/api/auth/google/unlink", { method: "POST" });
      const me = await api<Session>("/api/session");
      setSession(me);
      toast.success(t("settings.account.unlinked"));
    } catch {
      toast.error(t("settings.account.error_generic"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`flex flex-col gap-2 border border-ink-faint px-4 py-3 ${className}`}>
      <span className="font-sans text-xs font-semibold tracking-label text-ink-mute">
        {t("settings.account.heading")}
      </span>
      {account ? (
        <>
          <p className="font-sans text-sm text-ink">
            {t("settings.account.linkedAs", { email: account.email ?? "Google" })}
          </p>
          <p className="font-sans text-xs text-ink-mute">{t("settings.account.linkedHint")}</p>
          {wallet && <ChanceWallet wallet={wallet} />}
          <Button variant="outline" size="sm" className="self-start" onClick={unlink} disabled={busy}>
            <Unlink size={16} strokeWidth={1.5} aria-hidden />
            {t("settings.account.unlink")}
          </Button>
        </>
      ) : (
        <>
          <p className="font-sans text-xs text-ink-mute">{t("settings.account.hint")}</p>
          <p className="font-sans text-xs text-ink-mute">{t("settings.account.chanceWelcome")}</p>
          <Button asChild size="sm" className="self-start">
            <a href={`${GOOGLE_START}?next=/settings`}>
              <Link2 size={16} strokeWidth={1.5} aria-hidden />
              {t("settings.account.linkGoogle")}
            </a>
          </Button>
        </>
      )}
    </div>
  );
}

interface AiChanceWallet {
  admin: boolean;
  linked: boolean;
  free_per_game: number;
  unlimited: boolean;
  pass_remaining: number;
  estimate_free_per_game: number;
  estimate_unlimited: boolean;
  estimate_pass_remaining: number;
}

function ChanceWallet({ wallet }: { wallet: AiChanceWallet }) {
  const t = useT();
  const balance = (unlimited: boolean, remaining: number) =>
    unlimited
      ? t("settings.account.chanceUnlimited")
      : remaining > 0
        ? t("settings.account.chanceRemaining", { n: remaining })
        : t("settings.account.chanceNone");
  return (
    <div className="flex flex-col gap-1 border-t border-ink-faint pt-2">
      <p className="flex items-baseline justify-between gap-3 font-sans text-sm text-ink">
        <span>{t("settings.account.chanceHeading")}</span>
        <span className="font-sans tabular-nums">
          {balance(wallet.unlimited, wallet.pass_remaining)}
        </span>
      </p>
      <p className="flex items-baseline justify-between gap-3 font-sans text-sm text-ink">
        <span>{t("settings.account.estimateHeading")}</span>
        <span className="font-sans tabular-nums">
          {balance(wallet.estimate_unlimited, wallet.estimate_pass_remaining)}
        </span>
      </p>
      <p className="font-sans text-xs text-ink-mute">
        {t("settings.account.chanceFree", {
          n: wallet.free_per_game,
          m: wallet.estimate_free_per_game,
        })}
      </p>
    </div>
  );
}
