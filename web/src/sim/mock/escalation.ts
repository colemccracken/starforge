/**
 * Mock escalation and friction: the numbers and sentences the mock uses for
 * strategic ordnance, arsenals, warheads, salvos and interception, worlds cut
 * off on their own stock, overdrive and incidents. They follow the engine's
 * escalation stage as reported (content/ruleset.full.yaml and
 * crates/starforge-core/src/session/escalation.rs): the same prices, times,
 * thresholds and, where the engine's frames showed them, the same words.
 * Pure: no state; the one source of chance is a seeded hash. The UI never
 * imports this file.
 */
import type { IncidentKind, InfraKind, Resources, StrikeYield } from "../contract";

export const ESC = {
  /** Strategic Ordnance needs this model tier (Strategic). */
  ordnanceTier: 3,
  arsenal: {
    cost: [
      { common: 650, volatiles: 320, rare: 480 },
      { common: 1950, volatiles: 960, rare: 1440 },
    ] as readonly Resources[],
    ticks: [16, 32] as readonly number[],
    /** Warheads each level stores. */
    perLevel: 4,
    /** The working datacenter level the arsenal's world needs. */
    datacenter: 3,
    maxLevel: 2,
  },
  warhead: { cost: { common: 360, volatiles: 235, rare: 440 } as Resources, ticks: 90 },
  /** Strike flight: this plus twice the ordinary travel time. */
  flightBase: 48,
  /** Penetrations each yield needs. */
  threshold: { cripple: 1, destroy: 2 } as Record<StrikeYield, number>,
  overdrive: { pct: 25, wear: 3, risk: 12 },
  incident: {
    every: 32,
    window: 24,
    cooldown: 200,
    shutdownCost: { common: 60, volatiles: 20, rare: 12 } as Resources,
    shutdownTicks: 8,
    cascadeTicks: 36,
    /** The Maintenance Overseer answers after this many ticks. */
    overseerDelay: 4,
    /** Combat damage counts toward incident risk for this long. */
    damageTicks: 120,
  },
  /** The scripted rival's arsenal (standard and aggressor only, once Strategic). */
  rival: { warheadTicks: 90, capacity: 4, launchCooldown: 420, hardenDelay: 40 },
};

/** Infra.description for the families that intercept, in the engine's words. */
export const INTERCEPT_DESCRIPTION: Partial<Record<InfraKind, string>> = {
  defense_lattice: "Adds 22 fixed orbital defence per working level. Each working level intercepts one warhead per salvo.",
  ground_defense_site: "Adds 12 fixed landing defence per working level. Working levels one, three and five each add one interception per salvo.",
  shipyard_ring: "Builds warships. Each working level supports 4 warships. Each pair of stationed warships intercepts one warhead per salvo.",
  strategic_arsenal: "Requires Strategic Ordnance and a working level-three datacenter. Each arsenal level stores 4 warheads.",
};

/** Infra.description during an incident outage, in the engine's words; how long is in `Infra.outage_ticks`. */
export const OUTAGE_DESCRIPTION = "The incident took this installation temporarily offline.";

export const TEXT = {
  ordnanceBlocked: "Reach Strategic to research strategic ordnance.",
  arsenalGate: "Research Strategic Ordnance and develop a working level-three datacenter here.",
  warheadBuilding: "A warhead is already under construction.",
  arsenalFull: "The arsenal is full.",
  arsenalOffline: "The arsenal is offline.",
  needWarheads: "The arsenal needs more completed warheads.",
  needResearch: "Complete the required Strategic Ordnance research.",
  overdrive:
    "Overdrive raises local producer energy and datacenter capacity by 25%. Their wear rises to 3 times normal. Each overdriven family adds 12 incident risk points per check.",
  /** The engine's reason when no energy producer or datacenter is working here. */
  overdriveNothing: "Build or repair an energy producer or datacenter.",
  overdriveOn: "Overdrive engaged.",
  overdriveOff: "Normal operation restored.",
  reconnected: "Relay service restored.",
};

/** What a reconnected world's stock adds to the pool, in the engine's words (every material named, zeros included). */
export function deliveredEvent(r: Resources): string {
  return `Delivered ${Math.floor(r.common)} common, ${Math.floor(r.volatiles)} volatiles and ${Math.floor(r.rare)} rare to the pool.`;
}

/** What each yield does if enough lands, as the strike options say it. */
export const STRIKE_EFFECT: Record<StrikeYield, string> = {
  cripple: "One penetrating warhead disables every installation except the relay until repaired and halves stationed forces.",
  destroy: "Two penetrating warheads permanently destroy the world and all forces there. One disables installations and halves stationed forces.",
};

export const CRIPPLE_LINE = "Every installation except the relay will go offline until repaired. Half the stationed forces survive.";
export const DESTROY_LINE = "The world and all forces there will be destroyed.";
/** The forecast when every warhead is expected to be stopped. */
export const STOPPED_LINE = "All warheads will be intercepted.";

/*
 * What the arrival events say, in the engine's words (the frame prefixes the
 * world's name). A destroyed world reads the same whether or not it seated a
 * capital; the capital's loss follows as its own capital_lost event, "The
 * capital was destroyed." (CAPITAL_DESTROYED_EVENT).
 */
export const DESTROYED_EVENT = "The world and all forces there were destroyed.";
export const CAPITAL_DESTROYED_EVENT = "The capital was destroyed.";
export const CRIPPLED_EVENT = "Every installation except the relay went offline. Half the stationed forces survived.";
export const DISARMED_EVENT = "The target changed hands. The salvo disarmed.";
export function interceptedEvent(launched: number): string {
  return launched === 1 ? "Defences stopped the warhead." : `Defences stopped all ${launched} warheads.`;
}
export function landedEvent(intercepted: number, landed: number): string {
  return `${intercepted} intercepted, ${landed} penetrated.`;
}

/** The incident sentences, in the engine's words. */
export const INCIDENT_TEXT = {
  /** After a controlled shutdown, and after a cascade outage (the engine says the same for both). */
  outage: "The installation will return to service after the shutdown.",
  continued: "The crew kept the installation running.",
  /** A blockade arriving at a world with an open incident answers it for free, with no cascade. */
  blockade: "The blockade forced the crew to continue operation. No cascade occurred.",
};

/** The Maintenance Overseer's note on an incident it will answer. */
export function agentNote(answer: "shutdown" | "continue"): string {
  return `The Maintenance Overseer will ${answer === "shutdown" ? "order a shutdown" : "continue operation"} automatically.`;
}

/** What a salvo landing `landing` warheads of `y` does: the forecast's and the arrival event's sentence. */
export function landingEffect(y: StrikeYield, landing: number): string {
  if (landing <= 0) return STOPPED_LINE;
  if (y === "destroy" && landing >= ESC.threshold.destroy) return DESTROY_LINE;
  return CRIPPLE_LINE;
}

/** The result a landing produces. */
export function landingResult(y: StrikeYield, landing: number): "stopped" | "crippled" | "destroyed" {
  if (landing <= 0) return "stopped";
  return y === "destroy" && landing >= ESC.threshold.destroy ? "destroyed" : "crippled";
}

/**
 * Warheads one salvo loses to a world's defences: each working lattice level
 * (silenced by a blockade), ground-defence levels one, three and five, and
 * one for every two stationed warships.
 */
export function interception(d: { lattice: number; ground: number; ships: number; blockaded: boolean }): number {
  const lattice = d.blockaded ? 0 : Math.max(0, d.lattice);
  const ground = [1, 3, 5].filter((l) => d.ground >= l).length;
  return lattice + ground + Math.floor(Math.max(0, d.ships) / 2);
}

/** Fewest warheads that get through `stops` with enough to do `y`. */
export function warheadsNeeded(y: StrikeYield, stops: number): number {
  return stops + ESC.threshold[y];
}

export function flightTicks(fleetTicks: number): number {
  return ESC.flightBase + 2 * fleetTicks;
}

// ------------------------------------------------------------------ incidents

export interface IncidentRule {
  kind: IncidentKind;
  title: string;
  /** Overdrive counts against this family. */
  overdriven: boolean;
}

export const INCIDENT_FAMILY: Partial<Record<InfraKind, IncidentRule>> = {
  energy_producer: { kind: "reactor_fault", title: "Reactor fault", overdriven: true },
  datacenter: { kind: "cooling_failure", title: "Cooling failure", overdriven: true },
  mining_site: { kind: "mine_collapse", title: "Mine collapse", overdriven: false },
  relay_uplink: { kind: "relay_drift", title: "Relay drift", overdriven: false },
};

export type IncidentCause = "overdrive" | "wear" | "damage";

export const CAUSE_TEXT: Record<IncidentCause, string> = {
  overdrive: "Sustained overdrive strained the installation.",
  wear: "Wear has accumulated while repairs were deferred.",
  damage: "Recent fighting damaged the installation.",
};

export const RESPONSES = {
  shutdown: { id: "shutdown", label: "Controlled shutdown", effect: "Briefly shut down this installation to remove its accumulated wear.", outage_ticks: ESC.incident.shutdownTicks },
  continue: { id: "continue", label: "Continue operation", effect: "Keep working. There is a one-in-three chance of an extended outage.", outage_ticks: null },
} as const;

/** Risk points one family adds at a check, and the cause it would name. */
export function familyRisk(f: { degraded: boolean; repairing: boolean; damaged: boolean; overdriven: boolean }): { points: number; cause: IncidentCause | null } {
  let points = 0;
  let cause: IncidentCause | null = null;
  if (f.overdriven) {
    points += ESC.overdrive.risk;
    cause = "overdrive";
  }
  if (f.damaged) {
    points += 6;
    cause ??= "damage";
  }
  if (f.degraded) {
    points += 3;
    if (!f.repairing) points += 3;
    cause ??= "wear";
  }
  return { points, cause };
}

/** A seeded roll in [0, 100): the same seed, tick and salt always give the same number. */
export function roll(seed: number, tick: number, salt: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(tick + 0x632be5ab, 0xc2b2ae35) ^ Math.imul(salt + 1, 0x27d4eb2f);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) % 100;
}

/** "128 common, 41 volatiles and 97 rare", the parts that are not zero. */
export function amounts(r: Resources): string {
  const parts = (
    [
      ["common", r.common],
      ["volatiles", r.volatiles],
      ["rare", r.rare],
    ] as const
  )
    .filter(([, n]) => Math.floor(n) > 0)
    .map(([k, n]) => `${Math.floor(n)} ${k}`);
  if (parts.length <= 1) return parts[0] ?? "nothing";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}
