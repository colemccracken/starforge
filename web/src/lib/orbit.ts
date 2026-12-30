import type { Body, Orbit } from "../sim/contract";

export interface Vec {
  x: number;
  y: number;
}

const FULL_MDEG = 360000;

/** Orbit angle in radians at (possibly fractional) tick `t`, per the contract formula. */
export function orbitAngle(orbit: Orbit, t: number): number {
  let mdeg = orbit.phase_mdeg;
  if (orbit.period_ticks !== 0) {
    mdeg += (FULL_MDEG * t) / orbit.period_ticks;
  }
  mdeg = ((mdeg % FULL_MDEG) + FULL_MDEG) % FULL_MDEG;
  return (mdeg / 1000) * (Math.PI / 180);
}

/** Position relative to the orbit's parent, in orbital units. */
export function orbitOffset(orbit: Orbit, t: number): Vec {
  const a = orbitAngle(orbit, t);
  return { x: orbit.radius * Math.cos(a), y: orbit.radius * Math.sin(a) };
}

export type BodyIndex = ReadonlyMap<number, Body>;

export function indexBodies(bodies: readonly Body[]): Map<number, Body> {
  const m = new Map<number, Body>();
  for (const b of bodies) m.set(b.id, b);
  return m;
}

/** Absolute position (star at the origin) in orbital units. */
export function absolutePosition(index: BodyIndex, id: number, t: number, depth = 0): Vec {
  const body = index.get(id);
  if (!body) return { x: 0, y: 0 };
  const off = orbitOffset(body.orbit, t);
  if (body.orbit.parent === null || depth > 8) return off;
  const p = absolutePosition(index, body.orbit.parent, t, depth + 1);
  return { x: p.x + off.x, y: p.y + off.y };
}

/** The star orbit (the body itself, or the parent it ultimately circles). */
export function rootBody(index: BodyIndex, id: number): Body | undefined {
  let b = index.get(id);
  let guard = 0;
  while (b && b.orbit.parent !== null && guard++ < 8) b = index.get(b.orbit.parent);
  return b;
}

/**
 * Radial display projection. Real orbital radii crowd the inner system, so the
 * map shows r' = R * (r / R)^k. Circles stay circles and angles are preserved.
 */
export function projectRadial(v: Vec, outer: number, k: number): Vec {
  const r = Math.hypot(v.x, v.y);
  if (r === 0 || outer <= 0) return { x: 0, y: 0 };
  const g = outer * Math.pow(r / outer, k);
  const s = g / r;
  return { x: v.x * s, y: v.y * s };
}

export function projectRadius(r: number, outer: number, k: number): number {
  if (r <= 0 || outer <= 0) return 0;
  return outer * Math.pow(r / outer, k);
}

/** Point on a quadratic Bezier. */
export function bezier(a: Vec, c: Vec, b: Vec, t: number): Vec {
  const u = 1 - t;
  return {
    x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
    y: u * u * a.y + 2 * u * t * c.y + t * t * b.y,
  };
}

/**
 * Control point for a transfer arc from a to b that bows away from `away`
 * (normally the star), so paths read as trajectories rather than rulers.
 */
export function transferControl(a: Vec, b: Vec, away: Vec, bow = 0.22): Vec {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  let nx = -dy / len;
  let ny = dx / len;
  // pick the normal pointing away from `away`
  if ((mx - away.x) * nx + (my - away.y) * ny < 0) {
    nx = -nx;
    ny = -ny;
  }
  return { x: mx + nx * len * bow, y: my + ny * len * bow };
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Smooth ease for animation progress in [0, 1]. */
export function easeOutCubic(t: number): number {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

export function easeInOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/** Tangential velocity in the star's frame, including the motion of a moon's parent. */
function velocity(index: BodyIndex, id: number, t: number, depth = 0): Vec {
  const body = index.get(id);
  if (!body || depth > 8) return { x: 0, y: 0 };
  const { orbit } = body;
  const r = orbitOffset(orbit, t);
  const w = orbit.period_ticks ? 2 * Math.PI / orbit.period_ticks : 0;
  const parent = orbit.parent === null ? { x: 0, y: 0 } : velocity(index, orbit.parent, t, depth + 1);
  return { x: parent.x - w * r.y, y: parent.y + w * r.x };
}

/** The engine picks the intercept tick. Evaluate its burns at fractional times
 * using the same endpoint constraints as starforge_core::flight::position. */
export function orbitalTransfer(index: BodyIndex, origin: number, target: number, depart: number, arrive: number, flyby: boolean) {
  const a = absolutePosition(index, origin, depart);
  const b = absolutePosition(index, target, arrive);
  const v = velocity(index, origin, depart);
  const w = velocity(index, target, arrive);
  const span = arrive - depart;
  const axis = (start: number, end: number, initial: number, final: number) => {
    const drift = initial * span;
    const change = (final - initial) * span;
    const bend = 4 * (end - start - drift) - 2 * change;
    if (flyby) return (p: number) => start + drift * p + (end - start - drift) * p * p;
    return (p: number) => p <= 0.5
      ? start + drift * p + (change + bend) * p * p / 2
      : end - final * span * (1 - p) + (change - bend) * (1 - p) ** 2 / 2;
  };
  const x = axis(a.x, b.x, v.x, w.x);
  const y = axis(a.y, b.y, v.y, w.y);
  return (p: number): Vec => ({ x: x(p), y: y(p) });
}
