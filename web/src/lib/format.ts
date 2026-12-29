import type { BodyKind, Condition, InfraKind, Intel, Level3, Resources } from "../sim/contract";

export type Material = keyof Resources;
export const MATERIALS: readonly Material[] = ["common", "volatiles", "rare"];

/** Integer with thin grouping, e.g. 12 480. Negative zero shows as 0. */
export function fmtInt(n: number): string {
  const v = Math.round(n);
  const s = Math.abs(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return v < 0 ? `−${s}` : s;
}

/**
 * A number for a tight, fixed slot (the top bar's stockpiles): exact below
 * ten thousand, then compact, so a stockpile that grows into the tens of
 * thousands never widens the bar. 9 840, 48.2k, 312k, 1.2M.
 */
export function fmtCompact(n: number): string {
  const v = Math.round(n);
  const a = Math.abs(v);
  const sign = v < 0 ? "−" : "";
  if (a < 10000) return fmtInt(v);
  if (a < 1000000) return `${sign}${a < 100000 ? (Math.floor(a / 100) / 10).toFixed(1) : Math.floor(a / 1000)}k`;
  return `${sign}${(Math.floor(a / 100000) / 10).toFixed(1)}M`;
}

/** Signed per-tick rate, e.g. +4, −2, ±0. */
export function fmtRate(n: number): string {
  const v = Math.round(n);
  if (v === 0) return "±0";
  return v > 0 ? `+${fmtInt(v)}` : fmtInt(v);
}

/** Game clock from ticks (1 tick = 1 second): 4:07, 1:02:09. */
export function fmtClock(ticks: number): string {
  const total = Math.max(0, Math.floor(ticks));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = s.toString().padStart(2, "0");
  if (h > 0) return `${h}:${m.toString().padStart(2, "0")}:${ss}`;
  return `${m}:${ss}`;
}

/** A duration in ticks as spoken in the interface: "18 s", "2 min 05 s". */
export function fmtDuration(ticks: number): string {
  const t = Math.max(0, Math.ceil(ticks));
  if (t < 60) return `${t} s`;
  const m = Math.floor(t / 60);
  const s = t % 60;
  return s === 0 ? `${m} min` : `${m} min ${s.toString().padStart(2, "0")} s`;
}

/** Engine prose also feeds the CLI. Convert its time phrases only at display time. */
export function fmtRulesText(text: string, tickSeconds = 1): string {
  return text
    .replace(/\b(\d+|one) (?:(fewer|extra) )?ticks?\b/g, (_, count, modifier) => {
      const duration = fmtDuration((count === "one" ? 1 : Number(count)) * tickSeconds);
      return duration + (modifier === "fewer" ? " less" : modifier === "extra" ? " more" : "");
    })
    .replace(/\b(per|each) tick\b/g, tickSeconds === 1 ? "$1 second" : `every ${fmtDuration(tickSeconds)}`);
}

/** Compact duration for tight spaces: 18s, 2:05. */
export function fmtEta(ticks: number): string {
  const t = Math.max(0, Math.ceil(ticks));
  if (t < 60) return `${t}s`;
  return fmtClock(t);
}

/**
 * Travel time now, and the better launch the sim found if waiting beats it:
 * "23 s now, 14 s in 2 min". Just "23 s" when now is best.
 */
export function fmtWindow(ticks: number, window: { best_ticks: number; wait_ticks: number } | null): string {
  if (!window) return fmtDuration(ticks);
  return `${fmtDuration(ticks)} now, ${fmtDuration(window.best_ticks)} in ${fmtDuration(window.wait_ticks)}`;
}

export function fmtPercent(fraction: number): string {
  return `${Math.floor(Math.max(0, Math.min(1, fraction)) * 100)}%`;
}

export function costEntries(cost: Resources): Array<[Material, number]> {
  return MATERIALS.filter((m) => cost[m] > 0).map((m) => [m, cost[m]]);
}

export function isFree(cost: Resources): boolean {
  return cost.common <= 0 && cost.volatiles <= 0 && cost.rare <= 0;
}

export const MATERIAL_NAME: Record<Material, string> = {
  common: "Common",
  volatiles: "Volatiles",
  rare: "Rare",
};

export const MATERIAL_LONG: Record<Material, string> = {
  common: "Common materials",
  volatiles: "Volatiles",
  rare: "Rare materials",
};

/** A material inside a sentence ("short 40 volatiles", "for 200 rare"). */
export const MATERIAL_WORD: Record<Material, string> = {
  common: "common",
  volatiles: "volatiles",
  rare: "rare",
};

export const KIND_NAME: Record<BodyKind, string> = {
  habitable_planet: "Habitable planet",
  barren_world: "Barren world",
  volcanic_world: "Volcanic world",
  ice_world: "Ice world",
  moon: "Moon",
  asteroid_cluster: "Asteroid cluster",
  gas_giant: "Gas giant",
};

export const INFRA_NAME: Record<InfraKind, string> = {
  mining_site: "Mining site",
  energy_producer: "Energy producer",
  datacenter: "Datacenter",
  shipyard_ring: "Shipyard ring",
  military_works: "Military works",
  ascension_complex: "Ascension complex",
  defense_lattice: "Defence lattice",
  compute_platform: "Compute platform",
  solar_array: "Solar array",
  strategic_arsenal: "Strategic arsenal",
};

export const INTEL_NAME: Record<Intel, string> = {
  obscured: "Obscured",
  surveyed: "Surveyed",
  owned: "Owned",
};

export const CONDITION_NAME: Record<Condition, string> = {
  operational: "Operational",
  degraded: "Degraded",
  offline: "Offline",
};

export const LEVEL3_NAME: Record<Level3, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
};

export function level3Value(l: Level3): number {
  return l === "low" ? 1 : l === "medium" ? 2 : 3;
}

export const STAT_NAME: Record<"energy" | "capacity" | Material, string> = {
  energy: "Energy",
  capacity: "Capacity",
  common: "Common",
  volatiles: "Volatiles",
  rare: "Rare",
};

/** Seeds are shown in groups of three for legibility: 482 913. */
export function fmtSeed(seed: number | string): string {
  return String(seed).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

/** "3 min ago" style relative time for saves. */
export function fmtAgo(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

const WORDS = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty",
];

/** Small counts read better as words in prose: "thirteen worlds". */
export function countWord(n: number): string {
  return WORDS[n] ?? fmtInt(n);
}
