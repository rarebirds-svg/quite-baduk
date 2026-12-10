"use client";
// 개인정보처리방침 개정 사전 공지 띠 — 시행일 전후 일정 기간만 상단에 보이고, 닫으면 이 브라우저에선 다시 뜨지 않는다.
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";
import Link from "@/components/LocaleLink";
import { useT } from "@/lib/i18n";
import { stripLocale } from "@/lib/i18n/paths";

export const POLICY_NOTICE_ID = "privacy-20261217";
// 공지 시작(게시일)부터 시행일 2주 뒤까지 노출.
export const POLICY_NOTICE_UNTIL = Date.parse("2026-12-31T15:00:00Z");
const STORAGE_KEY = `notice:${POLICY_NOTICE_ID}`;

export function shouldShowPolicyNotice(now: number, path: string, dismissed: boolean): boolean {
  if (dismissed || now >= POLICY_NOTICE_UNTIL) return false;
  const p = stripLocale(path);
  return !(p === "/admin" || p.startsWith("/admin/"));
}

export default function PolicyNotice() {
  const t = useT();
  const pathname = usePathname() ?? "/";
  const [show, setShow] = useState(false);

  useEffect(() => {
    let dismissed = false;
    try {
      dismissed = window.localStorage.getItem(STORAGE_KEY) === "1";
    } catch {
      dismissed = false;
    }
    setShow(shouldShowPolicyNotice(Date.now(), pathname, dismissed));
  }, [pathname]);

  if (!show) return null;

  const dismiss = () => {
    try {
      window.localStorage.setItem(STORAGE_KEY, "1");
    } catch {
      // 저장 못 해도 이번 화면에서는 닫는다
    }
    setShow(false);
  };

  return (
    <div role="region" aria-label={t("policyNotice.label")} className="border-b border-ink-faint bg-paper-deep">
      <div className="mx-auto flex max-w-7xl items-start gap-3 px-4 py-2">
        <p className="flex-1 font-sans text-xs text-ink">
          {t("policyNotice.body")}{" "}
          <Link href="/privacy" className="font-semibold underline underline-offset-4 transition-base hover:text-oxblood">
            {t("policyNotice.link")}
          </Link>
        </p>
        <button
          type="button"
          onClick={dismiss}
          aria-label={t("policyNotice.dismiss")}
          className="text-ink-mute transition-base hover:text-ink"
        >
          <X size={16} strokeWidth={1.5} aria-hidden />
        </button>
      </div>
    </div>
  );
}
