/**
 * Mock ruleset numbers. These approximate what the real sim uses so the UI
 * can be built and tuned before the WebAssembly module exists. The UI never
 * imports this file; only the mock does.
 */
import type { BodyKind, InfraKind, Level3, Resources } from "../contract";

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

export const START_STOCKPILES: Resources = { common: 240, volatiles: 90, rare: 24 };

export const SURVEY_COST: Resources = { common: 20, volatiles: 8, rare: 0 };
export const CLAIM_COST: Resources = { common: 120, volatiles: 40, rare: 0 };

export function surveyTicks(distance: number): number {
  return Math.round(10 + distance / 35);
}

export function claimTicks(distance: number): number {
  return Math.round(16 + distance / 26);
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

export type MineStat = "common" | "volatiles" | "rare";

export function mineStat(kind: BodyKind): MineStat {
  if (kind === "asteroid_cluster") return "rare";
  if (kind === "gas_giant") return "volatiles";
  return "common";
}

export function minePerLevel(kind: BodyKind, richness: Level3): number {
  const stat = mineStat(kind);
  if (stat === "rare") return perLevel3(richness, 1, 1, 2);
  if (stat === "volatiles") return perLevel3(richness, 2, 3, 4);
  return perLevel3(richness, 2, 4, 6);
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
