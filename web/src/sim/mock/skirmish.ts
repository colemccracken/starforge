/**
 * Mock skirmish: the numbers, world roles and system layout the mock uses
 * when asked for `mode: "skirmish"`. The numbers follow
 * content/ruleset.skirmish.yaml where it has them; raids, assaults and
 * garrisons are not in the ruleset yet, so those are placeholders chosen to
 * look plausible on screen. The UI never imports this file.
 */
import type { BodyKind, InfraKind, Level3, Orbit, Resources, SiteKind, Traits } from "../contract";
import { mulberry32 } from "../../lib/rng";
import type { GenBody } from "./system";

export const SK = {
  rivalName: "Sovereign 2",
  winningTier: 3,
  sensorRadius: 260,
  windowHorizon: 180,
  windowSample: 6,
  startStockpiles: { common: 600, volatiles: 180, rare: 75 } as Resources,
  surveyCost: { common: 30, volatiles: 5, rare: 0 } as Resources,
  claimCost: { common: 280, volatiles: 70, rare: 20 } as Resources,
  pacifyCost: { common: 100, volatiles: 20, rare: 0 } as Resources,
  /** Placeholders: not in the ruleset yet. */
  raidCost: { common: 90, volatiles: 40, rare: 10 } as Resources,
  assaultCost: { common: 240, volatiles: 80, rare: 30 } as Resources,
  raidCutTicks: 60,
  upkeepByTier: { 1: 10, 2: 15, 3: 20 } as Record<number, number>,
  training: {
    2: { required_throughput: 60, required_ticks: 240, required_worlds: 2 },
    3: { required_throughput: 600, required_ticks: 90, required_worlds: 4 },
  } as Record<number, { required_throughput: number; required_ticks: number; required_worlds: number }>,
  travel: { base: 14, claimExtra: 3, speed: 15, min: 15, max: 100 },
};

export type ExpeditionKind = "survey" | "claim" | "pacify" | "raid" | "assault";

export function travelTicks(distance: number, kind: ExpeditionKind): number {
  const t = SK.travel;
  const extra = kind === "claim" ? t.claimExtra : 0;
  return Math.min(t.max, Math.max(t.min, t.base + extra + Math.floor(distance / t.speed)));
}

/** World roles (ruleset `world_roles`): level caps, family caps and output percentages. */
export interface Role {
  cap: number;
  familyCaps: Partial<Record<InfraKind, number>>;
  forbidden: InfraKind[];
  energyPct: number;
  capacityPct: number;
  claimPct: number;
  mines: "common" | "volatiles" | "rare";
  minePct: number;
}

const role = (r: Partial<Role> & Pick<Role, "cap" | "mines">): Role => ({
  familyCaps: {},
  forbidden: [],
  energyPct: 100,
  capacityPct: 100,
  claimPct: 100,
  minePct: 100,
  ...r,
});

export const ROLES: Record<BodyKind, Role> = {
  habitable_planet: role({ cap: 5, mines: "common" }),
  gas_giant: role({ cap: 3, mines: "volatiles", minePct: 600, forbidden: ["datacenter"] }),
  asteroid_cluster: role({ cap: 2, mines: "rare", minePct: 600, claimPct: 50 }),
  volcanic_world: role({ cap: 3, mines: "common", familyCaps: { energy_producer: 5 }, energyPct: 180 }),
  ice_world: role({ cap: 3, mines: "common", familyCaps: { datacenter: 5 }, capacityPct: 160, energyPct: 50 }),
  barren_world: role({ cap: 3, mines: "common", minePct: 200, familyCaps: { datacenter: 1 }, claimPct: 75 }),
  moon: role({ cap: 2, mines: "common", claimPct: 50 }),
};

export function maxLevel(kind: BodyKind, family: InfraKind): number {
  const r = ROLES[kind];
  if (r.forbidden.includes(family)) return 0;
  return r.familyCaps[family] ?? r.cap;
}

export function scaled(cost: Resources, pct: number): Resources {
  return {
    common: Math.round((cost.common * pct) / 100),
    volatiles: Math.round((cost.volatiles * pct) / 100),
    rare: Math.round((cost.rare * pct) / 100),
  };
}

/** Base mining per level before the role's percentage. */
export function minePerLevel(stat: Role["mines"], richness: Level3): number {
  if (stat === "rare") return richness === "low" ? 1 : richness === "medium" ? 1 : 2;
  if (stat === "volatiles") return richness === "low" ? 1 : richness === "medium" ? 1 : 1;
  return richness === "low" ? 2 : richness === "medium" ? 4 : 6;
}

/** Tidal furnace output as a percent of nominal, from where the world is on its orbit. */
export function furnacePct(orbit: Orbit, tick: number): number {
  const a = ((orbit.phase_mdeg + (360000 * tick) / orbit.period_ticks) / 1000) * (Math.PI / 180);
  return Math.round(100 + 50 * Math.sin(a * 2));
}

export interface SkGenBody extends GenBody {
  owner: "you" | "rival" | null;
  site: SiteKind | null;
  garrison: number;
}

const NAMES = {
  volcanic: ["Cinder", "Kiln", "Caldera", "Ashlar"],
  barren: ["Vesk", "Karst", "Ostra", "Sable"],
  asteroid: ["Aster Reach", "The Shoals", "Grist", "Scree", "The Tithe"],
  giant: ["Boreas", "Nadir", "Anselm", "Corvid"],
  ice: ["Rime", "Thule", "Orison"],
  moon: ["Pell", "Lumen", "Tessel", "Calyx", "Wick", "Mote", "Brand"],
};

const STAR_PERIOD_AT_HOME = 900;
const HOME_R = 330;
const starPeriod = (r: number) => Math.round(STAR_PERIOD_AT_HOME * Math.pow(r / HOME_R, 1.5));
const moonPeriod = (r: number) => Math.round(110 + r * 2.2);
const deg = (d: number) => Math.round((((d % 360) + 360) % 360) * 1000);

/**
 * A two-player system with intent: the homes on opposite sides of the star,
 * each with an energy and a materials neighbour, and the best worlds and
 * every singular site in the contested middle or held by a remnant.
 */
export function generateSkirmish(seed: number): SkGenBody[] {
  const rng = mulberry32(seed ^ 0x2c1b3c6d);
  const shuffle = (xs: readonly string[]) => {
    const a = xs.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a;
  };
  const pool = Object.fromEntries(Object.entries(NAMES).map(([k, v]) => [k, shuffle(v)])) as Record<keyof typeof NAMES, string[]>;
  const take = (k: keyof typeof NAMES) => pool[k].shift() ?? `${k}-${Math.floor(rng() * 99)}`;
  const lv = (): Level3 => (["low", "medium", "high"] as const)[Math.floor(rng() * 3) % 3]!;
  const tr = (t: Partial<Traits>): Traits => ({
    richness: t.richness ?? lv(),
    energy_potential: t.energy_potential ?? lv(),
    build_capacity: t.build_capacity ?? lv(),
    hazard: t.hazard ?? false,
    remnant: t.remnant ?? false,
  });
  const P = rng() * 360;
  const out: SkGenBody[] = [];
  let id = 0;
  const star = (kind: BodyKind, name: string, r: number, phase: number, traits: Traits, extra: Partial<SkGenBody> = {}): SkGenBody => {
    const b: SkGenBody = {
      id: id++,
      name,
      kind,
      orbit: { parent: null, radius: r, phase_mdeg: deg(phase), period_ticks: starPeriod(r) },
      traits: kind === "volcanic_world" ? { ...traits, hazard: true } : traits,
      is_home: false,
      owner: null,
      site: null,
      garrison: 0,
      ...extra,
    };
    out.push(b);
    return b;
  };
  const moon = (parent: SkGenBody, r: number, traits: Traits, extra: Partial<SkGenBody> = {}): SkGenBody => {
    const b: SkGenBody = {
      id: id++,
      name: take("moon"),
      kind: "moon",
      orbit: { parent: parent.id, radius: r, phase_mdeg: deg(rng() * 360), period_ticks: moonPeriod(r) },
      traits,
      is_home: false,
      owner: null,
      site: null,
      garrison: 0,
      ...extra,
    };
    out.push(b);
    return b;
  };
  const homeTraits: Traits = { richness: "medium", energy_potential: "medium", build_capacity: "medium", hazard: false, remnant: false };

  // the two homes, opposite each other on one orbit
  const home = star("habitable_planet", "Helios", HOME_R, P, homeTraits, { is_home: true, owner: "you", garrison: 40 });
  moon(home, 36, tr({ build_capacity: "high", energy_potential: "low" }));
  const rival = star("habitable_planet", "Antares", HOME_R, P + 180, homeTraits, { owner: "rival", garrison: 40 });
  moon(rival, 38, tr({ build_capacity: "high", energy_potential: "low" }));

  // safe neighbours: one energy-leaning, one material-leaning each
  star("volcanic_world", take("volcanic"), 196, P + 34, tr({ energy_potential: "high", build_capacity: "low" }));
  star("volcanic_world", take("volcanic"), 204, P + 214, tr({ energy_potential: "high", build_capacity: "low" }));
  star("barren_world", take("barren"), 432, P - 22, tr({ richness: "high", energy_potential: "low" }));
  star("barren_world", take("barren"), 440, P + 158, tr({ richness: "high", energy_potential: "low" }));

  // the contested middle
  star("volcanic_world", take("volcanic"), 262, P + 96, tr({ energy_potential: "high", build_capacity: "medium" }), { site: "tidal_furnace" });
  star("asteroid_cluster", take("asteroid"), 548, P + 84, tr({ richness: "high", energy_potential: "low", build_capacity: "low" }), { site: "deep_vein" });
  star("asteroid_cluster", take("asteroid"), 590, P + 262, tr({ richness: "high", energy_potential: "low", build_capacity: "low" }));
  star("asteroid_cluster", take("asteroid"), 572, P + 176, tr({ richness: "medium", energy_potential: "low", build_capacity: "low" }));
  const g1 = star("gas_giant", take("giant"), 742, P + 92, tr({ energy_potential: "high", build_capacity: "low", richness: "high" }));
  moon(g1, 46, tr({ build_capacity: "high" }), { site: "dormant_array", garrison: 30, traits: tr({ build_capacity: "high", remnant: true }) });
  moon(g1, 68, tr({}));
  star("ice_world", take("ice"), 864, P + 270, tr({ build_capacity: "high", energy_potential: "low" }));
  const g2 = star("gas_giant", take("giant"), 988, P + 300, tr({ energy_potential: "high", richness: "medium" }));
  moon(g2, 54, tr({}));
  return out;
}

/** Which bodies the scripted rival claims, in order: its neighbours, then outwards. */
export function rivalPlan(bodies: readonly SkGenBody[]): number[] {
  const home = bodies.find((b) => b.owner === "rival")!;
  const homeA = home.orbit.phase_mdeg / 1000;
  const angleGap = (b: SkGenBody) => {
    const a = b.orbit.phase_mdeg / 1000;
    const d = Math.abs(((a - homeA + 540) % 360) - 180);
    return d;
  };
  return bodies
    .filter((b) => !b.owner && !b.traits.remnant && b.orbit.parent === null)
    .sort((a, b) => angleGap(a) + a.orbit.radius / 20 - (angleGap(b) + b.orbit.radius / 20))
    .map((b) => b.id);
}
