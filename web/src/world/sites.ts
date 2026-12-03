/**
 * Where the player's industry sits on a world, and how it looks right now.
 * Pure: positions come from the world seed, looks from `body.infrastructure`.
 */
import type { Infra, InfraKind } from "../sim/contract";
import { mulberry32 } from "../lib/rng";
import { apply, bodyToView, latLon, type Vec3 } from "./astro";
import { hasSurface, type GlobeClass, type WorldParams } from "./params";

const TAU = Math.PI * 2;

/*
 * Naming: in world/ a "site" is where one family of the player's industry
 * (`Infra`) sits on or above a globe. The contract's `Site` (a dormant
 * array, deep vein or tidal furnace) is called "singular" here; see
 * singular.ts.
 */

/**
 * Whether a family can exist on a world of this class at all. A gas giant
 * has no surface, so no datacenter (the rules forbid it; this keeps a stray
 * one from being drawn as if it could float).
 */
export function familyOnWorld(cls: GlobeClass, kind: InfraKind): boolean {
  return !(cls === "giant" && kind === "datacenter");
}

/** Ice worlds cool datacenters for free (a capacity bonus): their halls spread wider. */
export function familyScale(cls: GlobeClass, kind: InfraKind): number {
  return cls === "ice" && kind === "datacenter" ? 1.25 : 1;
}

/** Families a gas giant works from inside its atmosphere: they fly low, skimming the cloud tops. */
export const SKIMMER_KINDS: readonly InfraKind[] = ["energy_producer", "mining_site"];

/** Orbits below this height (globe radii) are drawn as skimmers, with a wake. */
export const SKIM_ALT = 1.1;

/** Families built on the ground (when the world has ground). */
export const GROUND_KINDS: readonly InfraKind[] = [
  "energy_producer",
  "datacenter",
  "mining_site",
  "military_works",
  "ground_defense_site",
];

/**
 * Families that always live in orbit. New kinds go on the end: orbits are
 * drawn from the seed in this order, so appending keeps every existing
 * world's platforms where they were.
 */
export const ORBITAL_KINDS: readonly InfraKind[] = ["shipyard_ring", "defense_lattice", "sensor_array", "compute_platform", "harvest_platform"];

/** Orbital kinds added with the war stage, drawn after the ground families on worlds without ground. */
const LATER_ORBITAL: readonly InfraKind[] = ORBITAL_KINDS.slice(1);

/**
 * Stage 10 removed two families (the command nexus, the relay uplink, now
 * built into every world). Their draws from the seed are kept, unused, so
 * every other family stays where it always was on every world.
 */
const RETIRED = "retired" as const;

/** Index of each family in the shader (0 and 6 were the retired families). */
export const KIND_INDEX: Readonly<Record<InfraKind, number>> = {
  energy_producer: 1,
  datacenter: 2,
  mining_site: 3,
  military_works: 4,
  ground_defense_site: 5,
  shipyard_ring: 7,
  /** Not drawn by the shader: the landmark is drawn on the overlay (WorldView). */
  ascension_complex: 8,
  // orbital only: never reach the shader
  defense_lattice: 9,
  sensor_array: 10,
  compute_platform: 11,
  harvest_platform: 12,
  /** Not drawn: the arsenal is read in the world panel, not on the globe. */
  strategic_arsenal: 13,
};

export interface GroundSite {
  kind: InfraKind;
  lat: number;
  lon: number;
  /** Unit vector in body space. */
  dir: Vec3;
}

export interface OrbitSlot {
  kind: InfraKind;
  /** Orbit radius in globe radii. */
  alt: number;
  /** Orbit plane basis in body space (inertial: it does not turn with the surface). */
  e1: Vec3;
  e2: Vec3;
  /** Ticks per orbit. */
  period: number;
  phase: number;
}

/** Smallest angle between two unit vectors. */
export function angleBetween(a: Vec3, b: Vec3): number {
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return Math.acos(Math.max(-1, Math.min(1, d)));
}

/** Highest latitude a ground site may sit at (radians). */
export const SITE_MAX_LAT = 0.86;
/** Ground sites keep at least this far apart (radians). */
export const SITE_MIN_SEP = 0.42;

/**
 * One deterministic site per ground family, clustered on one face of the
 * world around a centre point so the industry reads together. (The centre
 * was the command nexus's site; it is kept clear, so nothing moved.)
 */
export function groundSites(p: Pick<WorldParams, "seed" | "cls">): GroundSite[] {
  if (!hasSurface(p.cls)) return [];
  const rng = mulberry32(p.seed ^ 0x2f6b1d);
  const out: GroundSite[] = [];
  const homeLat = (rng() * 2 - 1) * 0.45;
  const homeLon = rng() * TAU;
  const home = latLon(homeLat, homeLon);
  // the centre stays clear, as it did while the nexus stood there
  const taken: Vec3[] = [home];
  for (const kind of GROUND_KINDS) {
    let best: GroundSite | null = null;
    let bestScore = -Infinity;
    for (let attempt = 0; attempt < 40; attempt++) {
      const lat = (rng() * 2 - 1) * SITE_MAX_LAT;
      const lon = homeLon + (rng() * 2 - 1) * 1.5;
      const dir = latLon(lat, lon);
      const fromHome = angleBetween(dir, home);
      if (fromHome > 1.35) continue;
      const sep = Math.min(...taken.map((t) => angleBetween(t, dir)));
      // prefer well separated sites that stay near home
      const score = Math.min(sep, 0.75) - fromHome * 0.12;
      if (sep >= SITE_MIN_SEP && score > bestScore) {
        bestScore = score;
        best = { kind, lat, lon: ((lon % TAU) + TAU) % TAU, dir };
      }
    }
    if (!best) {
      // fall back to a ring around home: always valid, always separated
      const a = taken.length * 1.1;
      const lat = Math.max(-SITE_MAX_LAT, Math.min(SITE_MAX_LAT, homeLat + Math.sin(a) * 0.55));
      const lon = homeLon + Math.cos(a) * 0.75;
      best = { kind, lat, lon: ((lon % TAU) + TAU) % TAU, dir: latLon(lat, lon) };
    }
    out.push(best);
    taken.push(best.dir);
  }
  return out;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function norm(a: Vec3): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/**
 * Orbits for families that fly: the orbital installations always
 * (shipyard, lattice, sensors, compute and harvest platforms), and every
 * family on worlds without ground (gas giants, asteroid clusters).
 */
export function orbitSlots(p: Pick<WorldParams, "seed" | "cls">): OrbitSlot[] {
  const rng = mulberry32(p.seed ^ 0x6a09e6);
  const all: Array<InfraKind | typeof RETIRED> = [RETIRED, "shipyard_ring", RETIRED, ...GROUND_KINDS, ...LATER_ORBITAL];
  const kinds: Array<InfraKind | typeof RETIRED> = hasSurface(p.cls) ? [RETIRED, ...ORBITAL_KINDS] : all;
  const base = p.cls === "giant" ? 1.1 : p.cls === "rocks" ? 1.5 : 1.22;
  const out: OrbitSlot[] = [];
  kinds.forEach((kind, i) => {
    // draw every value even for a family that is skipped, so the others keep their orbits
    const inc = (rng() * 2 - 1) * 0.5;
    const node = rng() * TAU;
    const jitter = rng();
    const period = 26 + rng() * 14 + i * 3;
    const phase = rng() * TAU;
    if (kind === RETIRED || !familyOnWorld(p.cls, kind)) return;
    const skim = p.cls === "giant" && SKIMMER_KINDS.includes(kind);
    // skimmers fly an equatorial-ish orbit just over the cloud tops
    const tip = skim ? inc * 0.4 : inc;
    const normal = norm([Math.sin(tip) * Math.cos(node), Math.cos(tip), Math.sin(tip) * Math.sin(node)]);
    const ref: Vec3 = Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
    const e1 = norm(cross(ref, normal));
    const e2 = cross(normal, e1);
    const alt = skim
      ? 1.035 + (kind === "mining_site" ? 0.025 : 0) + jitter * 0.01
      : base + 0.04 + i * 0.035 + jitter * 0.03;
    out.push({ kind, alt, e1, e2, period: skim ? period * 0.7 : period, phase });
  });
  return out;
}

/** Position of an orbiting platform in view space (globe radii), at fractional sim time t. */
export function slotPosition(p: Pick<WorldParams, "tilt" | "incline">, s: OrbitSlot, t: number, reduced: boolean): Vec3 {
  const a = s.phase + (reduced ? 0 : (TAU * t) / s.period);
  const c = Math.cos(a) * s.alt;
  const n = Math.sin(a) * s.alt;
  const body: Vec3 = [s.e1[0] * c + s.e2[0] * n, s.e1[1] * c + s.e2[1] * n, s.e1[2] * c + s.e2[2] * n];
  return apply(bodyToView(p, 0), body);
}

/** How one family looks this frame. */
export interface SiteLook {
  kind: InfraKind;
  level: number;
  maxLevel: number;
  /** Light output 0..1 after condition (flicker when degraded, 0 when offline). */
  intensity: number;
  degraded: boolean;
  offline: boolean;
  /** Progress 0..1 of the work in progress, or null. */
  project: number | null;
}

/** A deterministic, irregular blink for degraded equipment: mostly on, with brief drops. */
export function flicker(now: number, salt: number): number {
  const step = Math.floor(now / 95);
  const h = mulberry32((step * 2654435761) ^ (salt * 40503))();
  const h2 = mulberry32((Math.floor(now / 1700) * 97) ^ salt)();
  if (h2 < 0.35 && h < 0.55) return 0.12;
  return h < 0.18 ? 0.25 : 0.82 + h * 0.18;
}

/** Built (or being built) families, with how they read now. */
export function siteLooks(infra: readonly Infra[] | null, now: number, reduced: boolean, salt = 0): SiteLook[] {
  if (!infra) return [];
  const out: SiteLook[] = [];
  infra.forEach((f, i) => {
    if (f.level <= 0 && !f.project) return;
    const offline = f.condition === "offline";
    const degraded = f.condition === "degraded";
    let intensity = f.level > 0 ? 1 : 0;
    if (offline) intensity = 0;
    else if (degraded) intensity = reduced ? 0.5 : flicker(now, salt * 31 + i * 7 + 3);
    const project = f.project ? Math.max(0, Math.min(1, 1 - f.project.remaining_ticks / Math.max(1, f.project.total_ticks))) : null;
    out.push({ kind: f.kind, level: f.level, maxLevel: f.max_level, intensity, degraded, offline, project });
  });
  return out;
}

/** Angular radius of a site's footprint on the globe (radians), growing with level. */
export function siteRadius(kind: InfraKind, level: number): number {
  const l = Math.max(1, level);
  switch (kind) {
    case "energy_producer":
      return 0.07 + 0.03 * l;
    case "datacenter":
      return 0.06 + 0.025 * l;
    case "mining_site":
      return 0.07 + 0.025 * l;
    default:
      return 0.045 + 0.01 * l;
  }
}
