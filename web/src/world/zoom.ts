/**
 * The zoom law that turns the orrery into a world view without a cut.
 *
 * Up to `SYSTEM_ZOOM` the map behaves as it always has: bodies are icons that
 * grow gently with zoom. Past it, bodies outgrow their orbits (sizes rise
 * faster than distances), so a body reaches globe size at a zoom where its
 * orbit has become a long, nearly straight arc. Moons are tucked in towards
 * their parent on the way so the local system stays in view.
 *
 * Everything here is pure and in CSS pixels.
 */
import type { BodyKind } from "../sim/contract";

/** Furthest the free system camera zooms (as a multiple of the fitted scale). */
export const SYSTEM_ZOOM = 7;

/** Map icon radius in CSS px at zoom 1. */
export const BASE_RADIUS: Readonly<Record<BodyKind, number>> = {
  gas_giant: 11,
  habitable_planet: 8,
  ice_world: 7.5,
  barren_world: 6.4,
  volcanic_world: 6.4,
  moon: 3.6,
  asteroid_cluster: 7.5,
};

/** Globe diameter in the world view, as a fraction of the viewport height. */
export interface WorldFill {
  planet: number;
  giant: number;
  moon: number;
  rocks: number;
}

export const DEFAULT_FILL: WorldFill = { planet: 0.45, giant: 0.5, moon: 0.39, rocks: 0.36 };

/** The globe never takes more than this share of the free width. */
const MAX_FREE_SHARE = 0.84;

/** Moons sit further from their planets on the map than in orbital units. */
export const MOON_SPREAD = 2.0;

/** Globe rendering fades in over this range of drawn radius (CSS px). */
export const GLOBE_FROM = 30;
export const GLOBE_TO = 50;

export interface ViewSize {
  /** Viewport height, CSS px. */
  viewH: number;
  /** Width of the free area between the panels, CSS px. */
  freeW: number;
  fill?: WorldFill;
}

/** How fast each class outgrows its orbit past SYSTEM_ZOOM. Moons grow slower so they stay small beside their planet. */
function growth(kind: BodyKind): number {
  return kind === "moon" ? 1.1 : 1.4;
}

function fillFor(kind: BodyKind, fill: WorldFill): number {
  if (kind === "gas_giant") return fill.giant;
  if (kind === "moon") return fill.moon;
  if (kind === "asteroid_cluster") return fill.rocks;
  return fill.planet;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (x: number) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

/** Multiplier on the base radius at a given camera zoom. */
export function sizeFactor(kind: BodyKind, zoom: number): number {
  const sys = clamp(Math.pow(Math.min(zoom, SYSTEM_ZOOM), 0.45), 0.8, 2.6);
  if (zoom <= SYSTEM_ZOOM) return sys;
  return sys * Math.pow(zoom / SYSTEM_ZOOM, growth(kind));
}

/** Drawn radius of a body (CSS px) at a camera zoom. */
export function bodyRadius(kind: BodyKind, zoom: number): number {
  return BASE_RADIUS[kind] * sizeFactor(kind, zoom);
}

/** Radius (CSS px) the body's globe has in its own world view. */
export function worldRadius(kind: BodyKind, view: ViewSize): number {
  const fill = fillFor(kind, view.fill ?? DEFAULT_FILL);
  const byHeight = (fill * view.viewH) / 2;
  const byWidth = (MAX_FREE_SHARE * Math.max(1, view.freeW)) / 2;
  return Math.max(1, Math.min(byHeight, byWidth));
}

/** Camera zoom at which this body is drawn at its world-view radius. */
export function worldZoom(kind: BodyKind, view: ViewSize): number {
  const target = worldRadius(kind, view);
  const atSystem = bodyRadius(kind, SYSTEM_ZOOM);
  if (target <= atSystem * 1.05) return SYSTEM_ZOOM * 1.05;
  return SYSTEM_ZOOM * Math.pow(target / atSystem, 1 / growth(kind));
}

/** 0 = map icon, 1 = full globe, from the drawn radius. */
export function globeness(r: number): number {
  return smooth((r - GLOBE_FROM) / (GLOBE_TO - GLOBE_FROM));
}

export interface MoonPlacement {
  zoom: number;
  /** Camera scale, CSS px per (projected) orbital unit. */
  scale: number;
  kind: BodyKind;
  parentKind: BodyKind;
  /** Moon orbit radius in orbital units. */
  orbitRadius: number;
  /** 0 for the innermost moon of its parent, 1 for the next, ... */
  rank: number;
  view: ViewSize;
}

/**
 * Screen distance (CSS px) from a planet's centre to its moon. In the system
 * view this is the map's old rule (spread orbits, never touching the planet).
 * Approaching the planet's world view it eases, in log space, to a compact
 * layout measured in globe radii so the moons stay on screen.
 */
export function moonDistance(m: MoonPlacement): number {
  const parentR = bodyRadius(m.parentKind, m.zoom);
  const sys = Math.max(m.orbitRadius * MOON_SPREAD * m.scale, parentR + 8 + m.rank * 7);
  if (m.zoom <= SYSTEM_ZOOM) return sys;
  const moonR = bodyRadius(m.kind, m.zoom);
  const world = parentR + moonR * (1.9 + 1.1 * m.rank);
  const zw = Math.max(worldZoom(m.parentKind, m.view), SYSTEM_ZOOM * 1.01);
  const u = smooth(Math.log(m.zoom / SYSTEM_ZOOM) / Math.log(zw / SYSTEM_ZOOM));
  const d = Math.exp(Math.log(sys) * (1 - u) + Math.log(world) * u);
  return Math.max(d, parentR + moonR + 4);
}
