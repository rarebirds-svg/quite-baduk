"use client";
// 관리자 프로 기보 관리 — 착수 직접 입력, 직접 기록한 SGF 업로드, 등록 목록·삭제 화면.
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { useAuthStore } from "@/store/authStore";
import { Hero } from "@/components/editorial/Hero";
import { Button } from "@/components/ui/button";
import { ProGameRecorder } from "@/components/admin/ProGameRecorder";
import { formatInt } from "@/components/admin/stats/StatsWidgets";

interface AdminProRow {
  id: number;
  collection: string;
  black_player: string;
  white_player: string;
  event: string | null;
  game_date: string | null;
  result: string | null;
  move_count: number;
  source_note: string | null;
}

interface UploadResult {
  inserted: number;
  skipped: number;
  failed: string[];
}

export default function AdminProGamesPage() {
  const t = useT();
  const router = useRouter();
  const { session } = useAuthStore();
  const [rows, setRows] = useState<AdminProRow[] | null>(null);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const d = await api<{ rows: AdminProRow[] }>("/api/admin/pro-games");
      setRows(d.rows);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403))
        router.replace("/");
    }
  }, [router]);

  useEffect(() => {
    if (!session) {
      router.replace("/");
      return;
    }
    load();
  }, [session, load, router]);

  const onUpload = async () => {
    const files = fileRef.current?.files;
    if (!files || files.length === 0) return;
    const form = new FormData();
    for (const f of Array.from(files)) form.append("files", f);
    setBusy(true);
    try {
      const res = await fetch("/api/admin/pro-games", {
        method: "POST",
        body: form,
        credentials: "include",
      });
      if (res.ok) {
        setResult((await res.json()) as UploadResult);
        if (fileRef.current) fileRef.current.value = "";
        await load();
      }
    } finally {
      setBusy(false);
    }
  };

  const onDelete = async (id: number) => {
    if (!window.confirm(t("adminPro.deleteConfirm"))) return;
    await api(`/api/admin/pro-games/${id}`, { method: "DELETE" });
    await load();
  };

  if (!session) return null;

  return (
    <div className="space-y-6">
      <Hero title={t("adminPro.heading")} subtitle="" />

      {/* 관리자 전용 화면이라 i18n 없이 한국어로 둔다(AGENTS.md 예외). 원칙의 근거는
          docs/ops/runbooks/pro-game-manual-entry.md. */}
      <section className="space-y-1 rounded-sm border border-ink-faint p-3 font-sans text-xs text-ink-mute">
        <p className="font-semibold text-ink">직접 기록 원칙</p>
        <p>· 공개 중계를 보며 착수만 직접 기록합니다. 아래 바둑판에서 바로 입력할 수 있습니다.</p>
        <p>· 다른 사이트의 SGF 파일이나 기보 DB를 내려받아 올리지 않습니다.</p>
        <p>· 대국이 끝난 뒤에 등록합니다. 진행 중인 대국을 실시간으로 옮기지 않습니다.</p>
        <p>· 해설·변화도는 넣지 않습니다. 파일에 들어 있어도 등록할 때 자동으로 지워집니다.</p>
        <p>
          · 대회명에 Samsung, LG, Chunlan, Ing, Nongshim, Lanke, Mlily, Bailing, Nanyang, Fujitsu, Toyota가
          들어가면 세계대회로 분류됩니다. 대국일부터 1년 동안은 &apos;최근 기보&apos; 탭에 보입니다.
        </p>
      </section>

      <ProGameRecorder onRegistered={load} />

      <p className="font-sans text-xs text-ink-mute">
        Sabaki 같은 편집기로 직접 기록해 둔 SGF 파일이 있으면 아래에서 올릴 수 있습니다. 필수 속성은
        PB·PW(기사명), EV(대회명), DT(YYYY-MM-DD), RE(결과)이고, DT가 없으면 거부됩니다.
      </p>
      <div className="flex flex-wrap items-center gap-3 rounded-sm border border-ink-faint p-3">
        <input
          ref={fileRef}
          type="file"
          accept=".sgf"
          multiple
          aria-label={t("adminPro.uploadLabel")}
          className="font-sans text-sm text-ink-mute"
        />
        <Button size="sm" onClick={onUpload} disabled={busy}>
          {t("adminPro.uploadButton")}
        </Button>
        {result && (
          <span className="font-mono text-xs text-ink-mute tabular-nums">
            {t("adminPro.uploadResult")
              .replace("{inserted}", formatInt(result.inserted))
              .replace("{skipped}", formatInt(result.skipped))
              .replace("{failed}", formatInt(result.failed.length))}
          </span>
        )}
      </div>

      {rows === null ? (
        <p className="text-sm text-ink-soft">…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-ink-mute">{t("adminPro.empty")}</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li
              key={r.id}
              className="flex items-baseline justify-between gap-3 border border-ink-faint p-3"
            >
              <span className="font-sans text-sm text-ink">
                {r.black_player} vs {r.white_player}
                <span className="text-ink-soft text-xs">
                  {" "}
                  · {r.collection}
                  {r.event ? ` · ${r.event}` : ""}
                  {r.game_date ? ` · ${r.game_date}` : ""}
                  {` · ${r.move_count}`}
                  {t("spectate.movesSuffix")}
                  {r.source_note === "manual:inkbaduk" ? " · 직접 기록" : ""}
                </span>
              </span>
              <button
                type="button"
                onClick={() => onDelete(r.id)}
                className="font-sans text-xs uppercase tracking-label text-accent hover:underline shrink-0"
              >
                {t("adminPro.delete")}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
