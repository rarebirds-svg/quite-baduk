"use client";
// 어드민 회원 현황 — 구글 계정을 연동한 회원 목록과 요약 수치를 보여준다.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, authFailure, type AuthFailure } from "@/lib/api";
import { useT, useLocale } from "@/lib/i18n";
import { AdminAuthNotice } from "@/components/admin/AdminAuthNotice";
import { formatInt } from "@/components/admin/stats/StatsWidgets";
import { formatRank } from "@/components/RankPicker";
import { useAuthStore } from "@/store/authStore";
import { Hero } from "@/components/editorial/Hero";
import { RuleDivider } from "@/components/editorial/RuleDivider";
import { StatFigure } from "@/components/editorial/StatFigure";

interface AdminMemberRow {
  id: number;
  nickname: string | null;
  email: string | null;
  session_id: number | null;
  joined_at: string;
  last_seen_at: string;
  last_game_at: string | null;
  games: number;
  wins: number;
  losses: number;
  preferred_ai_rank: string | null;
  pass_unlimited: boolean;
  pass_remaining: number;
  pass_granted: number;
}

interface AdminMembers {
  summary: {
    total: number;
    new_recent: number;
    active_recent: number;
    with_games: number;
    passes_used: number;
    recent_days: number;
  };
  emails_masked: boolean;
  rows: AdminMemberRow[];
}

const COLUMNS: { label: string; right?: boolean }[] = [
  { label: "닉네임" },
  { label: "이메일" },
  { label: "연동일" },
  { label: "최근 접속" },
  { label: "최근 대국" },
  { label: "대국", right: true },
  { label: "승-패", right: true },
  { label: "최근 급수" },
  { label: "AI 찬스 잔여", right: true },
];

function fmtTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("ko-KR", {
    year: "2-digit", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  });
}

function passLabel(m: AdminMemberRow): string {
  if (m.pass_unlimited) return "무제한";
  if (m.pass_granted === 0) return "—";
  return `${formatInt(m.pass_remaining)} / ${formatInt(m.pass_granted)}`;
}

export default function AdminMembersPage() {
  const t = useT();
  const [locale] = useLocale();
  const router = useRouter();
  const { session } = useAuthStore();
  const [data, setData] = useState<AdminMembers | null>(null);
  const [authError, setAuthError] = useState<AuthFailure | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!session) { router.replace("/"); return; }
    let cancelled = false;
    api<AdminMembers>("/api/admin/members")
      .then((r) => { if (!cancelled) setData(r); })
      .catch((e) => {
        if (cancelled) return;
        const failure = authFailure(e);
        if (failure) setAuthError(failure);
        else setFailed(true);
      });
    return () => { cancelled = true; };
  }, [session, router]);

  if (!session) return null;
  if (authError) {
    return (
      <div className="mx-auto max-w-xl py-20">
        <AdminAuthNotice kind={authError} />
      </div>
    );
  }

  const s = data?.summary;
  const days = s?.recent_days ?? 7;

  return (
    <div className="mx-auto max-w-6xl py-8 px-4">
      <Link href="/admin" className="font-sans text-xs text-ink-mute hover:underline">
        {t("admin.backToConsole")}
      </Link>
      <Hero title="구글 연동 회원" subtitle="구글 계정을 연동한 회원의 현황입니다." />

      <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-5">
        <StatFigure value={s ? formatInt(s.total) : "—"} label="전체 회원" />
        <StatFigure value={s ? formatInt(s.new_recent) : "—"} label={`최근 ${days}일 신규`} />
        <StatFigure value={s ? formatInt(s.active_recent) : "—"} label={`최근 ${days}일 접속`} />
        <StatFigure value={s ? formatInt(s.with_games) : "—"} label="대국한 회원" />
        <StatFigure value={s ? formatInt(s.passes_used) : "—"} label="AI 찬스 사용권 사용" />
      </div>

      <RuleDivider weight="faint" className="my-6" />

      {data?.emails_masked && (
        <p className="mb-3 font-sans text-sm text-ink-mute">
          이메일 일부와 구글 정보로 만들어진 닉네임을 가렸습니다. 전체 내용은 어드민 이메일로 등록된 구글 계정을 연동하면 보입니다.
        </p>
      )}

      {failed ? (
        <p className="font-sans text-sm text-danger">
          회원 현황을 불러오지 못했습니다. 새로고침해 주세요.
        </p>
      ) : (
        <div className="overflow-x-auto border border-ink-faint">
          <table className="w-full whitespace-nowrap font-mono text-sm">
            <thead>
              <tr className="border-b border-ink-faint bg-paper-deep text-ink-mute">
                {COLUMNS.map((c) => (
                  <th
                    key={c.label}
                    className={`p-2 font-sans text-xs font-semibold tracking-label ${c.right ? "text-right" : "text-left"}`}
                  >
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {!data ? (
                <tr><td colSpan={COLUMNS.length} className="p-4 text-center text-ink-soft">…</td></tr>
              ) : data.rows.length === 0 ? (
                <tr>
                  <td colSpan={COLUMNS.length} className="p-4 text-center font-sans text-ink-soft">
                    아직 구글 계정을 연동한 회원이 없습니다.
                  </td>
                </tr>
              ) : (
                data.rows.map((m) => (
                  <tr key={m.id} className="border-b border-ink-faint/40">
                    <td className="p-2 font-sans text-ink">
                      {m.session_id ? (
                        <Link href={`/admin/sessions/${m.session_id}`} className="text-accent hover:underline">
                          {m.nickname ?? "(가림)"}
                        </Link>
                      ) : (
                        m.nickname ?? "—"
                      )}
                    </td>
                    <td className="p-2 text-ink">{m.email ?? "—"}</td>
                    <td className="p-2 tabular-nums text-ink-mute">{fmtTime(m.joined_at)}</td>
                    <td className="p-2 tabular-nums text-ink-mute">{fmtTime(m.last_seen_at)}</td>
                    <td className="p-2 tabular-nums text-ink-mute">{fmtTime(m.last_game_at)}</td>
                    <td className="p-2 text-right tabular-nums">{formatInt(m.games)}</td>
                    <td className="p-2 text-right tabular-nums">{`${formatInt(m.wins)}-${formatInt(m.losses)}`}</td>
                    <td className="p-2 font-sans text-ink-mute">
                      {m.preferred_ai_rank ? formatRank(m.preferred_ai_rank, locale) : "—"}
                    </td>
                    <td className="p-2 text-right tabular-nums">{passLabel(m)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
