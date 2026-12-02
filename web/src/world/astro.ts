/**
 * Where the light comes from and which way the world is turned. Pure.
 *
 * View space: x right, y up, z towards the viewer, unit globe radius.
 * Body space: y is the spin axis (north), the equator is the xz plane.
 */
import type { Vec } from "../lib/orbit";
import type { WorldParams } from "./params";

export type Vec3 = [number, number, number];
/** Row-major 3x3: out = M * v. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

const TAU = Math.PI * 2;

/** How far the light leans towards the viewer: a top-down orrery would be exactly half lit; a little lean reads better. */
export const LIGHT_LEAN = 0.16;

/**
 * Light direction in view space for a body at screen point `at`, lit by the
 * star at screen point `star` (both CSS px, y down).
 */
export function lightVector(at: Vec, star: Vec, lean = LIGHT_LEAN): Vec3 {
  let dx = star.x - at.x;
  let dy = -(star.y - at.y);
  const d = Math.hypot(dx, dy);
  if (d < 1e-6) return [0, 0, 1];
  dx /= d;
  dy /= d;
  const k = Math.sqrt(1 - lean * lean);
  return [dx * k, dy * k, lean];
}

/**
 * Rotation about the spin axis, radians, from fractional sim time. A turn
 * takes `spinPeriod` ticks, so it runs faster at higher game speed and stops
 * when the game is paused. Reduced motion holds the world still.
 */
export function spinAngle(p: Pick<WorldParams, "spinPeriod" | "spinPhase">, t: number, reduced: boolean): number {
  if (reduced) return p.spinPhase;
  const a = p.spinPhase + (TAU * t) / p.spinPeriod;
  return ((a % TAU) + TAU) % TAU;
}

export function mul(a: Mat3, b: Mat3): Mat3 {
  const o = new Array<number>(9) as Mat3;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      o[r * 3 + c] = a[r * 3]! * b[c]! + a[r * 3 + 1]! * b[3 + c]! + a[r * 3 + 2]! * b[6 + c]!;
    }
  }
  return o;
}

export function transpose(m: Mat3): Mat3 {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

export function apply(m: Mat3, v: Vec3): Vec3 {
  return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
}

function rotX(a: number): Mat3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [1, 0, 0, 0, c, -s, 0, s, c];
}

function rotY(a: number): Mat3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [c, 0, s, 0, 1, 0, -s, 0, c];
}

function rotZ(a: number): Mat3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}

/** Rotation about an arbitrary unit axis. */
export function axisAngle(axis: Vec3, a: number): Mat3 {
  const [x, y, z] = axis;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const t = 1 - c;
  return [
    t * x * x + c,
    t * x * y - s * z,
    t * x * z + s * y,
    t * x * y + s * z,
    t * y * y + c,
    t * y * z - s * x,
    t * x * z - s * y,
    t * y * z + s * x,
    t * z * z + c,
  ];
}

/**
 * Body space to view space for a given spin: lean the axis (tilt), tip the
 * north pole towards the viewer (incline), then turn about the axis.
 * Positive spin carries surface features from left to right across the face.
 */
export function bodyToView(p: Pick<WorldParams, "tilt" | "incline">, spin: number): Mat3 {
  return mul(rotZ(-p.tilt), mul(rotX(p.incline), rotY(spin)));
}

/** The spin axis (body north) in view space. */
export function northInView(p: Pick<WorldParams, "tilt" | "incline">): Vec3 {
  return apply(bodyToView(p, 0), [0, 1, 0]);
}

/** Unit vector in body space for a latitude and longitude (radians). */
export function latLon(lat: number, lon: number): Vec3 {
  const c = Math.cos(lat);
  return [c * Math.cos(lon), Math.sin(lat), c * Math.sin(lon)];
}

/** Screen position (CSS px, y down) of a view-space point on or near a globe of radius r centred at (cx, cy). */
export function toScreen(v: Vec3, cx: number, cy: number, r: number): { x: number; y: number; z: number } {
  return { x: cx + v[0] * r, y: cy - v[1] * r, z: v[2] };
}
