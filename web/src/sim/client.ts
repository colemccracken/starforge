import type { BattleForecastRequest, BattleForecastResponse, Command, CommandPreview, Frame, GuideRules, MapParity, MatchMode, Personality, StrikeForecastRequest, StrikeForecastResponse, SystemIdentity } from "./contract";

/** The engine in the page, or a match server's seat. */
export type SimKind = "wasm" | "remote";

export type CommandResult = { ok: true } | { ok: false; code: string; message: string };

/** A dry run's answer, or why there is none (an engine that predates `preview` says so here). */
export type PreviewResult = { ok: true; preview: CommandPreview } | { ok: false; code: string; message: string };

/**
 * What a client lets the page do. A local client (the engine in the page)
 * runs the session in the page: the page advances the clock with `step`, sets the
 * speed, pauses, and keeps a save in local storage. A hosted client (a match
 * served by another process) does none of that: the host owns the clock, the
 * speed and the pause, and there is no local save; the page only polls
 * frames and sends commands. The game controller asks these questions
 * instead of assuming the answers.
 */
export interface SimCapabilities {
  /** The page advances time by calling `step`; otherwise frames are polled and time moves on its own. */
  readonly ownsClock: boolean;
  /** `save` and `load` work, so the page may autosave and resume. */
  readonly canSave: boolean;
  /** `newGame` works, so the page may offer the start screen and "new match". */
  readonly canStart: boolean;
}

/** A local client: the page owns the session. */
export const LOCAL: SimCapabilities = { ownsClock: true, canSave: true, canStart: true };

/**
 * The UI's view of a simulation: the WebAssembly engine in the page, or a
 * hosted match (src/sim/remote). All calls are synchronous once constructed.
 */
export interface SimClient {
  readonly system?: SystemIdentity;
  /** Resolve a typed address without replacing the active game. */
  resolveSeed?(input: string): SystemIdentity | null;
  /** Assessment of the last successfully started or loaded local system. */
  readonly parity?: MapParity;
  readonly kind: SimKind;
  /** What the page may do with this client (see SimCapabilities). */
  readonly capabilities: SimCapabilities;
  /**
   * Start a fresh match from a seed, replacing any current session. `mode`
   * defaults to the opening. A build that does not know a mode plays the
   * opening instead; read `frame.match.mode` to see which one you got.
   * `rivals` is one personality per opponent, one to three of them (default
   * one "easy" rival); read `frame.players` to see who you got. The opening
   * ignores it.
   */
  newGame(seed: number | string, mode?: MatchMode, rivals?: readonly Personality[]): void;
  /** Restore a snapshot produced by `save`. Throws SimError on a bad snapshot. */
  load(snapshot: string): void;
  save(): string;
  /** Advance `ticks` (>= 1); returns the new tick. */
  step(ticks: number): number;
  /** The player's frame, with events from `eventsFrom` onward. */
  frame(eventsFrom: number): Frame;
  /** Commands report failure rather than throwing: a refusal is normal play. */
  command(command: Command): CommandResult;
  /** What `command` would cost, take and (for an attack) lead to, now. Changes nothing. */
  preview(command: Command): PreviewResult;
  /**
   * Stage 13, the engine in the page only (a hosted client has none; the page
   * then asks an engine of its own): the rules of a mode, and the two
   * calculators. Stateless: they need no game and change nothing.
   */
  rules?(mode: MatchMode): GuideRules;
  forecastBattle?(request: Omit<BattleForecastRequest, "op">): BattleForecastResponse;
  forecastStrike?(request: Omit<StrikeForecastRequest, "op">): StrikeForecastResponse;
}

/** What the page needs to read the rules: the engine in the page, or one loaded beside a hosted match. */
export type RulesSource = Required<Pick<SimClient, "rules">>;

export class SimError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = "SimError";
    this.code = code;
  }
}

/** Random seed in a human-friendly six-digit range. */
export function randomSeed(): number {
  return 100000 + Math.floor(Math.random() * 900000);
}
