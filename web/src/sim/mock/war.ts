/**
 * Mock war: the numbers and arithmetic the mock uses for forces, orbital
 * installations, battles, capture and collapse. They follow the engine's
 * war stage (content/ruleset.skirmish.yaml and crates/starforge-core/src/war.rs
 * as reported by the engine): the same prices, strengths, support, hold and
 * collapse times, and the same loss rule. Pure: no state, no randomness.
 * The UI never imports this file.
 */
import type { BattleForecast, BodyKind, Forces, InfraKind, Resources, StageForecast, UnitKind } from "../contract";

export const WAR = {
  /** Orbital slots on a homeworld; other worlds roll one to four from their id. */
  homeSlots: 3,
  unit: {
    warship: { name: "Warship", cost: { common: 135, volatiles: 85, rare: 85 } as Resources, ticks: 28, strength: 10 },
    ground_force: { name: "Ground force", cost: { common: 85, volatiles: 30, rare: 45 } as Resources, ticks: 19, strength: 12 },
  } as Record<UnitKind, { name: string; cost: Resources; ticks: number; strength: number }>,
  /** Units each working factory level supports, empire-wide. */
  support: { warship: 4, ground_force: 6 } as Record<UnitKind, number>,
  latticePerLevel: 22,
  groundDefencePerLevel: 12,
  nexusPerLevel: 2,
  capitalDefence: 24,
  sensorPerLevel: 95,
  computePerLevel: 38,
  harvestPerLevel: 2,
  /** Escalation retune: holds of 96 (capital 132), collapse 220 (were 36, 72, 130). */
  holdTicks: 96,
  capitalHoldTicks: 132,
  /** Retaking your own fallen seat: one tick after orbit and surface are won. */
  retakeHoldTicks: 1,
  pacifyTicks: 90,
  collapseTicks: 220,
  /** Energy and capacity during a collapse, in percent. */
  collapsePct: 75,
  relocateCost: { common: 680, volatiles: 280, rare: 400 } as Resources,
  relocateTicks: 88,
  raidCost: { common: 95, volatiles: 35, rare: 5 } as Resources,
  raidStrength: 6,
  /** Raid cut by relay level 1..5. */
  raidCut: [54, 44, 34, 26, 20] as readonly number[],
  /** Factories and unit orders need this model tier (Analytical). */
  militaryTier: 2,
  /** What a collapse costs, in the engine's words. */
  collapsePenalty: "Energy and datacenter capacity are down 25%.",
  /** The engine's attack warning: a fleet bound for a world its sender does not hold musters at its origin until at least this many ticks from arrival, and a fleet bound for a capital is always seen this close. */
  attackWarning: 40,
  /** Fleets are seen at this multiple of a sensor radius. */
  fleetSignature: 4,
  /** The material exchange: units given per unit received. */
  exchangeRate: 5,
};

/** Families every competitive world can build beyond the economy, and whether each sits in orbit. */
export const WAR_FAMILIES: readonly InfraKind[] = [
  "defense_lattice",
  "sensor_array",
  "compute_platform",
  "harvest_platform",
  "shipyard_ring",
  "military_works",
  "ground_defense_site",
];

export const ORBITAL: ReadonlySet<InfraKind> = new Set<InfraKind>([
  "relay_uplink",
  "shipyard_ring",
  "defense_lattice",
  "sensor_array",
  "compute_platform",
  "harvest_platform",
]);

/** Level-one prices; level L costs these times 1/3/5/7/9 (military works 1/2/4/6/8). */
const BASE_PRICE: Partial<Record<InfraKind, Resources>> = {
  relay_uplink: { common: 80, volatiles: 25, rare: 8 },
  shipyard_ring: { common: 330, volatiles: 120, rare: 170 },
  defense_lattice: { common: 180, volatiles: 38, rare: 48 },
  sensor_array: { common: 110, volatiles: 36, rare: 65 },
  compute_platform: { common: 185, volatiles: 50, rare: 115 },
  harvest_platform: { common: 145, volatiles: 40, rare: 65 },
  military_works: { common: 520, volatiles: 135, rare: 115 },
  ground_defense_site: { common: 165, volatiles: 14, rare: 76 },
};

const BUILD_TICKS: Partial<Record<InfraKind, number>> = {
  relay_uplink: 24,
  shipyard_ring: 24,
  defense_lattice: 16,
  sensor_array: 16,
  compute_platform: 16,
  harvest_platform: 16,
  military_works: 20,
  ground_defense_site: 6,
};

export function warPrice(kind: InfraKind, level: number): Resources | null {
  const base = BASE_PRICE[kind];
  if (!base) return null;
  const k = kind === "military_works" ? ([1, 2, 4, 6, 8][level - 1] ?? 8) : 2 * level - 1;
  return { common: base.common * k, volatiles: base.volatiles * k, rare: base.rare * k };
}

export function warTicks(kind: InfraKind, level: number): number | null {
  const t = BUILD_TICKS[kind];
  return t === undefined ? null : t + 4 * (level - 1);
}

export function needsMilitaryTier(kind: InfraKind): boolean {
  return kind === "shipyard_ring" || kind === "military_works";
}

/** World caps: five on habitable worlds, two on moons and belts, three elsewhere. */
export function warCap(kind: BodyKind): number {
  return kind === "habitable_planet" ? 5 : kind === "moon" || kind === "asteroid_cluster" ? 2 : 3;
}

/** Orbital slots: three on a homeworld; one to four elsewhere, fixed by the world's id. */
export function orbitalSlots(id: number, home: boolean): number {
  if (home) return WAR.homeSlots;
  const h = Math.imul(id ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  return 1 + (h % 4);
}

export function raidCut(relayLevel: number): number {
  return WAR.raidCut[Math.max(0, Math.min(WAR.raidCut.length - 1, relayLevel - 1))]!;
}

/** Units lost by the winner of a fight: one per two of its own unit-strengths of opposing power, rounded down, capped by the units present. */
export function winnerLosses(opposing: number, unitStrength: number, present: number): number {
  return Math.min(present, Math.floor(opposing / (2 * unitStrength)));
}

export interface Defenders {
  ships: number;
  troops: number;
  /** Fixed orbital defence: lattice levels × 22 (working ones). */
  lattice: number;
  /** Fixed landing defence: ground defences, nexus and capital (zero while pacifying). */
  fixed: number;
}

export interface Strengths {
  ship: number;
  troop: number;
}

export const BASE_STRENGTH: Strengths = { ship: WAR.unit.warship.strength, troop: WAR.unit.ground_force.strength };

const none = (): Forces => ({ ships: 0, troops: 0 });

/**
 * One attack, start to finish, deterministically: the fight for orbit (when
 * anything defends it), then the landing (when troops come and orbit is won).
 * The engine's arithmetic: the attacker must strictly exceed defence; the
 * losing line is destroyed (a fleet beaten in orbit loses its embarked
 * troops); the winner loses per `winnerLosses`.
 */
export function battle(
  fleet: Forces,
  def: Defenders,
  holdTicks: number,
  att: Strengths = BASE_STRENGTH,
  dfs: Strengths = BASE_STRENGTH,
): Omit<BattleForecast, "summary" | "stale"> {
  const attack = fleet.ships * att.ship;
  const defence = def.ships * dfs.ship + def.lattice;
  let orbit: StageForecast | null = null;
  if (defence > 0) {
    const wins = attack > defence;
    orbit = {
      attack,
      defence,
      attacker_wins: wins,
      attacker_losses: wins ? { ships: winnerLosses(defence, att.ship, fleet.ships), troops: 0 } : { ships: fleet.ships, troops: fleet.troops },
      defender_losses: wins ? { ships: def.ships, troops: 0 } : { ships: winnerLosses(attack, dfs.ship, def.ships), troops: 0 },
      defence_known: true,
    };
    if (!wins) return { orbit, surface: null, result: "repelled_in_orbit", hold_ticks: null, cut_ticks: null };
  } else if (fleet.ships === 0) {
    return { orbit: null, surface: null, result: "repelled_in_orbit", hold_ticks: null, cut_ticks: null };
  }
  if (fleet.troops === 0) return { orbit, surface: null, result: "blockade", hold_ticks: null, cut_ticks: null };
  const landing = fleet.troops * att.troop;
  const held = def.troops * dfs.troop + def.fixed;
  const wins = landing > held;
  const surface: StageForecast = {
    attack: landing,
    defence: held,
    attacker_wins: wins,
    attacker_losses: wins ? { ships: 0, troops: winnerLosses(held, att.troop, fleet.troops) } : { ships: 0, troops: fleet.troops },
    defender_losses: wins ? { ships: 0, troops: def.troops } : { ships: 0, troops: winnerLosses(landing, dfs.troop, def.troops) },
    defence_known: true,
  };
  return wins
    ? { orbit, surface, result: "occupation", hold_ticks: holdTicks, cut_ticks: null }
    : { orbit, surface, result: "repelled_on_surface", hold_ticks: null, cut_ticks: null };
}

/** What survives a battle on the attacking side. */
export function survivors(fleet: Forces, f: Pick<BattleForecast, "orbit" | "surface">): Forces {
  const lost = { ...none() };
  if (f.orbit) {
    lost.ships += f.orbit.attacker_losses.ships;
    lost.troops += f.orbit.attacker_losses.troops;
  }
  if (f.surface) lost.troops += f.surface.attacker_losses.troops;
  return { ships: Math.max(0, fleet.ships - lost.ships), troops: Math.max(0, fleet.troops - lost.troops) };
}

/** The engine's forecast sentence: the numbers of each stage, then where it ends. No durations: the hold is in `hold_ticks`. */
export function summary(f: Omit<BattleForecast, "summary" | "stale">, fleet: Forces, att: Strengths = BASE_STRENGTH): string {
  const parts: string[] = [];
  parts.push(`Orbit ${f.orbit ? f.orbit.attack : fleet.ships * att.ship} against ${f.orbit ? f.orbit.defence : 0}.`);
  if (f.result === "repelled_in_orbit") {
    parts.push(fleet.troops > 0 ? "The fleet will be lost with all embarked troops." : "The fleet will be lost.");
  } else if (f.surface) {
    parts.push(`Landing ${f.surface.attack} against ${f.surface.defence}.`);
    if (f.result === "occupation") parts.push("Hold orbit and surface to capture.");
    else parts.push("The landing will fail. Surviving ships will blockade.");
  } else {
    parts.push("The fleet will blockade the relay.");
  }
  parts.push("Flights cannot be recalled.");
  return parts.join(" ");
}

/** The engine's sentence for a target whose defence the player has never observed. */
export const UNKNOWN_SUMMARY = "Defences are unknown. Survey this world to forecast the battle.";

/**
 * The engine's `BattleForecast::unknown`: what the fleet brings, nothing
 * about what it meets. Each stage carries the attack only, `defence_known`
 * false, and the result is "unknown".
 */
export function unknownForecast(fleet: Forces, att: Strengths = BASE_STRENGTH): BattleForecast {
  const stage = (attack: number): StageForecast => ({
    attack,
    defence: 0,
    attacker_wins: false,
    attacker_losses: none(),
    defender_losses: none(),
    defence_known: false,
  });
  return {
    orbit: stage(fleet.ships * att.ship),
    surface: fleet.troops > 0 ? stage(fleet.troops * att.troop) : null,
    result: "unknown",
    hold_ticks: null,
    cut_ticks: null,
    summary: UNKNOWN_SUMMARY,
    stale: false,
  };
}
