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
  /** The player's capital relocation under way when saved: the frame carries only the destination's disabled option. */
  relocation?: { body: number; from: number; ticks: number };
  savedAt: number;
  snapshot: string;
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
