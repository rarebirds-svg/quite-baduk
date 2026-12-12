"use client";
// 관전자 목록 — 진행 중 대국 관전 화면에서 하트비트를 보내고 지금 보는 사람을 보여준다.
import { useEffect, useRef, useState } from "react";
import { Eye } from "lucide-react";
import { api, API_BASE, authHeaders } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { CountryFlag } from "@/components/CountryFlag";

export interface SpectatorsPayload {
  total: number;
  guests: number;
  viewers: { nickname: string; country: string | null; is_you: boolean }[];
  heartbeat_sec: number;
}

const VIEWER_ID_KEY = "inkbaduk.viewerId";

/** 탭 단위 임의 관전자 ID — 세션 없는 손님을 서버가 서로 구분하는 데만 쓴다. */
function viewerId(): string {
  const make = () =>
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  try {
    const saved = window.sessionStorage.getItem(VIEWER_ID_KEY);
    if (saved) return saved;
    const id = make();
    window.sessionStorage.setItem(VIEWER_ID_KEY, id);
    return id;
  } catch {
    return make();
  }
}

/** 진행 중 대국에서만 호출 — 하트비트로 자신을 등록하고 목록을 받는다. */
export function useSpectators(gameId: number, live: boolean): SpectatorsPayload | null {
  const [data, setData] = useState<SpectatorsPayload | null>(null);
  const vid = useRef<string | null>(null);

  useEffect(() => {
    if (!live) {
      setData(null);
      return;
    }
    if (!vid.current) vid.current = viewerId();
    const body = JSON.stringify({ viewer_id: vid.current });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const ping = async () => {
      let next = 10;
      try {
        const res = await api<SpectatorsPayload>(`/api/spectate/${gameId}/presence`, {
          method: "POST",
          body,
        });
        if (stopped) return;
        setData(res);
        next = res.heartbeat_sec || next;
      } catch {
        // 일시 오류 — 다음 주기에 다시 시도. 목록은 마지막 값 유지.
      }
      if (!stopped) timer = setTimeout(ping, next * 1000);
    };
    ping();

    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      // 떠날 때 즉시 목록에서 빠지도록 — 실패해도 서버 TTL이 정리한다.
      try {
        fetch(`${API_BASE}/api/spectate/${gameId}/presence/leave`, {
          method: "POST",
          credentials: "include",
          keepalive: true,
          headers: { "Content-Type": "application/json", ...authHeaders() },
          body,
        }).catch(() => {});
      } catch {
        // fetch 미지원 환경 — 무시.
      }
    };
  }, [gameId, live]);

  return data;
}

/** 관전자 수와 닉네임 목록. 닉네임 없는 관전자는 "손님 N명"으로 묶는다. */
export function SpectatorList({ data }: { data: SpectatorsPayload | null }) {
  const t = useT();
  if (!data || data.total === 0) return null;
  const hidden = data.total - data.guests - data.viewers.length;
  return (
    <section
      aria-label={t("spectate.spectators.label")}
      className="border-t border-ink-faint/30 pt-3 font-sans text-xs text-ink-mute"
    >
      <h2 className="flex items-center gap-1.5 font-semibold uppercase tracking-label text-ink">
        <Eye size={16} strokeWidth={1.5} aria-hidden />
        {t("spectate.spectators.count", { n: data.total })}
      </h2>
      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
        {data.viewers.map((v, i) => (
          <li key={`${v.nickname}-${i}`} className="inline-flex items-baseline gap-1 text-ink">
            <CountryFlag code={v.country} />
            <span>{v.nickname}</span>
            {v.is_you && <span className="text-ink-faint">{t("spectate.spectators.you")}</span>}
          </li>
        ))}
        {hidden > 0 && (
          <li className="text-ink-faint">{t("spectate.spectators.more", { n: hidden })}</li>
        )}
        {data.guests > 0 && (
          <li className="text-ink-faint">{t("spectate.spectators.guests", { n: data.guests })}</li>
        )}
      </ul>
    </section>
  );
}
