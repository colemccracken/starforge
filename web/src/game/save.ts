import type { MatchMode, Owner, Personality } from "../sim/contract";
import type { SimKind } from "../sim/client";

const KEY = "starforge.save.v1";

/**
 * One slot per sim kind and ruleset, so a mock session never overwrites a
 * real save and a new game never overwrites one kept under earlier rules
 * (the opening, the skirmish). The opening keeps the key it always had, so
 * the oldest saves still continue.
 */
export function saveKey(kind: SimKind, mode: MatchMode = "opening"): string {
  return mode === "opening" ? `${KEY}.${kind}` : `${KEY}.${kind}.${mode}`;
}

export interface SaveRecord {
  v: 1;
  sim: SimKind;
  /** Absent in saves made before skirmishes existed: those are openings. */
  mode?: MatchMode;
  seed: number;
  tick: number;
  tierName: string;
  worlds: number;
  /** The opening is complete, or the match has a result. */
  finished: boolean;
  /** Skirmish only: the rival's tier name and world count when saved. */
  rivalTierName?: string;
  rivalWorlds?: number;
  /** Skirmish only: who won, once decided. */
  winner?: Owner;
  /** The rival personality the match was started with (absent in older saves; the one closest to winning at a table). */
  rival?: Personality;
  /** How many opponents the match started with (absent in older saves: one). */
  rivals?: number;
  /**
   * The rules the snapshot was made under (`RULES`). Absent in saves made
   * before stage 10, whose snapshots the engine refuses.
   */
  rules?: number;
  /** Set when the engine refused the snapshot as from an earlier version: shown, never offered to continue. */
  refused?: true;
  savedAt: number;
  snapshot: string;
}

/**
 * The rules a save is made under. Stage 10 removed the capital and overdrive
 * and made mines choose a material; the engine refuses every snapshot from
 * before it (`invalid_snapshot`, "This save is from an earlier version of the
 * game."), so a save without this mark is known not to load.
 */
export const RULES = 10;

/** A save the engine will not load: made before stage 10, or refused when it was tried. */
export function fromEarlierVersion(rec: Pick<SaveRecord, "rules" | "refused">): boolean {
  return rec.refused === true || (rec.rules ?? 0) < RULES;
}

export function recordMode(rec: SaveRecord): MatchMode {
  return rec.mode ?? "opening";
}

/** A save kept under rules the game no longer starts (the opening, the skirmish): it still loads and plays as it was. */
export function earlierRules(rec: SaveRecord): boolean {
  return recordMode(rec) !== "full";
}

export interface SaveStore {
  read(): SaveRecord | null;
  write(rec: SaveRecord): boolean;
  clear(): void;
}

function isRecord(v: unknown): v is SaveRecord {
  if (!v || typeof v !== "object") return false;
  const r = v as Record<string, unknown>;
  const modeOk = r.mode === undefined || r.mode === "opening" || r.mode === "skirmish" || r.mode === "full";
  return r.v === 1 && (r.sim === "wasm" || r.sim === "mock") && modeOk && typeof r.snapshot === "string" && typeof r.tick === "number";
}

export function localSaveStore(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null = safeStorage(),
  key: string = KEY,
): SaveStore {
  return {
    read() {
      try {
        const raw = storage?.getItem(key);
        if (!raw) return null;
        const parsed: unknown = JSON.parse(raw);
        return isRecord(parsed) ? parsed : null;
      } catch {
        return null;
      }
    },
    write(rec) {
      try {
        storage?.setItem(key, JSON.stringify(rec));
        return !!storage;
      } catch {
        return false;
      }
    },
    clear() {
      try {
        storage?.removeItem(key);
      } catch {
        /* storage unavailable */
      }
    },
  };
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}
