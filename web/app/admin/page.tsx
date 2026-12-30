"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, ApiError, authFailure, type AuthFailure } from "@/lib/api";
import { useT, useLocale } from "@/lib/i18n";
import { AdminAuthNotice } from "@/components/admin/AdminAuthNotice";
import { formatInt } from "@/components/admin/stats/StatsWidgets";
import { formatRank } from "@/components/RankPicker";
import { CountryFlag } from "@/components/CountryFlag";
import { useAuthStore } from "@/store/authStore";
import { Hero } from "@/components/editorial/Hero";
import { RuleDivider } from "@/components/editorial/RuleDivider";
import { StatFigure } from "@/components/editorial/StatFigure";
import ReviewPlayer from "@/components/ReviewPlayer";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface AdminSessionRow {
  id: number;
  nickname: string;
  country: string | null;
  created_at: string;
  last_seen_at: string;
  game_count: number;
  active_game_count: number;
  is_connected_ws: boolean;
}

interface AdminGameRow {
  id: number;
  session_id: number | null;
  nickname: string | null;
  status: string;
  result: string | null;
  winner: string | null;
  board_size: number;
  handicap: number;
  ai_rank: string;
  ai_style: string;
  ai_player: string | null;
  user_rank: string | null;
  user_country: string | null;
  move_count: number;
  undo_count: number;
  hint_count: number;
  is_live_ws: boolean;
  started_at: string;
  finished_at: string | null;
}

interface AdminSummary {
  total_games: number;
  active_games: number;
  finished_games: number;
  resigned_games: number;
  ai_resigned_games: number;
  decisive_games: number;
  user_wins: number;
  user_win_rate: number;
  total_moves: number;
  total_undos: number;
  total_hints: number;
  avg_moves_per_game: number;
  live_sessions: number;
  live_ws_games: number;
}

interface AdminEngineHealth {
  mode: "mock" | "real";
  is_alive: boolean;
  bin_path: string | null;
  model_path: string | null;
  model_name: string | null;
  human_model_path: string | null;
  human_model_name: string | null;
  config_path: string | null;
  backend_started_at: string;
}

const REFRESH_SEC = 5;
const GAME_FILTERS = ["all", "active", "finished", "resigned"] as const;
type GameFilter = (typeof GAME_FILTERS)[number];

function fmtTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  } catch {
    return iso;
  }
}

function fmtDate(iso: string): string {
  try {
    const d = new Date(iso);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  } catch {
    return "";
  }
}

function duration(startIso: string, endIso: string): string {
  try {
    const ms = new Date(endIso).getTime() - new Date(startIso).getTime();
    const s = Math.round(ms / 1000);
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m ${s % 60}s`;
    const h = Math.floor(m / 60);
    return `${h}h ${m % 60}m`;
  } catch {
    return "";
  }
}

export default function AdminPage() {
  const t = useT();
  const [locale] = useLocale();
  const router = useRouter();
  const { session, setIsAdmin } = useAuthStore();
  const [sessions, setSessions] = useState<AdminSessionRow[] | null>(null);
  const [games, setGames] = useState<AdminGameRow[] | null>(null);
  const [gamesTotal, setGamesTotal] = useState(0);
  const [summary, setSummary] = useState<AdminSummary | null>(null);
  const [engine, setEngine] = useState<AdminEngineHealth | null>(null);
  const [filter, setFilter] = useState<GameFilter>("all");
  const [nicknameSearch, setNicknameSearch] = useState("");
  const [nicknameDebounced, setNicknameDebounced] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [gamesPage, setGamesPage] = useState(0);
  const GAMES_PAGE_SIZE = 10;
  const [authError, setAuthError] = useState<AuthFailure | null>(null);
  const [reviewGameId, setReviewGameId] = useState<number | null>(null);
  const [disconnectingId, setDisconnectingId] = useState<number | null>(null);

  const disconnectSession = async (s: AdminSessionRow) => {
    const confirmMsg = t("admin.confirmDisconnect").replace("{nickname}", s.nickname);
    if (!window.confirm(confirmMsg)) return;
    setDisconnectingId(s.id);
    try {
      await api(`/api/admin/sessions/${s.id}`, { method: "DELETE" });
      setSessions((prev) => (prev ? prev.filter((row) => row.id !== s.id) : prev));
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "error";
      window.alert(t("admin.disconnectFailed").replace("{code}", code));
    } finally {
      setDisconnectingId(null);
    }
  };

  useEffect(() => {
    if (!session) {
      router.replace("/");
      return;
    }
    let cancelled = false;
    let stopped = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    const poll = async () => {
      if (stopped) return;
      try {
        const params = new URLSearchParams();
        if (filter !== "all") params.set("status_", filter);
        if (nicknameDebounced) params.set("nickname", nicknameDebounced);
        if (fromDate) params.set("from_date", fromDate);
        if (toDate) params.set("to_date", toDate);
        params.set("limit", String(GAMES_PAGE_SIZE));
        params.set("offset", String(gamesPage * GAMES_PAGE_SIZE));
        const [s, gPage, sum, eng] = await Promise.all([
          api<AdminSessionRow[]>("/api/admin/sessions"),
          api<{ rows: AdminGameRow[]; total: number; offset: number; limit: number }>(
            `/api/admin/games?${params.toString()}`,
          ),
          api<AdminSummary>("/api/admin/summary"),
          api<AdminEngineHealth>("/api/admin/engine"),
        ]);
        if (cancelled) return;
        setSessions(s);
        setGames(gPage.rows);
        setGamesTotal(gPage.total);
        setSummary(sum);
        setEngine(eng);
        setIsAdmin(true);
        setAuthError(null);
      } catch (e) {
        if (cancelled) return;
        const failure = authFailure(e);
        if (failure) {
          // Auth won't recover on its own — stop the loop instead of hammering
          // the API with requests that can only ever 401/403.
          setAuthError(failure);
          setIsAdmin(false);
          stopped = true;
          if (timer) clearInterval(timer);
        }
      }
    };
    poll();
    timer = setInterval(poll, REFRESH_SEC * 1000);
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, filter, gamesPage, nicknameDebounced, fromDate, toDate]);

  // Debounce nickname search so we don't refetch on every keystroke.
  useEffect(() => {
    const id = setTimeout(() => setNicknameDebounced(nicknameSearch.trim()), 350);
    return () => clearTimeout(id);
  }, [nicknameSearch]);

  // Reset to page 0 when any filter changes so we don't land on an
  // empty page (e.g. were on page 4 of "all", switched to "resigned"
  // which only has 12 rows total).
  useEffect(() => {
    setGamesPage(0);
  }, [filter, nicknameDebounced, fromDate, toDate]);

  const liveCount = useMemo(() => sessions?.filter((s) => s.is_connected_ws).length ?? 0, [sessions]);
  const activeGameCount = useMemo(() => games?.filter((g) => g.status === "active").length ?? 0, [games]);

  if (!session) return null;
  if (authError) {
    return (
      <div className="mx-auto max-w-xl py-20">
        <AdminAuthNotice kind={authError} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl py-8 px-4">
      <Hero title={t("admin.heading")} subtitle={t("admin.subtitle")} />
      <div className="mt-2 flex flex-wrap items-center gap-3 font-mono text-xs text-ink-mute">
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-moss" aria-hidden />
          {formatInt(liveCount)} {t("admin.liveBadge")}
        </span>
        <span className="text-ink-soft">·</span>
        <span>{t("admin.refreshed").replace("{sec}", String(REFRESH_SEC))}</span>
        {engine && (
          <>
            <span className="text-ink-soft">·</span>
            <span>
              <Link href="#engine" className="hover:underline">
                <span className={"inline-block w-2 h-2 rounded-full align-middle mr-1 " + (engine.is_alive ? "bg-moss" : "bg-ink-faint")} aria-hidden />
                {t("admin.engineLabel")}
              </Link>
            </span>
          </>
        )}
      </div>

      <RuleDivider weight="strong" className="my-6" />

      <section>
        <h2 className="font-serif text-xl mb-3">{t("admin.sectionSummary")}</h2>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <StatFigure
            value={summary ? formatInt(summary.total_games) : "—"}
            label={t("admin.statTotalGames")}
          />
          <StatFigure
            value={summary ? formatInt(summary.active_games) : "—"}
            label={t("admin.statActive")}
          />
          <StatFigure
            value={summary ? formatInt(summary.finished_games) : "—"}
            label={t("admin.statFinished")}
          />
          <StatFigure
            value={summary ? formatInt(summary.resigned_games) : "—"}
            label={t("admin.statResigned")}
          />
        </div>
        <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <StatFigure
            value={
              summary && summary.decisive_games > 0
                ? `${Math.round(summary.user_win_rate * 100)}%`
                : "—"
            }
            label={t("admin.statUserWinRate")}
          />
          <StatFigure
            value={summary ? formatInt(summary.ai_resigned_games) : "—"}
            label={t("admin.statAiResigned")}
          />
          <StatFigure
            value={
              summary
                ? formatInt(Math.round(summary.avg_moves_per_game))
                : "—"
            }
            label={t("admin.statAvgMoves")}
          />
          <StatFigure
            value={summary ? formatInt(summary.total_moves) : "—"}
            label={t("admin.statTotalMoves")}
          />
        </div>
      </section>

      <RuleDivider weight="faint" className="my-6" />

      <section id="engine">
        <h2 className="font-serif text-xl mb-3">{t("admin.sectionEngine")}</h2>
        {engine ? (
          <div className="border border-ink-faint p-4 grid grid-cols-1 sm:grid-cols-2 gap-y-2 gap-x-4 font-mono text-xs">
            <div>
              <span className="text-ink-mute">KataGo · </span>
              <span className={engine.is_alive ? "text-moss" : "text-ink-mute"}>
                {engine.is_alive ? "ALIVE" : engine.mode === "mock" ? "MOCK" : "IDLE"}
              </span>
              <span className="text-ink-soft"> · {engine.mode}</span>
            </div>
            <div className="text-ink-mute">
              {t("admin.engineUptime")}: {fmtTime(engine.backend_started_at)}
            </div>
            <div className="text-ink truncate" title={engine.model_path ?? ""}>
              <span className="text-ink-mute">model · </span>
              {engine.model_name ?? "—"}
            </div>
            <div className="text-ink truncate" title={engine.human_model_path ?? ""}>
              <span className="text-ink-mute">human-SL · </span>
              {engine.human_model_name ?? "—"}
            </div>
          </div>
        ) : (
          <p className="text-sm text-ink-soft">…</p>
        )}
      </section>

      <RuleDivider weight="strong" className="my-6" />

      <section>
        <h2 className="font-serif text-xl mb-3">{t("admin.sectionSessions")}</h2>
        <div className="overflow-x-auto border border-ink-faint">
          <table className="w-full font-mono text-sm">
            <thead>
              <tr className="border-b border-ink-faint bg-paper-deep text-ink-mute">
                <th className="text-left p-2 font-sans text-xs font-semibold uppercase tracking-label">{t("admin.colLive")}</th>
                <th className="text-left p-2 font-sans text-xs font-semibold uppercase tracking-label">{t("admin.colNickname")}</th>
                <th className="text-left p-2 font-sans text-xs font-semibold uppercase tracking-label">{t("admin.colCreated")}</th>
                <th className="text-left p-2 font-sans text-xs font-semibold uppercase tracking-label">{t("admin.colLastSeen")}</th>
                <th className="text-right p-2 font-sans text-xs font-semibold uppercase tracking-label">{t("admin.colActive")}</th>
                <th className="text-right p-2 font-sans text-xs font-semibold uppercase tracking-label">{t("admin.colGames")}</th>
                <th className="text-right p-2 font-sans text-xs font-semibold uppercase tracking-label">{t("admin.colAction")}</th>
              </tr>
            </thead>
            <tbody>
              {sessions === null ? (
                <tr><td colSpan={7} className="p-4 text-center text-ink-soft">…</td></tr>
              ) : sessions.length === 0 ? (
                <tr><td colSpan={7} className="p-4 text-center text-ink-soft">{t("admin.empty")}</td></tr>
              ) : (
                sessions.map((s) => (
                  <tr key={s.id} className="border-b border-ink-faint/40">
                    <td className="p-2">
                      {s.is_connected_ws ? (
                        <span className="inline-flex items-center gap-1 text-moss">
                          <span className="w-2 h-2 rounded-full bg-moss" aria-hidden />
                          {t("admin.liveBadge")}
                        </span>
                      ) : (
                        <span className="text-ink-soft">—</span>
                      )}
                    </td>
                    <td className="p-2 font-sans text-ink">
                      <Link href={`/admin/sessions/${s.id}`} className="hover:underline text-accent inline-flex items-baseline gap-1.5">
                        <CountryFlag code={s.country} />
                        {s.nickname}
                      </Link>
                    </td>
                    <td className="p-2 tabular-nums text-ink-mute">
                      <div>{fmtDate(s.created_at)}</div>
                      <div className="text-ink-soft">{fmtTime(s.created_at)}</div>
                    </td>
                    <td className="p-2 tabular-nums text-ink-mute">
                      <div>{fmtDate(s.last_seen_at)}</div>
                      <div className="text-ink-soft">{fmtTime(s.last_seen_at)}</div>
                    </td>
                    <td className="p-2 text-right tabular-nums">{formatInt(s.active_game_count)}</td>
                    <td className="p-2 text-right tabular-nums">{formatInt(s.game_count)}</td>
                    <td className="p-2 text-right">
                      <button
                        type="button"
                        onClick={() => disconnectSession(s)}
                        disabled={disconnectingId === s.id}
                        className="font-sans text-xs font-semibold uppercase tracking-label text-accent hover:underline disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {disconnectingId === s.id ? "…" : t("admin.disconnect")}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex gap-4">
          <Link href="/admin/login-history" className="font-sans text-xs font-semibold uppercase tracking-label text-accent hover:underline">
            {t("admin.viewLoginHistory")}
          </Link>
          <Link href="/admin/members" className="font-sans text-xs font-semibold uppercase tracking-label text-accent hover:underline">
            구글 연동 회원
          </Link>
          <Link href="/admin/stats" className="font-sans text-xs font-semibold uppercase tracking-label text-accent hover:underline">
            {t("admin.viewStats")}
          </Link>
          <Link href="/admin/analytics" className="font-sans text-xs font-semibold uppercase tracking-label text-accent hover:underline">
            방문 통계
          </Link>
          <Link href="/admin/pro-games" className="font-sans text-xs font-semibold uppercase tracking-label text-accent hover:underline">
            {t("adminPro.heading")}
          </Link>
        </div>
      </section>

      <RuleDivider weight="faint" className="my-8" />

      <section>
        <div className="flex items-baseline justify-between mb-3 gap-3 flex-wrap">
          <h2 className="font-serif text-xl">{t("admin.sectionGames")}</h2>
          <div className="flex gap-1 text-xs font-sans">
            {GAME_FILTERS.map((f) => {
              const count =
                !summary ? null
                : f === "all" ? summary.total_games
                : f === "active" ? summary.active_games
                : f === "finished" ? summary.finished_games
                : summary.resigned_games;
              return (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  className={
                    "border px-2 py-1 transition-base inline-flex items-center gap-1.5 " +
                    (filter === f
                      ? "border-ink bg-ink text-paper"
                      : "border-ink-faint text-ink-mute hover:bg-paper-deep")
                  }
                >
                  <span>{t(`admin.filter${f.charAt(0).toUpperCase() + f.slice(1)}`)}</span>
                  {count !== null && (
                    <span className={filter === f ? "font-mono tabular-nums opacity-70" : "font-mono tabular-nums text-ink-soft"}>
                      {formatInt(count)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        <div className="mb-3 flex gap-2 flex-wrap items-end font-sans text-xs">
          <label className="flex flex-col gap-1">
            <span className="text-ink-mute uppercase tracking-label">
              {t("admin.filterNickname")}
            </span>
            <input
              type="text"
              value={nicknameSearch}
              onChange={(e) => setNicknameSearch(e.target.value)}
              placeholder={t("admin.filterNicknamePh")}
              className="border border-ink-faint bg-paper px-2 py-1 font-mono text-sm w-44 focus:outline-none focus:border-ink"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-ink-mute uppercase tracking-label">
              {t("admin.filterFrom")}
            </span>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="border border-ink-faint bg-paper px-2 py-1 font-mono text-sm focus:outline-none focus:border-ink"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-ink-mute uppercase tracking-label">
              {t("admin.filterTo")}
            </span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="border border-ink-faint bg-paper px-2 py-1 font-mono text-sm focus:outline-none focus:border-ink"
            />
          </label>
          {(nicknameSearch || fromDate || toDate) && (
            <button
              type="button"
              onClick={() => {
                setNicknameSearch("");
                setFromDate("");
                setToDate("");
              }}
              className="border border-ink-faint px-2 py-1 text-ink-mute hover:bg-paper-deep transition-base self-end h-[30px]"
            >
              {t("admin.filterClear")}
            </button>
          )}
        </div>
        <div className="overflow-x-auto border border-ink-faint">
          <table className="w-full font-mono text-sm">
            <thead>
              <tr className="border-b border-ink-faint bg-paper-deep text-ink-mute">
                <th className="text-left p-2 font-sans text-xs font-semibold uppercase tracking-label">{t("admin.colGameId")}</th>
                <th className="text-left p-2 font-sans text-xs font-semibold uppercase tracking-label">{t("admin.colLive")}</th>
                <th className="text-left p-2 font-sans text-xs font-semibold uppercase tracking-label">{t("admin.colNickname")}</th>
                <th className="text-left p-2 font-sans text-xs font-semibold uppercase tracking-label">{t("admin.colStatus")}</th>
                <th className="text-left p-2 font-sans text-xs font-semibold uppercase tracking-label">{t("admin.colResult")}</th>
                <th className="text-right p-2 font-sans text-xs font-semibold uppercase tracking-label">{t("admin.colBoard")}</th>
                <th className="text-right p-2 font-sans text-xs font-semibold uppercase tracking-label">{t("admin.colHandicap")}</th>
                <th className="text-left p-2 font-sans text-xs font-semibold uppercase tracking-label">{t("admin.colUserRank")}</th>
                <th className="text-left p-2 font-sans text-xs font-semibold uppercase tracking-label">{t("admin.colAi")}</th>
                <th className="text-right p-2 font-sans text-xs font-semibold uppercase tracking-label">{t("admin.colMoves")}</th>
                <th className="text-right p-2 font-sans text-xs font-semibold uppercase tracking-label">{t("admin.colUndos")}</th>
                <th className="text-right p-2 font-sans text-xs font-semibold uppercase tracking-label">{t("admin.colHints")}</th>
                <th className="text-left p-2 font-sans text-xs font-semibold uppercase tracking-label">{t("admin.colStarted")}</th>
                <th className="text-left p-2 font-sans text-xs font-semibold uppercase tracking-label">{t("admin.colDuration")}</th>
                <th className="text-left p-2 font-sans text-xs font-semibold uppercase tracking-label" />
              </tr>
            </thead>
            <tbody>
              {games === null ? (
                <tr><td colSpan={15} className="p-4 text-center text-ink-soft">…</td></tr>
              ) : games.length === 0 ? (
                <tr><td colSpan={15} className="p-4 text-center text-ink-soft">{t("admin.empty")}</td></tr>
              ) : (
                games.map((g) => (
                  <tr key={g.id} className="border-b border-ink-faint/40">
                    <td className="p-2 tabular-nums text-ink-mute">#{g.id}</td>
                    <td className="p-2">
                      {g.is_live_ws ? (
                        <span className="inline-flex items-center gap-1 text-moss">
                          <span className="w-2 h-2 rounded-full bg-moss" aria-hidden />
                          {t("admin.liveBadge")}
                        </span>
                      ) : (
                        <span className="text-ink-soft">—</span>
                      )}
                    </td>
                    <td className="p-2 font-sans text-ink whitespace-nowrap">
                      <span className="inline-flex items-baseline gap-1.5">
                        <CountryFlag code={g.user_country} />
                        {g.session_id ? (
                          <Link href={`/admin/sessions/${g.session_id}`} className="text-accent hover:underline">
                            {g.nickname ?? "—"}
                          </Link>
                        ) : (
                          <span className="text-ink-mute">{g.nickname ?? "—"}</span>
                        )}
                      </span>
                    </td>
                    <td className="p-2">
                      {g.winner === "user" ? (
                        <span className="text-moss font-sans font-semibold">{t("admin.win")}</span>
                      ) : g.winner === "ai" ? (
                        <span className="text-accent font-sans font-semibold">{t("admin.loss")}</span>
                      ) : (
                        <span className="text-ink-mute">{t("admin.inProgress")}</span>
                      )}
                    </td>
                    <td className="p-2 text-ink-mute">{g.result ?? "—"}</td>
                    <td className="p-2 text-right tabular-nums">{g.board_size}×{g.board_size}</td>
                    <td className="p-2 text-right tabular-nums">{g.handicap}</td>
                    <td className="p-2 text-ink-mute">
                      {g.user_rank ? formatRank(g.user_rank, locale) : <span className="text-ink-soft">—</span>}
                    </td>
                    <td className="p-2 text-ink-mute whitespace-nowrap">
                      <div>{g.ai_player ? t(`game.players.${g.ai_player}.name`) : formatRank(g.ai_rank, locale)}</div>
                      <div className="text-ink-soft text-xs">{t(`game.aiStyleName.${g.ai_style}`)}</div>
                    </td>
                    <td className="p-2 text-right tabular-nums">{g.move_count}</td>
                    <td className="p-2 text-right tabular-nums">{g.undo_count}</td>
                    <td className="p-2 text-right tabular-nums">{g.hint_count}</td>
                    <td className="p-2 tabular-nums text-ink-mute whitespace-nowrap">
                      <div>{fmtDate(g.started_at)}</div>
                      <div className="text-ink-soft">{fmtTime(g.started_at)}</div>
                    </td>
                    <td className="p-2 tabular-nums text-ink-mute">
                      {g.finished_at ? duration(g.started_at, g.finished_at) : "—"}
                    </td>
                    <td className="p-2">
                      <span className="flex gap-2">
                        <button
                          type="button"
                          className="text-accent hover:underline bg-transparent border-0 p-0 font-inherit cursor-pointer"
                          onClick={() => setReviewGameId(g.id)}
                        >
                          review
                        </button>
                        <a className="text-accent hover:underline" href={`/api/games/${g.id}/sgf`}>SGF</a>
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {gamesTotal > 0 && (
          <div className="mt-3 flex items-baseline justify-between font-sans text-xs text-ink-mute">
            <span className="font-mono tabular-nums">
              {t("admin.pageRange")
                .replace("{from}", formatInt(gamesPage * GAMES_PAGE_SIZE + 1))
                .replace(
                  "{to}",
                  formatInt(
                    Math.min(
                      (gamesPage + 1) * GAMES_PAGE_SIZE,
                      gamesTotal,
                    ),
                  ),
                )
                .replace("{total}", formatInt(gamesTotal))}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setGamesPage((p) => Math.max(0, p - 1))}
                disabled={gamesPage === 0}
                className="px-2 py-1 border border-ink-faint text-ink uppercase tracking-label disabled:opacity-40 disabled:cursor-not-allowed hover:border-ink-mute transition-base"
              >
                {t("admin.prevPage")}
              </button>
              <span className="self-center font-mono tabular-nums">
                {formatInt(gamesPage + 1)} /{" "}
                {formatInt(Math.max(1, Math.ceil(gamesTotal / GAMES_PAGE_SIZE)))}
              </span>
              <button
                type="button"
                onClick={() =>
                  setGamesPage((p) =>
                    (p + 1) * GAMES_PAGE_SIZE < gamesTotal ? p + 1 : p,
                  )
                }
                disabled={(gamesPage + 1) * GAMES_PAGE_SIZE >= gamesTotal}
                className="px-2 py-1 border border-ink-faint text-ink uppercase tracking-label disabled:opacity-40 disabled:cursor-not-allowed hover:border-ink-mute transition-base"
              >
                {t("admin.nextPage")}
              </button>
            </div>
          </div>
        )}
      </section>

      <Dialog
        open={reviewGameId !== null}
        onOpenChange={(open) => {
          if (!open) setReviewGameId(null);
        }}
      >
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>
              {t("admin.reviewDialogTitle")}
              {reviewGameId !== null && (
                <span className="ml-2 font-mono text-sm text-ink-mute">
                  #{reviewGameId}
                </span>
              )}
            </DialogTitle>
          </DialogHeader>
          {reviewGameId !== null && <ReviewPlayer gameId={reviewGameId} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
