/**
 * Seeded per-world parameters for the globe. Pure: the same match seed and
 * body always give the same world, and an obscured body's look depends only
 * on what the player may know (its id and rough class), never its traits.
 */
import type { Body, BodyKind, Level3, Owner, Traits } from "../sim/contract";
import { mulberry32 } from "../lib/rng";

/**
 * Who holds a world, as far as the player knows. The engine's `owner` field
 * is newer than the wasm build; until it arrives it is undefined, so fall
 * back to the player's own intel.
 */
export function ownerOf(b: Pick<Body, "intel"> & { owner?: Owner | null }): Owner | null {
  return b.owner ?? (b.intel === "owned" ? "you" : null);
}

export type GlobeClass = "habitable" | "barren" | "volcanic" | "ice" | "moon" | "giant" | "rocks";

export const GLOBE_CLASS: Readonly<Record<BodyKind, GlobeClass>> = {
  habitable_planet: "habitable",
  barren_world: "barren",
  volcanic_world: "volcanic",
  ice_world: "ice",
  moon: "moon",
  gas_giant: "giant",
  asteroid_cluster: "rocks",
};

/** Index of each class in the shader. */
export const CLASS_INDEX: Readonly<Record<GlobeClass, number>> = {
  habitable: 0,
  barren: 1,
  volcanic: 2,
  ice: 3,
  moon: 4,
  giant: 5,
  rocks: 6,
};

/** Classes with no ground to build on: industry is drawn as orbital platforms. */
export function hasSurface(cls: GlobeClass): boolean {
  return cls !== "giant" && cls !== "rocks";
}

/** Traits as shader-ready strengths. All zero when the traits are not known. */
export interface SurfaceTraits {
  /** Ore patches and veins: 0 low, 0.55 medium, 1 high. */
  ore: number;
  /** Brightness, storms or geothermal glow: 0 low, 0.5 medium, 1 high. */
  energy: number;
  /** Broken terrain: high build capacity gives open plains (low value). */
  rugged: number;
  /** Aurora, dust storm or radiation shimmer. */
  hazard: number;
  /** Cold red lights on the night side. */
  remnant: number;
}

export const NO_TRAITS: SurfaceTraits = Object.freeze({ ore: 0, energy: 0, rugged: 0.5, hazard: 0, remnant: 0 });

const ORE: Record<Level3, number> = { low: 0, medium: 0.55, high: 1 };
const ENERGY: Record<Level3, number> = { low: 0, medium: 0.5, high: 1 };
const RUGGED: Record<Level3, number> = { low: 0.9, medium: 0.5, high: 0.12 };

export function surfaceTraits(traits: Traits | null): SurfaceTraits {
  if (!traits) return NO_TRAITS;
  return {
    // the richest of its yields shows in the ground
    ore: Math.max(ORE[traits.yields.common], ORE[traits.yields.volatiles], ORE[traits.yields.rare]),
    energy: ENERGY[traits.energy_potential],
    rugged: RUGGED[traits.build_capacity],
    hazard: traits.hazard ? 1 : 0,
    remnant: traits.remnant ? 1 : 0,
  };
}

/** One rock of an asteroid cluster, in units of the cluster radius. */
export interface Rock {
  x: number;
  y: number;
  z: number;
  /** Radius. */
  s: number;
  /** Polygon radii for the map icon (one per corner). */
  pts: number[];
  /** Tumble axis (unit) and period in ticks. */
  axis: [number, number, number];
  period: number;
  phase: number;
  /** Lumpiness of the silhouette. */
  lumps: number;
}

export interface Ring {
  inner: number;
  outer: number;
  /** Overall opacity 0..1. */
  density: number;
}

export interface WorldParams {
  cls: GlobeClass;
  /** 32-bit world seed. */
  seed: number;
  /** True when traits are known (surveyed or owned). */
  known: boolean;
  /** Sim ticks per full turn. */
  spinPeriod: number;
  /** Rotation at tick 0, radians. */
  spinPhase: number;
  /** Lean of the spin axis in the screen plane, radians (positive leans the north pole right). */
  tilt: number;
  /** How far the north pole tips towards the viewer, radians. */
  incline: number;
  /** Habitable: sea level in noise units. */
  sea: number;
  /** Free per-world variety in [0, 1) (hue drift, band phase). */
  variant: number;
  /** Gas giants: warm or cool tint. */
  warm: boolean;
  ring: Ring | null;
  /** Gas giants: the great storm, body-frame latitude/longitude (radians) and size. */
  storm: { lat: number; lon: number; size: number } | null;
  rocks: Rock[];
  traits: SurfaceTraits;
}

/** Mix a match seed and a body id into one well-spread 32-bit seed. */
export function worldSeed(matchSeed: number, bodyId: number): number {
  let h = (Math.imul(matchSeed | 0, 0x9e3779b1) ^ Math.imul((bodyId + 1) | 0, 0x85ebca77)) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39) >>> 0;
  h ^= h >>> 15;
  return h >>> 0;
}

const TAU = Math.PI * 2;

/** The map icon and the globe share one rock layout. */
export function clusterRocks(seed: number): Rock[] {
  const rng = mulberry32(seed ^ 0x51ed27);
  const out: Rock[] = [];
  const n = 6;
  // one dominant body, one companion, a scatter of smaller rocks: never a rosette
  const sizes = [0.38 + rng() * 0.08, 0.22 + rng() * 0.08, 0.15 + rng() * 0.06, 0.12 + rng() * 0.05, 0.09 + rng() * 0.05, 0.07 + rng() * 0.04];
  const spin0 = rng() * TAU;
  for (let i = 0; i < n; i++) {
    const s = sizes[i]!;
    let x = 0;
    let y = 0;
    if (i === 0) {
      x = (rng() * 2 - 1) * 0.12;
      y = (rng() * 2 - 1) * 0.12;
    } else {
      let best = -Infinity;
      for (let tries = 0; tries < 24; tries++) {
        const a = spin0 + rng() * TAU;
        const d = 0.42 + Math.sqrt(rng()) * 0.62;
        const cx = Math.cos(a) * d;
        const cy = Math.sin(a) * d * 0.8;
        // keep clear of the others, with a preference for an uneven, drifting spread
        const gap = Math.min(...out.map((o) => Math.hypot(o.x - cx, o.y - cy) - (o.s + s) * 1.05));
        const score = Math.min(gap, 0.12) + rng() * 0.04;
        if (score > best) {
          best = score;
          x = cx;
          y = cy;
        }
      }
    }
    const pts: number[] = [];
    const corners = 5 + Math.floor(rng() * 3);
    for (let k = 0; k < corners; k++) pts.push(0.65 + rng() * 0.45);
    // tumble: a random axis, slow and different per rock
    const u = rng() * 2 - 1;
    const th = rng() * TAU;
    const q = Math.sqrt(1 - u * u);
    out.push({
      x,
      y,
      z: (rng() * 2 - 1) * 0.35,
      s,
      pts,
      axis: [q * Math.cos(th), u, q * Math.sin(th)],
      period: 70 + rng() * 120,
      phase: rng() * TAU,
      lumps: 0.16 + rng() * 0.14,
    });
  }
  return out;
}

/** One grain of the rubble round an asteroid cluster, in units of the cluster radius. */
export interface Speck {
  /** Angle round the cluster at tick 0, distance from its centre, height off its plane. */
  a: number;
  d: number;
  h: number;
  /** Radius. */
  s: number;
  /** Radians per tick (inner grains drift faster). */
  rate: number;
  /** Brightness 0..1. */
  tone: number;
}

/**
 * The rubble an asteroid cluster sits in: grains in a thick, tilted disc
 * that drift slowly round it, so the cluster reads as a body among debris
 * rather than one sphere. Seeded on its own stream, so it never shifts the
 * rock layout. Class-level knowledge only: no traits are read.
 */
export function rubble(seed: number, n = 56): Speck[] {
  const rng = mulberry32(seed ^ 0x2b7e15);
  const out: Speck[] = [];
  for (let i = 0; i < n; i++) {
    const d = 0.32 + Math.pow(rng(), 0.8) * 1.12;
    out.push({
      a: rng() * TAU,
      d,
      h: (rng() * 2 - 1) * 0.16 * (0.5 + d * 0.5),
      s: 0.005 + Math.pow(rng(), 3) * 0.024,
      rate: ((0.5 + rng() * 0.5) * 0.012) / Math.pow(d, 1.5),
      tone: 0.45 + rng() * 0.55,
    });
  }
  return out;
}

/**
 * Everything the renderer needs to draw a world. Nothing that depends on
 * traits is read unless the player knows the traits.
 */
export function worldParams(matchSeed: number, body: Pick<Body, "id" | "kind" | "intel" | "traits">): WorldParams {
  const cls = GLOBE_CLASS[body.kind];
  const seed = worldSeed(matchSeed, body.id);
  const rng = mulberry32(seed);
  const known = body.intel !== "obscured" && body.traits !== null;
  const spinPeriod = cls === "giant" ? 84 + rng() * 22 : 90 + rng() * 30;
  const spinPhase = rng() * TAU;
  const tilt = (rng() * 2 - 1) * 0.34;
  const incline = 0.22 + rng() * 0.22;
  const sea = -0.04 + rng() * 0.12;
  const variant = rng();
  const warm = rng() < 0.5;
  const ringIn = 1.32 + rng() * 0.12;
  const ring: Ring | null = cls === "giant" ? { inner: ringIn, outer: ringIn + 0.32 + rng() * 0.16, density: 0.45 + rng() * 0.25 } : null;
  const stormLat = (rng() * 2 - 1) * 0.5;
  const stormLon = rng() * TAU;
  // the kind sets the rule: a volcanic world is always hazardous, so always visibly active
  const read = known ? surfaceTraits(body.traits) : NO_TRAITS;
  const traits = known && cls === "volcanic" ? { ...read, hazard: 1 } : read;
  const storm = cls === "giant" ? { lat: stormLat, lon: stormLon, size: 0.11 + 0.08 * traits.energy } : null;
  return {
    cls,
    seed,
    known,
    spinPeriod,
    spinPhase,
    tilt,
    incline,
    sea,
    variant,
    warm,
    ring,
    storm,
    rocks: cls === "rocks" ? clusterRocks(seed) : [],
    traits,
  };
}
