import type { BodyKind, Level3, Orbit, Traits } from "../contract";
import { mulberry32 } from "../../lib/rng";
import { PLAIN_YIELDS, withYields } from "./rules";


export interface GenBody {
  id: number;
  name: string;
  kind: BodyKind;
  orbit: Orbit;
  traits: Traits;
  is_home: boolean;
}

type Rng = () => number;

const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length) % xs.length] as T;

function shuffle<T>(rng: Rng, xs: readonly T[]): T[] {
  const a = xs.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = a[i] as T;
    a[i] = a[j] as T;
    a[j] = tmp;
  }
  return a;
}

const NAMES: Record<string, readonly string[]> = {
  volcanic: ["Cinder", "Caldera", "Ashlar", "Kiln"],
  barren: ["Vesk", "Karst", "Ostra", "Sable"],
  neighbour: ["Kepler's Rest", "Vesper", "Halcyon", "Meridian"],
  asteroid: ["Aster Reach", "The Shoals", "Grist", "Scree", "Shale Drift", "The Tithe"],
  giant: ["Boreas", "Nadir", "Anselm", "Corvid", "Verge"],
  ice: ["Rime", "Thule", "Orison", "Hollow"],
  moon: ["Pell", "Lumen", "Tessel", "Calyx", "Wick", "Mote", "Brand"],
};

const LEVELS: readonly Level3[] = ["low", "medium", "high"];

/** Ticks for a full orbit at r = 330. Stage 10C: worlds go round about three times faster (was 900). */
const STAR_PERIOD_AT_HOME = 300;
const HOME_R = 330;

function starPeriod(r: number): number {
  return Math.round(STAR_PERIOD_AT_HOME * Math.pow(r / HOME_R, 1.5));
}

function moonPeriod(r: number): number {
  return Math.round((110 + r * 2.2) / 3);
}

const deg = (d: number) => Math.round((((d % 360) + 360) % 360) * 1000);

function traits(
  rng: Rng,
  partial: Partial<Traits> & { bias?: Partial<Record<"richness" | "energy_potential" | "build_capacity", Level3>> },
): Traits {
  const lv = (k: "richness" | "energy_potential" | "build_capacity") => partial.bias?.[k] ?? pick(rng, LEVELS);
  return {
    yields: PLAIN_YIELDS,
    richness: partial.richness ?? lv("richness"),
    energy_potential: partial.energy_potential ?? lv("energy_potential"),
    build_capacity: partial.build_capacity ?? lv("build_capacity"),
    hazard: partial.hazard ?? rng() < 0.2,
    remnant: partial.remnant ?? false,
  };
}

/**
 * The mock opening system: 14 bodies. An inner volcanic and barren world,
 * the homeworld with a moon, a promising neighbour, an asteroid belt, two
 * gas giants with moons and an outer ice world.
 */
export function generateSystem(seed: number): GenBody[] {
  const rng = mulberry32(seed ^ 0x5f3759df);
  const names: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(NAMES)) names[k] = shuffle(rng, v);
  const take = (k: string) => names[k]!.shift() ?? `${k}-${Math.floor(rng() * 99)}`;

  const bodies: GenBody[] = [];
  let id = 0;
  const homePhase = rng() * 360;

  const star = (kind: BodyKind, name: string, r: number, phaseDeg: number, t: Traits, is_home = false): GenBody => {
    const b: GenBody = {
      id: id++,
      name,
      kind,
      orbit: { parent: null, radius: r, phase_mdeg: deg(phaseDeg), period_ticks: starPeriod(r) },
      traits: t,
      is_home,
    };
    bodies.push(b);
    return b;
  };
  const moon = (parent: GenBody, r: number, t: Traits): GenBody => {
    const b: GenBody = {
      id: id++,
      name: take("moon"),
      kind: "moon",
      orbit: { parent: parent.id, radius: r, phase_mdeg: deg(rng() * 360), period_ticks: moonPeriod(r) },
      traits: t,
      is_home: false,
    };
    bodies.push(b);
    return b;
  };

  // Inner system
  star("volcanic_world", take("volcanic"), 150, rng() * 360, traits(rng, {
    hazard: true,
    energy_potential: "high",
    build_capacity: "low",
  }));
  star("barren_world", take("barren"), 232, homePhase - 24 - rng() * 30, traits(rng, {
    richness: "high",
    energy_potential: pick(rng, ["low", "medium"] as const),
    build_capacity: "medium",
    hazard: false,
  }));

  const home = star(
    "habitable_planet",
    "Helios",
    HOME_R,
    homePhase,
    { yields: PLAIN_YIELDS, richness: "medium", energy_potential: "medium", build_capacity: "medium", hazard: false, remnant: false },
    true,
  );
  moon(home, 36, traits(rng, { richness: "medium", energy_potential: "low", build_capacity: "high", hazard: false }));

  // The natural first colony: an energy-rich neighbour just ahead of home,
  // which home slowly catches up with through the opening.
  const neighbourKind: BodyKind = rng() < 0.65 ? "habitable_planet" : "ice_world";
  star(neighbourKind, take("neighbour"), 428, homePhase + 22 + rng() * 24, traits(rng, {
    energy_potential: "high",
    build_capacity: pick(rng, ["medium", "high"] as const),
    richness: pick(rng, ["low", "medium"] as const),
    hazard: false,
    remnant: false,
  }));

  // Asteroid belt
  const beltRadii = [546, 584, 622];
  const remnantRock = Math.floor(rng() * 3);
  beltRadii.forEach((r, i) => {
    star("asteroid_cluster", take("asteroid"), r, rng() * 360, traits(rng, {
      richness: "high",
      energy_potential: "low",
      build_capacity: "low",
      remnant: i === remnantRock,
    }));
  });

  // Outer system
  const g1 = star("gas_giant", take("giant"), 732, rng() * 360, traits(rng, {
    energy_potential: "high",
    build_capacity: "low",
    hazard: false,
  }));
  moon(g1, 44, traits(rng, {}));
  moon(g1, 66, traits(rng, { remnant: true }));
  star("ice_world", take("ice"), 860, rng() * 360, traits(rng, { build_capacity: "high", energy_potential: "low" }));
  const g2 = star("gas_giant", take("giant"), 990, rng() * 360, traits(rng, { energy_potential: "high", hazard: false }));
  moon(g2, 52, traits(rng, {}));

  spreadPhases(bodies, seed, (b) => b.is_home);
  for (const b of bodies) b.traits = withYields(b.traits, b.kind, seed, b.id, { home: b.is_home });
  return bodies;
}

/**
 * Stage 10C: where the worlds start is spread over the whole circle by the
 * seed, so no system starts with its worlds bunched in arcs. Each world on a
 * star orbit (but the `fixed` ones, the homes) takes its own slice of the
 * circle, in a shuffled order, at a random point inside it; every moon starts
 * anywhere round its parent. Different seeds look clearly different at tick 0.
 */
export function spreadPhases<T extends { orbit: Orbit }>(bodies: T[], seed: number, fixed: (b: T) => boolean): void {
  const rng = mulberry32(seed ^ 0x51ed270b);
  const free = shuffle(
    rng,
    bodies.filter((b) => b.orbit.parent === null && !fixed(b)),
  );
  const base = rng() * 360;
  free.forEach((b, i) => {
    b.orbit = { ...b.orbit, phase_mdeg: deg(base + ((i + rng()) * 360) / free.length) };
  });
  for (const b of bodies) if (b.orbit.parent !== null && !fixed(b)) b.orbit = { ...b.orbit, phase_mdeg: deg(rng() * 360) };
}
