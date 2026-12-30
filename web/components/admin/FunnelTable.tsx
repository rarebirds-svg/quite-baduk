"use client";
// 어드민 입문 퍼널 표 — 방문 → 세션 시작 → 첫 착수 → 완주 → 재방문. 관리자 전용이라 한국어 고정.
import { formatInt } from "@/components/admin/stats/StatsWidgets";

export interface FunnelRow {
  key: string;
  visitors: number;
  sessions: number;
  first_move: number;
  finished: number;
  returned: number;
}

export interface FunnelOverview {
  window_days: number;
  overall: FunnelRow;
  by_locale: FunnelRow[];
  by_country: FunnelRow[];
}

const STAGES: { key: keyof Omit<FunnelRow, "key">; label: string; hint: string }[] = [
  { key: "visitors", label: "방문", hint: "공개 페이지 방문자(일별 익명 해시 합)" },
  { key: "sessions", label: "세션 시작", hint: "닉네임·구글로 시작한 세션" },
  { key: "first_move", label: "첫 착수", hint: "한 수 이상 둔 대국이 있는 세션" },
  { key: "finished", label: "완주", hint: "계가 또는 기권으로 끝낸 대국이 있는 세션" },
  { key: "returned", label: "재방문", hint: "시작한 날 이후 다른 날 다시 활동한 세션" },
];

const LOCALE_LABEL: Record<string, string> = {
  ko: "한국어",
  en: "영어",
  other: "기타 언어",
  unknown: "미상",
};

function pct(n: number, d: number): string {
  if (!d) return "–";
  return `${Math.round((n / d) * 100)}%`;
}

function Overall({ row }: { row: FunnelRow }) {
  return (
    <ol className="grid grid-cols-5 gap-2">
      {STAGES.map((s, i) => {
        const prev = i === 0 ? null : row[STAGES[i - 1].key];
        return (
          <li key={s.key} className="border border-ink-faint p-3" title={s.hint}>
            <div className="font-mono text-[11px] uppercase tracking-label text-ink-soft">{s.label}</div>
            <div className="font-mono text-2xl tabular-nums text-ink">{formatInt(row[s.key])}</div>
            <div className="font-mono text-xs tabular-nums text-ink-mute">
              {prev === null ? " " : `직전 대비 ${pct(row[s.key], prev)}`}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function Breakdown({ title, rows, labelOf }: { title: string; rows: FunnelRow[]; labelOf: (k: string) => string }) {
  if (rows.length === 0) return null;
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full font-sans text-sm text-ink">
        <caption className="mb-1 text-left font-mono text-xs text-ink-soft">{title}</caption>
        <thead>
          <tr className="border-b border-ink-faint text-left font-mono text-[11px] uppercase tracking-label text-ink-soft">
            <th className="py-1 pr-2 font-normal">구분</th>
            {STAGES.map((s) => (
              <th key={s.key} className="py-1 pr-2 text-right font-normal">{s.label}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-ink-faint">
          {rows.map((r) => (
            <tr key={r.key}>
              <td className="py-1.5 pr-2">{labelOf(r.key)}</td>
              {STAGES.map((s, i) => (
                <td key={s.key} className="py-1.5 pr-2 text-right font-mono tabular-nums">
                  {formatInt(r[s.key])}
                  {i >= 2 && (
                    <span className="ml-1 text-xs text-ink-soft">{pct(r[s.key], r.sessions)}</span>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function FunnelTable({ data }: { data: FunnelOverview }) {
  return (
    <section className="mb-8">
      <h2 className="mb-2 border-b border-ink-faint pb-1 font-mono text-xs uppercase tracking-label text-ink-soft">
        입문 퍼널 (최근 {data.window_days}일)
      </h2>
      <Overall row={data.overall} />
      <p className="mt-2 font-sans text-xs text-ink-soft">
        방문은 페이지 기준이라 세션 시작과 1:1로 이어지지 않습니다. 첫 착수·완주·재방문의 %는 세션 시작 대비입니다.
      </p>
      <Breakdown title="언어별 (방문은 /en 경로 여부, 세션은 시작 화면 언어)" rows={data.by_locale} labelOf={(k) => LOCALE_LABEL[k] ?? k} />
      <Breakdown title="국가별 (세션 많은 순 상위 10)" rows={data.by_country} labelOf={(k) => (k === "??" ? "미상" : k)} />
    </section>
  );
}
