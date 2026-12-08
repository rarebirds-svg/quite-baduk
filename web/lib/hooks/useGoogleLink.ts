"use client";
// 구글 계정 연동이 켜진 서버인지(/api/auth/providers) 한 번만 묻고 결과를 공유한다.
// 앱 셸은 OAuth 리다이렉트를 아직 지원하지 않아 항상 꺼진 것으로 본다.
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { IS_APP_SHELL } from "@/lib/appShell";

let cached: Promise<boolean> | null = null;

function fetchEnabled(): Promise<boolean> {
  if (!cached) {
    cached = api<{ google: boolean }>("/api/auth/providers")
      .then((p) => Boolean(p.google))
      .catch(() => {
        cached = null; // 일시 오류면 다음 마운트에서 다시 묻는다
        return false;
      });
  }
  return cached;
}

export function useGoogleLinkEnabled(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    if (IS_APP_SHELL) return;
    let alive = true;
    fetchEnabled().then((v) => alive && setEnabled(v));
    return () => {
      alive = false;
    };
  }, []);
  return enabled;
}

/** 테스트 전용 — 모듈 캐시 초기화. */
export function resetGoogleLinkCache(): void {
  cached = null;
}
