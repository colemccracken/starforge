import type { Command, CommandPreview, Frame, MatchMode, Personality } from "./contract";

export type SimKind = "wasm" | "mock";

export type CommandResult = { ok: true } | { ok: false; code: string; message: string };

/** A dry run's answer, or why there is none (an engine that predates `preview` says so here). */
export type PreviewResult = { ok: true; preview: CommandPreview } | { ok: false; code: string; message: string };

/**
 * The UI's view of a simulation. Both the WebAssembly module and the
 * TypeScript mock implement this; the UI never knows which it is talking to
 * except for the dev marker. All calls are synchronous once constructed.
 */
export interface SimClient {
  readonly kind: SimKind;
  /**
   * Start a fresh match from a seed, replacing any current session. `mode`
   * defaults to the opening. A build that does not know a mode plays the
   * opening instead; read `frame.match.mode` to see which one you got.
   * `rival` is the rival's personality (default "easy"); read
   * `frame.rival.personality` to see which one you got.
   */
  newGame(seed: number, mode?: MatchMode, rival?: Personality): void;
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
}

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
