/**
 * Singular sites: the contract's `Site`, a one-off feature found on one or
 * two worlds per system.
 *
 *  - dormant array: a regular lattice of halls, dark until someone holds it.
 *    It is a pre-built level 3 datacenter, so its lattice matches a level 3
 *    datacenter grid line for line and the player's datacenter lights it.
 *  - deep vein: a long rose-tinted scar (rose is the rare-material colour).
 *  - tidal furnace: a hot band round the world whose glow follows output_pct.
 *
 * Naming: elsewhere in world/ "site" means where one family of the player's
 * industry (`Infra`) sits on or above a globe (sites.ts, siteScreenPosition).
 * This file always says "singular" for the contract's Site, to keep the two
 * apart.
 *
 * Pure. Placement comes from the world seed. Nothing shows unless the player
 * knows the world: the contract sends `site` only once surveyed or owned,
 * and an obscured world ignores one even if it arrives.
 */
import type { Owner, Site, SiteKind } from "../sim/contract";
import { mulberry32 } from "../lib/rng";
import { latLon, type Vec3 } from "./astro";
import type { WorldParams } from "./params";
import { angleBetween, familyScale, siteRadius, type GroundSite } from "./sites";

const TAU = Math.PI * 2;

export interface Singular {
  kind: SiteKind;
  /** Body space: the feature's centre (array, vein) or the pole of the band (furnace). */
  dir: Vec3;
  /** Angular radius of the footprint, radians (0 for the furnace: its band circles the world). */
  radius: number;
  /** Dormant array: lattice spacing, radians. */
  cell: number;
}

/** Index in the globe shader; 0 means none. */
export const SINGULAR_INDEX: Readonly<Record<SiteKind, number>> = {
  dormant_array: 1,
  deep_vein: 2,
  tidal_furnace: 3,
};

/** The dormant array is a pre-built datacenter at this level. */
export const ARRAY_LEVEL = 3;
/** Halls across the array's square footprint. */
const ARRAY_CELLS = 8;
/** Half the vein's length (radians): short enough to stay on the land raised under it. */
const VEIN_RADIUS = 0.28;

/**
 * The array's lattice spacing: two lines of a datacenter's grid at a level
 * (see siteMark in shaders.ts), so every lattice line lies on a grid line.
 */
export function latticeCell(p: Pick<WorldParams, "cls">, level = ARRAY_LEVEL): number {
  return (2 * siteRadius("datacenter", level) * familyScale(p.cls, "datacenter")) / (3 + 1.5 * level);
}

/**
 * Where a known singular site sits on this world, or null when there is
 * none, the world is not known, or the kind has no honest form on this class
 * (a gas giant has no ground for an array or a vein: seam, see below).
 */
export function singularOf(
  p: Pick<WorldParams, "seed" | "cls" | "known">,
  site: Site | null | undefined,
  ground: readonly GroundSite[],
): Singular | null {
  if (!p.known || !site) return null;
  const kind = site.kind;
  // SEAM: an array or vein on a gas giant would need an orbital or
  // atmospheric form; the rules do not place them there yet.
  if (p.cls === "giant" && kind !== "tidal_furnace") return null;
  const rng = mulberry32(p.seed ^ 0x5be0cd);
  if (kind === "tidal_furnace") {
    // near the equator: the band's pole leans a little off the spin axis
    // (on a gas giant it follows the cloud bands instead of cutting across them)
    const lean = rng();
    const a = p.cls === "giant" ? lean * 0.03 : 0.08 + lean * 0.3;
    const b = rng() * TAU;
    return { kind, dir: [Math.sin(a) * Math.cos(b), Math.cos(a), Math.sin(a) * Math.sin(b)], radius: 0, cell: 0 };
  }
  const cell = latticeCell(p);
  const radius = kind === "dormant_array" ? cell * ARRAY_CELLS * 0.5 : VEIN_RADIUS;
  // clear of the player's industry; the array takes the datacenter's place, so it ignores that one
  const avoid = ground.filter((g) => !(kind === "dormant_array" && g.kind === "datacenter")).map((g) => g.dir);
  let best: Vec3 = latLon(0, 0);
  let bestScore = -Infinity;
  for (let i = 0; i < 32; i++) {
    const dir = latLon((rng() * 2 - 1) * 0.62, rng() * TAU);
    const sep = avoid.length ? Math.min(...avoid.map((a) => angleBetween(a, dir))) : Math.PI;
    const score = Math.min(sep, radius + 0.5) + rng() * 0.05;
    if (score > bestScore) {
      bestScore = score;
      best = dir;
    }
  }
  return { kind, dir: best, radius, cell };
}

/** Tidal furnace glow 0..1 from its output (percent of nominal, about 50 to 150). */
export function furnaceGlow(site: Pick<Site, "output_pct"> | null | undefined): number {
  const pct = site?.output_pct;
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return 0.5;
  // a quiet furnace still smoulders, so the band stays recognisable
  return Math.max(0.15, Math.min(1, (pct - 40) / 120));
}

/**
 * Whose light the feature shows. A dormant array is dark until held: a
 * rival's array glows in the rival's colour; the player's is lit by the
 * player's own datacenter drawn on top of it (so the lattice adds no light
 * of its own), or in capacity blue if that datacenter is not in the frame.
 * A deep vein glows brighter once worked by anyone.
 */
export function singularLight(kind: SiteKind, owner: Owner | null, datacenterBuilt: boolean): { lit: number; colour: "owner" | "capacity" | null } {
  if (kind === "dormant_array") {
    if (owner === "rival") return { lit: 1, colour: "owner" };
    if (owner === "you") return datacenterBuilt ? { lit: 0, colour: null } : { lit: 1, colour: "capacity" };
    return { lit: 0, colour: null };
  }
  if (kind === "deep_vein") return { lit: owner ? 1 : 0, colour: null };
  return { lit: 0, colour: null };
}
