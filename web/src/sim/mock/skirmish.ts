/**
 * Mock skirmish: the numbers, world roles and system layout the mock uses
 * when asked for `mode: "skirmish"`. The numbers follow
 * content/ruleset.skirmish.yaml where it has them; raids, assaults and
 * garrisons are not in the ruleset yet, so those are placeholders chosen to
 * look plausible on screen. The UI never imports this file.
 */
import type { BodyKind, InfraKind, Level3, Orbit, Resources, SiteKind, Traits } from "../contract";
import { mulberry32 } from "../../lib/rng";
import { PLAIN_YIELDS, probeTicks, withYields } from "./rules";
import { spreadPhases, type GenBody } from "./system";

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
  /** The engine's war-stage pacing: a longer, public winning run. */
  training: {
    2: { required_throughput: 90, required_ticks: 240, required_worlds: 3 },
    3: { required_throughput: 510, required_ticks: 155, required_worlds: 5 },
  } as Record<number, { required_throughput: number; required_ticks: number; required_worlds: number }>,
  travel: { base: 14, claimExtra: 3, speed: 15, min: 15, max: 100 },
  /** Stage 10: the fewest ticks a probe takes. */
  probeFloor: 4,
};

/** A full match: the skirmish's systems, a longer climb and the ascension at tier 5. */
export const FULL = {
  winningTier: 5,
  upkeepByTier: { 1: 10, 2: 20, 3: 42, 4: 70, 5: 90 } as Record<number, number>,
  training: {
    2: { required_throughput: 60, required_ticks: 240, required_worlds: 2 },
    3: { required_throughput: 600, required_ticks: 90, required_worlds: 4 },
    4: { required_throughput: 690, required_ticks: 270, required_worlds: 5 },
    5: { required_throughput: 775, required_ticks: 365, required_worlds: 5 },
  } as Record<number, { required_throughput: number; required_ticks: number; required_worlds: number }>,
};

export type ExpeditionKind = "survey" | "claim" | "pacify" | "raid" | "assault";

export function travelTicks(distance: number, kind: ExpeditionKind): number {
  const t = SK.travel;
  // stage 10: a probe takes about a quarter of a colony package's time on the same route
  if (kind === "survey") return probeTicks(travelTicks(distance, "claim"), SK.probeFloor);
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
  /** Stage 10: what this world's mine brings in, in percent (the material is the player's choice; Traits.yields says how well each comes). */
  minePct: number;
}

const role = (r: Partial<Role> & Pick<Role, "cap">): Role => ({
  familyCaps: {},
  forbidden: [],
  energyPct: 100,
  capacityPct: 100,
  claimPct: 100,
  minePct: 100,
  ...r,
});

export const ROLES: Record<BodyKind, Role> = {
  habitable_planet: role({ cap: 5 }),
  gas_giant: role({ cap: 3, minePct: 150, forbidden: ["datacenter"] }),
  asteroid_cluster: role({ cap: 2, minePct: 150, claimPct: 50 }),
  volcanic_world: role({ cap: 3, familyCaps: { energy_producer: 5 }, energyPct: 180 }),
  ice_world: role({ cap: 3, familyCaps: { datacenter: 5 }, capacityPct: 160, energyPct: 50 }),
  barren_world: role({ cap: 3, minePct: 150, familyCaps: { datacenter: 1 }, claimPct: 75 }),
  moon: role({ cap: 2, claimPct: 50 }),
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
  volcanic: ["Cinder", "Scoria", "Caldera", "Kiln"],
  barren: ["Flint", "Chert", "Slate", "Shale", "Karst"],
  asteroid: ["Amber Belt", "Silver Belt", "The Shoals", "Grist"],
  giant: ["Orison", "Tempest", "Boreas", "Nadir"],
  ice: ["Rime", "Frost", "Nix", "Thule"],
  habitable: ["Dawn", "Eos", "Vesper", "Halcyon"],
  moon: ["Spark", "Ember", "Pell", "Lumen"],
};

/** Periods follow the engine's skirmish layout: inner worlds lap the homes many times a match. Stage 10C: about three times faster. */
const starPeriod = (r: number) => Math.round((580 * Math.pow(r / 75, 1.262)) / 3);
const moonPeriod = (_r: number) => 180;
const deg = (d: number) => Math.round((((d % 360) + 360) % 360) * 1000);

/**
 * A two-player system laid out like the engine's: the homes on the outer
 * orbit, opposite each other, each with a moon and a barren neighbour, and
 * the contested worlds (every singular site among them) filling the inner
 * system between them.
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
    yields: PLAIN_YIELDS,
    richness: t.richness ?? lv(),
    energy_potential: t.energy_potential ?? lv(),
    build_capacity: t.build_capacity ?? lv(),
    hazard: t.hazard ?? false,
    remnant: t.remnant ?? false,
  });
  const P = rng() * 360;
  const out: SkGenBody[] = [];
  let id = 1;
  const add = (kind: BodyKind, name: string, orbit: Orbit, traits: Traits, extra: Partial<SkGenBody> = {}): SkGenBody => {
    const b: SkGenBody = {
      id: id++,
      name,
      kind,
      orbit,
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
  const star = (kind: BodyKind, name: string, r: number, phase: number, traits: Traits, extra: Partial<SkGenBody> = {}) =>
    add(kind, name, { parent: null, radius: r, phase_mdeg: deg(phase), period_ticks: starPeriod(r) }, traits, extra);
  const moon = (parent: SkGenBody, traits: Traits, extra: Partial<SkGenBody> = {}) =>
    add("moon", take("moon"), { parent: parent.id, radius: 48, phase_mdeg: parent.orbit.phase_mdeg, period_ticks: moonPeriod(48) }, traits, extra);
  const homeTraits: Traits = { yields: PLAIN_YIELDS, richness: "medium", energy_potential: "medium", build_capacity: "medium", hazard: false, remnant: false };

  // the two homes, opposite each other on the outer orbit, each with a moon; two barren worlds on the next orbit in (anywhere on it: stage 10C)
  const home = star("habitable_planet", "Helios", 760, P, homeTraits, { is_home: true, owner: "you", garrison: 40 });
  const rival = star("habitable_planet", "Antares", 760, P + 180, homeTraits, { owner: "rival", garrison: 40 });
  moon(home, tr({ build_capacity: "high", energy_potential: "low" }));
  star("barren_world", take("barren"), 680, P + 5, tr({ richness: "high", energy_potential: "low" }));
  moon(rival, tr({ build_capacity: "high", energy_potential: "low" }));
  star("barren_world", take("barren"), 680, P + 185, tr({ richness: "high", energy_potential: "low" }));

  // the contested inner system, one orbit every 30 units
  const inner: Array<[BodyKind, Partial<Traits>, Partial<SkGenBody>]> = [
    ["gas_giant", { energy_potential: "high", richness: "high" }, {}],
    ["asteroid_cluster", { richness: "high", energy_potential: "low", build_capacity: "low" }, { site: "deep_vein" }],
    ["ice_world", { build_capacity: "high", energy_potential: "low" }, {}],
    ["volcanic_world", { energy_potential: "high", build_capacity: "medium" }, { site: "tidal_furnace" }],
    ["habitable_planet", { build_capacity: "high", remnant: true }, { site: "dormant_array", garrison: 30 }],
    ["gas_giant", { energy_potential: "medium" }, {}],
    ["asteroid_cluster", { richness: "medium", energy_potential: "low", build_capacity: "low" }, {}],
    ["ice_world", { build_capacity: "high", energy_potential: "low" }, {}],
    ["volcanic_world", { energy_potential: "high", build_capacity: "low" }, {}],
    ["barren_world", { richness: "high" }, {}],
    ["habitable_planet", {}, {}],
    ["barren_world", { richness: "medium" }, {}],
    ["ice_world", { build_capacity: "medium" }, {}],
  ];
  const word: Record<BodyKind, keyof typeof NAMES> = {
    gas_giant: "giant",
    asteroid_cluster: "asteroid",
    ice_world: "ice",
    volcanic_world: "volcanic",
    habitable_planet: "habitable",
    barren_world: "barren",
    moon: "moon",
  };
  inner.forEach(([kind, t, extra], i) => {
    star(kind, take(word[kind]), 75 + 30 * i, rng() * 360, tr(t), extra);
  });
  // stage 10C: the homes stay opposite each other; every other world starts anywhere on its orbit
  spreadPhases(out, seed, (b) => b.owner !== null);
  for (const b of out) b.traits = withYields(b.traits, b.kind, seed, b.id, { home: b.owner !== null, site: b.site });
  return out;
}

/** Which bodies a scripted rival claims, in order: its neighbours, then outwards (from `homeId`, else the first rival home). */
export function rivalPlan(bodies: readonly SkGenBody[], homeId?: number): number[] {
  const home = bodies.find((b) => (homeId === undefined ? b.owner === "rival" : b.id === homeId))!;
  const homeA = home.orbit.phase_mdeg / 1000;
  const angleGap = (b: SkGenBody) => {
    const a = b.orbit.phase_mdeg / 1000;
    return Math.abs(((a - homeA + 540) % 360) - 180);
  };
  const near = (b: SkGenBody) => (b.orbit.parent === home.id ? -100 : angleGap(b) - b.orbit.radius / 10);
  return bodies
    .filter((b) => !b.owner && !b.traits.remnant)
    .sort((a, b) => near(a) - near(b))
    .map((b) => b.id);
}
