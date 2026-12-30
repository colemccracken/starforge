import type { Body } from "../sim/contract";
import { orbitalTransfer, orbitAngle, projectRadial, projectRadius, type Vec } from "../lib/orbit";
import { bodyRadius, moonDistance as moonDistanceAt, type ViewSize } from "../world/zoom";
import type { Rect } from "./camera";

/** Radial compression exponent for the display projection (see projectRadial). */
export const RADIAL_K = 0.62;

/** What the projector needs to know about the camera. */
export interface ViewScale {
  /** CSS px per projected orbital unit. */
  scale: number;
  fitScale: number;
  viewport: Rect;
  free: Rect;
}

export interface Placed {
  body: Body;
  x: number;
  y: number;
  r: number;
  /** Moons: the parent's screen centre and the moon's screen orbit radius. */
  moonOrbit: { x: number; y: number; r: number } | null;
}

export function viewSize(v: ViewScale): ViewSize {
  return { viewH: v.viewport.h, freeW: v.free.w };
}

/**
 * Turns orbits into screen positions for one moment. Star orbits use the
 * radial projection; moons are placed in screen space around their parent so
 * they never sit on top of it, whatever the zoom. Past the system zoom,
 * bodies grow faster than their orbits (see world/zoom.ts) until the selected
 * one fills the view as a globe.
 */
export class Projector {
  outer = 1000;
  private index = new Map<number, Body>();
  private moonRank = new Map<number, number>();

  setBodies(bodies: readonly Body[]): void {
    this.index.clear();
    let outer = 0;
    const moonsByParent = new Map<number, Body[]>();
    for (const b of bodies) {
      this.index.set(b.id, b);
      if (b.orbit.parent === null) outer = Math.max(outer, b.orbit.radius);
      else {
        const list = moonsByParent.get(b.orbit.parent) ?? [];
        list.push(b);
        moonsByParent.set(b.orbit.parent, list);
      }
    }
    this.outer = Math.max(outer, 400);
    this.moonRank.clear();
    for (const list of moonsByParent.values()) {
      list.sort((a, b) => a.orbit.radius - b.orbit.radius);
      list.forEach((m, i) => this.moonRank.set(m.id, i));
    }
  }

  get(id: number): Body | undefined {
    return this.index.get(id);
  }

  /** Projected world position of a star-orbiting body. */
  world(body: Body, t: number): Vec {
    const a = orbitAngle(body.orbit, t);
    return projectRadial({ x: body.orbit.radius * Math.cos(a), y: body.orbit.radius * Math.sin(a) }, this.outer, RADIAL_K);
  }

  /** Projected world radius of a star orbit. */
  orbitRadius(radius: number): number {
    return projectRadius(radius, this.outer, RADIAL_K);
  }

  drawRadius(body: Body, v: ViewScale): number {
    return bodyRadius(body.kind, v.scale / v.fitScale);
  }

  moonDistance(moon: Body, v: ViewScale): number {
    const parent = moon.orbit.parent === null ? undefined : this.index.get(moon.orbit.parent);
    return moonDistanceAt({
      zoom: v.scale / v.fitScale,
      scale: v.scale,
      kind: moon.kind,
      parentKind: parent?.kind ?? "habitable_planet",
      orbitRadius: moon.orbit.radius,
      rank: this.moonRank.get(moon.id) ?? 0,
      view: viewSize(v),
    });
  }

  /**
   * The world point that, put at the camera's focus, centres this body on
   * screen at camera scale `v.scale`. For moons this depends on the scale,
   * because they are laid out in screen space around their parent.
   */
  anchor(id: number, t: number, v: ViewScale, depth = 0): Vec {
    const b = this.index.get(id);
    if (!b) return { x: 0, y: 0 };
    if (b.orbit.parent === null || depth > 6) return this.world(b, t);
    const p = this.anchor(b.orbit.parent, t, v, depth + 1);
    const d = this.moonDistance(b, v) / v.scale;
    const a = orbitAngle(b.orbit, t);
    return { x: p.x + d * Math.cos(a), y: p.y + d * Math.sin(a) };
  }

  screen(id: number, t: number, cam: ViewScale & { toScreen(wx: number, wy: number): Vec }): Vec {
    const w = this.anchor(id, t, cam);
    return cam.toScreen(w.x, w.y);
  }

  /** Project the physical path first. Blend in the map's extra moon spacing
   * at the endpoints so a route docks at the visible moon at every zoom. */
  transfer(origin: number, target: number, depart: number, arrive: number, flyby: boolean,
    cam: ViewScale & { toScreen(wx: number, wy: number): Vec }) {
    const route = orbitalTransfer(this.index, origin, target, depart, arrive, flyby);
    const projected = (p: number) => projectRadial(route(p), this.outer, RADIAL_K);
    const offset = (id: number, tick: number, p: number) => {
      const visible = this.anchor(id, tick, cam);
      const real = projected(p);
      return { x: visible.x - real.x, y: visible.y - real.y };
    };
    const a = offset(origin, depart, 0);
    const b = offset(target, arrive, 1);
    return (p: number) => {
      const q = projected(p);
      const f = flyby || p <= 0.5 ? p * p * (flyby ? 1 : 2) : 1 - 2 * (1 - p) ** 2;
      return cam.toScreen(q.x + a.x * (1 - f) + b.x * f, q.y + a.y * (1 - f) + b.y * f);
    };
  }

  place(bodies: readonly Body[], t: number, cam: ViewScale & { toScreen(wx: number, wy: number): Vec }): Placed[] {
    const out: Placed[] = [];
    for (const b of bodies) {
      const s = this.screen(b.id, t, cam);
      let moonOrbit: Placed["moonOrbit"] = null;
      if (b.orbit.parent !== null) {
        const p = this.screen(b.orbit.parent, t, cam);
        moonOrbit = { x: p.x, y: p.y, r: this.moonDistance(b, cam) };
      }
      out.push({ body: b, x: s.x, y: s.y, r: this.drawRadius(b, cam), moonOrbit });
    }
    return out;
  }
}

/** Nearest body under a screen point, with a forgiving hit radius. */
export function hitTest(placed: readonly Placed[], x: number, y: number): Placed | null {
  let best: Placed | null = null;
  let bestD = Infinity;
  for (const p of placed) {
    const d = Math.hypot(p.x - x, p.y - y);
    const reach = Math.max(p.r + 7, 13);
    if (d <= reach && d - p.r * 0.5 < bestD) {
      best = p;
      bestD = d - p.r * 0.5;
    }
  }
  return best;
}

/** Nearest body to a screen point within `reach` px of its edge (for zooming into a body). */
export function nearest(placed: readonly Placed[], x: number, y: number, reach: number): Placed | null {
  let best: Placed | null = null;
  let bestD = Infinity;
  for (const p of placed) {
    const d = Math.hypot(p.x - x, p.y - y) - p.r;
    if (d <= reach && d < bestD) {
      best = p;
      bestD = d;
    }
  }
  return best;
}
