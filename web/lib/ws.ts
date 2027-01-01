import { API_BASE, authHeaders } from "./api";
import { IS_APP_SHELL } from "./appShell";
import type { ServerClock } from "./clock";
import { getSessionToken } from "./sessionToken";

export interface ScoreResultMsg {
  type: "score_result";
  black_territory: number;
  white_territory: number;
  black_captures: number;
  white_captures: number;
  komi: number;
  black_score: number;
  white_score: number;
  winner: string; // "B" | "W"
  margin: number;
  result: string;
  reason?: "ai_passed";
  black_points: [number, number][];
  white_points: [number, number][];
  dame_points: [number, number][];
  dead_stones: [number, number][];
  // Row-major ownership read (length board_size**2, [-1, 1]). Surfaced so
  // the score-result sheet can render an optional heatmap; empty when the
  // server skipped the analysis (older clients also tolerate absence).
  ownership?: number[];
}

/** 대국당 무료 횟수 + 사용권 상태(AI 찬스·예상 형세 공통 모양). */
export interface ChanceInfo {
  unlimited: boolean;
  free_per_game: number;
  free_remaining: number;
  pass_remaining: number;
  remaining: number | null; // null = 무제한
}

export interface EstimateResultMsg {
  type: "estimate_result";
  winrate_black: number;        // [0, 1] Black's perspective
  score_lead_black: number;     // signed: positive = Black ahead
  ownership: number[];          // row-major board_size**2, [-1, 1]
  estimate_chance?: ChanceInfo; // 이번 사용을 반영한 예상 형세 잔여
}

export type WSMessage =
  | {
      type: "state";
      board: string;
      board_size: number;
      to_move: string;
      move_count: number;
      captures: Record<string, number>;
      winrate_black?: number;
      undo_count?: number;
      score_lead_black?: number;
      endgame_phase?: boolean;
      clock?: ServerClock | null;
    }
  | { type: "clock"; clock: ServerClock | null }
  | { type: "ai_move"; coord: string; captures: number }
  | { type: "winrate"; winrate_black: number; score_lead_black?: number }
  | { type: "game_over"; result: string; winner: string; reason?: "ai_resigned" | "user_resigned" | "timeout" | "abandoned" }
  | ScoreResultMsg
  | EstimateResultMsg
  | { type: "error"; code: string; detail?: string; estimate_chance?: ChanceInfo; clock?: ServerClock | null };

export interface GameWS {
  send(msg: unknown): void;
  close(): void;
}

export interface OpenGameWSOptions {
  /**
   * Fired when the WS keeps closing because the user no longer has access
   * to this game (session purged, evicted, or the game itself is gone).
   * Detected by probing /api/games/{id} for 401/403/404 before each retry.
   * The retry loop stops once this fires; the caller is expected to clear
   * its session state and route the user back to the login screen.
   */
  onAuthLost?: () => void;
  /**
   * Fired when the server evicted this socket because the same game was
   * opened elsewhere (SESSION_REPLACED). The retry loop stops so the two
   * tabs don't keep evicting each other; the caller decides whether to
   * take the game back (by opening a fresh socket) or leave.
   */
  onReplaced?: () => void;
}

export function openGameWS(
  gameId: number,
  onMessage: (m: WSMessage) => void,
  options: OpenGameWSOptions = {},
): GameWS {
  // Order of resolution:
  //   1. NEXT_PUBLIC_WS_URL — explicit override (set when the API rides on
  //      a different host than the page, e.g. cloudflared quick tunnels for
  //      external demo, or Capacitor mobile shell hitting api.<domain>).
  //   2. window.location origin — same-origin WS, the normal browser path.
  //   3. NEXT_PUBLIC_API_URL → ws:// — server-side / non-window contexts.
  const base =
    process.env.NEXT_PUBLIC_WS_URL ||
    (typeof window !== "undefined"
      ? `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}`
      : (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(
          /^http/,
          "ws",
        ));
  const wsToken = IS_APP_SHELL ? getSessionToken() : null;
  const url =
    `${base}/api/ws/games/${gameId}` +
    (wsToken ? `?token=${encodeURIComponent(wsToken)}` : "");
  const probeUrl = `${API_BASE}/api/games/${gameId}`;
  let ws = new WebSocket(url);
  let closed = false;

  // P0-11: outbound queue. Any send() while the socket isn't OPEN is
  // buffered and flushed once the (re)connection settles. Capped so a
  // long disconnect can't accumulate without bound; oldest is dropped
  // first because the freshest game intent (latest hint/score request)
  // is what the user actually still expects to see honored.
  const PENDING_LIMIT = 32;
  const pending: string[] = [];

  const flushPending = () => {
    while (pending.length > 0 && ws.readyState === WebSocket.OPEN) {
      ws.send(pending.shift()!);
    }
  };

  const handlers = () => {
    ws.onopen = () => flushPending();
    ws.onmessage = (ev) => {
      let msg: WSMessage;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.type === "error" && msg.code === "SESSION_REPLACED") {
        // Another tab took this game. Reconnecting here would evict that
        // tab, whose own reconnect would evict us again — an endless
        // ping-pong. Stop retrying; the server closes this socket next.
        closed = true;
        pending.length = 0;
        onMessage(msg);
        options.onReplaced?.();
        return;
      }
      onMessage(msg);
    };
    ws.onclose = () => {
      if (closed) return;
      setTimeout(async () => {
        if (closed) return;
        // Probe before reconnecting: if the user's session is gone or this
        // game no longer belongs to them, stop hammering the server and let
        // the caller surface the error. Network failures fall through to
        // the normal retry — they're usually transient.
        try {
          const r = await fetch(probeUrl, {
            credentials: IS_APP_SHELL ? "include" : "same-origin",
            headers: authHeaders(),
          });
          if (r.status === 401 || r.status === 403 || r.status === 404) {
            closed = true;
            options.onAuthLost?.();
            return;
          }
        } catch {
          // probe failed — assume transient and retry
        }
        if (closed) return;
        ws = new WebSocket(url);
        handlers();
      }, 1500);
    };
  };

  handlers();

  return {
    send(msg) {
      const data = JSON.stringify(msg);
      if (!closed && ws.readyState === WebSocket.OPEN) {
        ws.send(data);
        return;
      }
      if (closed) return;
      pending.push(data);
      while (pending.length > PENDING_LIMIT) pending.shift();
    },
    close() {
      closed = true;
      pending.length = 0;
      ws.close();
    }
  };
}
