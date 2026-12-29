/**
 * The hosted-match protocol, version 1: between the browser and a match server
 * (`starforge-cli host`), which runs one authoritative session, advances it in
 * real time and serves the built web app at "/". All calls are JSON over HTTP
 * under /match/ on the server's origin. No websockets: the client polls.
 *
 * Copied from part (B) of the stage 6 contract, exactly as implemented. This
 * is not part of contract.ts: the frame inside a `call` answer is the same
 * Frame the wasm module returns, and that is where its contract lives.
 */

import type { MapParity, StarKind, SystemIdentity, SystemSettings } from "../contract";

export const PROTOCOL = 1;

/** GET /match/info : public; no token. */
export interface MatchInfo {
  /** Stays available for reconnects after the lobby closes. */
  system?: SystemIdentity;
  /** Only a lobby publishes its static opening assessment. */
  parity?: MapParity;
  /** Public system details after the lobby closes, including on reconnect. */
  system_settings?: SystemSettings;
  /** Available even when reconnecting after the lobby. */
  star_kind?: StarKind;
  protocol: 1;
  mode: "skirmish" | "full";
  seed: number;
  state: "lobby" | "running" | "paused" | "finished";
  /** Ticks per second while running: 1, 2 or 4. */
  speed: number;
  tick: number;
  /** True when joining needs the code the host was shown. */
  code_required: boolean;
  seats: SeatInfo[];
}

export interface SeatInfo {
  /** Player id (1-based), as in Frame.you and Frame.players. */
  seat: number;
  kind: "human" | "bot";
  /** Bots only. */
  personality: "easy" | "standard" | "aggressor" | null;
  /** The name a human joined with; null while the seat is unclaimed. */
  name: string | null;
  claimed: boolean;
  /** Human seats: whether that player's browser has called recently. */
  connected: boolean;
  /** The seat that controls start, pause and speed (the first human to join). */
  host: boolean;
}

/**
 * POST /match/join
 * Claims the first free human seat, or re-attaches to the caller's seat when
 * `token` is one the server issued (reconnect after a reload).
 */
export interface JoinRequest {
  name: string;
  code?: string;
  token?: string;
}
export type JoinResponse =
  | { ok: true; token: string; seat: number; host: boolean }
  | { ok: false; code: "bad_code" | "full" | "finished" | "bad_name"; message: string };

/**
 * POST /match/control : host seat only.
 * "start" begins the match from the lobby; unclaimed human seats are taken by
 * `standard` bots. "pause" / "resume" stop and restart the clock for everyone.
 * "speed" sets ticks per second (1, 2 or 4).
 */
export interface ControlRequest {
  token: string;
  action: "start" | "pause" | "resume" | "speed";
  speed?: number;
}
export type ControlResponse = { ok: true; info: MatchInfo } | { ok: false; code: string; message: string };

/**
 * POST /match/call
 * The same request and response shapes as the wasm module's `sf_call`, for
 * the caller's seat, limited to: `frame` (with `events_from`), `command`,
 * `preview`. `new_game`, `load`, `save` and `step` are refused: the server
 * owns the session and the clock. Responses to `frame` also carry `info` so
 * one poll gives the client both.
 */
export interface CallRequest {
  token: string;
  request: unknown;
}

/** Every refusal has this shape, with HTTP 4xx. */
export interface ProtocolError {
  ok: false;
  code: "unauthorized" | "not_host" | "not_running" | "unsupported" | "bad_request" | string;
  message: string;
}

/** Whether a parsed body is a version-1 MatchInfo (the probe's test: anything else is not a match server). */
export function isMatchInfo(x: unknown): x is MatchInfo {
  if (!x || typeof x !== "object") return false;
  const o = x as Record<string, unknown>;
  return o.protocol === PROTOCOL && typeof o.state === "string" && Array.isArray(o.seats) && typeof o.seed === "number";
}
