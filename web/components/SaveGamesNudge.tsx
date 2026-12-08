"use client";
// 닉네임 세션 이용자에게 "대국을 계속 보관하려면 구글 계정을 연결하세요"를 권하는 카드.
// 대국 종료 직후와 전적 화면에서만 보이고, 이미 연동했거나 기능이 꺼진 서버에선 숨는다.
// 구글에서 돌아온 결과(?linked=1 / ?link_error=)도 여기서 알리고 주소를 정리한다.
import { useEffect } from "react";
import { Link2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { useGoogleLinkEnabled } from "@/lib/hooks/useGoogleLink";
import { useAuthStore, type Session } from "@/store/authStore";
import { Button } from "@/components/ui/button";
import { GOOGLE_START } from "@/components/AccountLink";

export default function SaveGamesNudge({
  variant = "afterGame",
  className = "",
}: {
  variant?: "afterGame" | "history";
  className?: string;
}) {
  const t = useT();
  const enabled = useGoogleLinkEnabled();
  const session = useAuthStore((s) => s.session);
  const setSession = useAuthStore((s) => s.setSession);

  useEffect(() => {
    const url = new URL(window.location.href);
    const linked = url.searchParams.get("linked");
    const err = url.searchParams.get("link_error");
    if (!linked && !err) return;
    if (linked) {
      toast.success(t("settings.account.linked"));
      api<Session>("/api/session").then(setSession).catch(() => undefined);
    } else {
      const key = `settings.account.error_${err}`;
      toast.error(t(key) === key ? t("settings.account.error_generic") : t(key));
    }
    url.searchParams.delete("linked");
    url.searchParams.delete("link_error");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!enabled || !session || session.account) return null;

  const next =
    typeof window === "undefined" ? "/history" : window.location.pathname + window.location.search;

  return (
    <div
      className={`flex flex-col gap-2 border border-ink-faint bg-paper-deep px-4 py-3 ${className}`}
      data-testid="save-games-nudge"
    >
      <p className="font-sans text-sm font-semibold text-ink">{t(`account.nudge.${variant}Title`)}</p>
      <p className="font-sans text-xs text-ink-mute">{t("account.nudge.body")}</p>
      <Button asChild size="sm" className="self-start">
        <a href={`${GOOGLE_START}?next=${encodeURIComponent(next)}`}>
          <Link2 size={16} strokeWidth={1.5} aria-hidden />
          {t("settings.account.linkGoogle")}
        </a>
      </Button>
    </div>
  );
}
