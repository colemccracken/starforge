/**
 * Mock ruleset numbers. These approximate what the real sim uses so the UI
 * can be built and tuned before the WebAssembly module exists. The UI never
 * imports this file; only the mock does.
 */
import type { BodyKind, InfraKind, Level3, Material, Resources, SiteKind, Traits } from "../contract";

export const UPKEEP_BY_TIER: Record<number, number> = { 1: 10, 2: 20, 3: 40, 4: 80 };

export const TIER_NAMES: Record<number, string> = {
  1: "Foundation",
  2: "Analytical",
  3: "Strategic",
  4: "Transcendent",
};

export interface TrainingSpec {
  required_throughput: number;
  required_ticks: number;
  required_worlds: number;
}

/** Keyed by target tier. */
export const TRAINING: Record<number, TrainingSpec> = {
  2: { required_throughput: 60, required_ticks: 100, required_worlds: 2 },
  3: { required_throughput: 140, required_ticks: 240, required_worlds: 4 },
  4: { required_throughput: 300, required_ticks: 420, required_worlds: 6 },
};

/** Stage 10: more volatiles to start with, since the command nexus that used to trickle them in is gone. */
export const START_STOCKPILES: Resources = { common: 240, volatiles: 160, rare: 24 };

export const SURVEY_COST: Resources = { common: 20, volatiles: 8, rare: 0 };
export const CLAIM_COST: Resources = { common: 120, volatiles: 40, rare: 0 };

export function claimTicks(distance: number): number {
  return Math.round(16 + distance / 26);
}

/** Stage 10: a survey probe covers a route in about a quarter of a colony package's time, never under a few seconds. */
export const PROBE_FLOOR = 3;
export function probeTicks(claim: number, floor = PROBE_FLOOR): number {
  return Math.max(floor, Math.round(claim / 4));
}

export function surveyTicks(distance: number): number {
  return probeTicks(claimTicks(distance));
}

export const BUILDABLE: readonly InfraKind[] = ["mining_site", "energy_producer", "datacenter"];
export const MAX_LEVEL = 5;

export function perLevel3(l: Level3, low: number, med: number, high: number): number {
  return l === "low" ? low : l === "medium" ? med : high;
}

export function energyPerLevel(potential: Level3): number {
  return perLevel3(potential, 30, 40, 60);
}

export function capacityPerLevel(build: Level3): number {
  return perLevel3(build, 30, 40, 60);
}

// ---------------------------------------------------------------- mining focus

export type Yields = Traits["yields"];

export const MATERIAL_ORDER: readonly Material[] = ["common", "volatiles", "rare"];
const LEVELS: readonly Level3[] = ["low", "medium", "high"];

/** Stage 10: income per working mine level, by the material it works and how well the world yields it. */
export const MINE_PER_LEVEL: Record<Material, Record<Level3, number>> = {
  common: { low: 2, medium: 4, high: 7 },
  volatiles: { low: 1, medium: 3, high: 5 },
  rare: { low: 1, medium: 2, high: 4 },
};

/** A deep vein triples rare from mining there. */
export const DEEP_VEIN = 3;

/** Stage 12 (the ruleset's retool_ticks): a mine switched to another material produces nothing for this long. A new mine starts at once. */
export const RETOOL_TICKS = 10;

export function minePerLevel(m: Material, y: Level3): number {
  return MINE_PER_LEVEL[m][y];
}

/** The material a world yields best: a new mine starts on it (ties go to common, then volatiles). */
export function bestMaterial(y: Yields): Material {
  let best: Material = "common";
  for (const m of MATERIAL_ORDER) if (LEVELS.indexOf(y[m]) > LEVELS.indexOf(y[best])) best = m;
  return best;
}

/** What each kind of world yields, before the seed's variation: some are plainly rich in one material. */
const PROFILE: Record<BodyKind, Yields> = {
  habitable_planet: { common: "medium", volatiles: "medium", rare: "low" },
  barren_world: { common: "high", volatiles: "low", rare: "medium" },
  volcanic_world: { common: "medium", volatiles: "low", rare: "high" },
  ice_world: { common: "low", volatiles: "high", rare: "low" },
  moon: { common: "medium", volatiles: "low", rare: "low" },
  asteroid_cluster: { common: "low", volatiles: "low", rare: "high" },
  gas_giant: { common: "low", volatiles: "high", rare: "medium" },
};

/** Every homeworld yields the same: common first, rare poorly (rare is found elsewhere). */
export const HOME_YIELDS: Yields = { common: "high", volatiles: "medium", rare: "low" };

/** A placeholder while a generator lays a system out; `withYields` replaces it. */
export const PLAIN_YIELDS: Yields = { common: "low", volatiles: "low", rare: "low" };

function hash(seed: number, id: number, salt: number): number {
  let h = Math.imul(seed ^ 0x27d4eb2f, 0x85ebca6b) ^ Math.imul(id + 0x165667b1, 0xc2b2ae35) ^ Math.imul(salt + 7, 0x9e3779b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) % 100;
}

/**
 * A world's yields: its kind's profile, varied by the seed (a material other
 * than the kind's best may come out a level richer or poorer), the same for
 * every homeworld, and rare high on a deep vein. Every material at least low.
 */
export function yieldsFor(kind: BodyKind, seed: number, id: number, opts: { home?: boolean; site?: SiteKind | null } = {}): Yields {
  if (opts.home) return { ...HOME_YIELDS };
  const base = PROFILE[kind];
  const top = bestMaterial(base);
  const out = { ...base };
  MATERIAL_ORDER.forEach((m, i) => {
    if (m === top) return;
    const r = hash(seed, id, i);
    const at = LEVELS.indexOf(base[m]);
    if (r < 25) out[m] = LEVELS[Math.min(2, at + 1)]!;
    else if (r >= 85) out[m] = LEVELS[Math.max(0, at - 1)]!;
  });
  if (opts.site === "deep_vein") out.rare = "high";
  return out;
}

/** Traits with the world's yields filled in, and `richness` (kept one stage) as the best of them. */
export function withYields(t: Traits, kind: BodyKind, seed: number, id: number, opts: { home?: boolean; site?: SiteKind | null } = {}): Traits {
  const yields = yieldsFor(kind, seed, id, opts);
  return { ...t, yields, richness: yields[bestMaterial(yields)] };
}

export function upgradeCost(kind: InfraKind, targetLevel: number): Resources {
  const L = targetLevel;
  switch (kind) {
    case "mining_site":
      return { common: 30 + 30 * L, volatiles: 0, rare: 0 };
    case "energy_producer":
      return { common: 10 + 50 * L, volatiles: 10 * L, rare: 3 * (L - 1) };
    case "datacenter":
      return { common: 10 + 55 * L, volatiles: 5 * L, rare: 4 * (L - 1) };
    default:
      return { common: 0, volatiles: 0, rare: 0 };
  }
}

/** Stage 10: recycling returns this share (percent) of everything spent building an installation to its level. */
export const RECYCLE_SHARE = 50;

/** Stage 10: teardown time, short: 4 ticks plus 2 per level. */
export function recycleTicks(level: number): number {
  return 4 + 2 * level;
}

export function buildSpeedFactor(build: Level3, hazard: boolean): number {
  return perLevel3(build, 1.25, 1, 0.8) * (hazard ? 1.4 : 1);
}

export function upgradeTicks(targetLevel: number, build: Level3, hazard: boolean): number {
  return Math.round((14 + 6 * targetLevel) * buildSpeedFactor(build, hazard));
}

export function repairCost(level: number): Resources {
  return { common: 20 + 15 * level, volatiles: 5, rare: 0 };
}

export function repairTicks(level: number, build: Level3, hazard: boolean): number {
  return Math.round((12 + 3 * level) * buildSpeedFactor(build, hazard));
}

export const WEAR_DEGRADED = 100;
export const WEAR_OFFLINE = 170;

export function wearPerTick(kind: InfraKind, level: number, hazard: boolean): number {
  let w = 0.02;
  if (hazard) w += 0.18;
  if (kind === "energy_producer" || kind === "datacenter") w += 0.02 * Math.max(0, level - 1);
  return w;
}

export function conditionFactor(condition: "operational" | "degraded" | "offline" | null): number {
  if (condition === "degraded") return 0.5;
  if (condition === "offline") return 0;
  return 1;
}
