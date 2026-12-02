import { clamp, easeInOutCubic, type Vec } from "../lib/orbit";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * A camera move that keeps one world point (the anchor) gliding in a straight
 * line across the screen while the scale eases geometrically. Zooming into a
 * body anchored on that body never throws it off screen, whatever the zoom
 * ratio. A far move instead follows the optimal zoom-and-pan path (rise
 * out, cross, come back down) so it reads as up-and-over.
 */
export interface Flight {
  /** World point of the anchor at a camera scale (moons are laid out in screen space, so this depends on scale). */
  anchor: (scale: number) => Vec;
  /** Screen offset from the focus where the anchor should end, given the end scale. */
  endOffset: (scale: number) => Vec;
  endScale: () => number;
  dur: number;
  /**
   * A far move (the target well off screen): rise out and come back down
   * along the optimal zoom-and-pan path instead of gliding at one scale.
   */
  far?: boolean;
  /** Called once when the move completes (not when it is interrupted). */
  done?: () => void;
}

/**
 * The smooth zoom-and-pan path of van Wijk and Nuij ("Smooth and efficient
 * zooming and panning", 2003): from centre c0 seeing w0 world units across to
 * c1 seeing w1, at t in [0, 1]. It zooms out just enough for the move to stay
 * legible, then back in.
 */
export function zoomPath(c0: Vec, w0: number, c1: Vec, w1: number, t: number): { x: number; y: number; w: number } {
  const dx = c1.x - c0.x;
  const dy = c1.y - c0.y;
  const u1 = Math.hypot(dx, dy);
  const rho = 1.42;
  const r2 = rho * rho;
  if (u1 < 1e-6 * Math.max(w0, w1)) {
    return { x: c0.x + dx * t, y: c0.y + dy * t, w: w0 * Math.pow(w1 / w0, t) };
  }
  const b0 = (w1 * w1 - w0 * w0 + r2 * r2 * u1 * u1) / (2 * w0 * r2 * u1);
  const b1 = (w1 * w1 - w0 * w0 - r2 * r2 * u1 * u1) / (2 * w1 * r2 * u1);
  const q0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0);
  const q1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
  const s = (t * (q1 - q0)) / rho;
  const u = (w0 / r2) * (Math.cosh(q0) * Math.tanh(rho * s + q0) - Math.sinh(q0));
  const w = (w0 * Math.cosh(q0)) / Math.cosh(rho * s + q0);
  return { x: c0.x + (dx * u) / u1, y: c0.y + (dy * u) / u1, w };
}

/**
 * Map camera. World units are the radially projected orbital units the map
 * draws in; `scale` is CSS pixels per world unit. The world point (cx, cy)
 * appears at the screen point `focus`, the centre of the area not covered by
 * panels.
 */
export class Camera {
  cx = 0;
  cy = 0;
  scale = 0.3;
  fitScale = 0.3;
  focus: Vec = { x: 0, y: 0 };
  viewport: Rect = { x: 0, y: 0, w: 1, h: 1 };
  free: Rect = { x: 0, y: 0, w: 1, h: 1 };
  worldRadius = 1000;

  minZoom = 0.75;
  maxZoom = 7;

  /**
   * Follow a moving world point: after any flight, the camera keeps the
   * anchor at the focus plus `lockOffset` (screen px) at `lockScale()`.
   */
  lock: { anchor: (scale: number) => Vec; scale: () => number } | null = null;
  lockOffset: Vec = { x: 0, y: 0 };

  private anim: {
    from: { cx: number; cy: number; scale: number };
    to: () => { cx: number; cy: number; scale: number };
    start: number;
    dur: number;
  } | null = null;

  private flight: (Flight & { start: number; s0: number; o0: Vec; c0: Vec }) | null = null;

  get zoom(): number {
    return this.scale / this.fitScale;
  }

  toScreen(wx: number, wy: number): Vec {
    return { x: this.focus.x + (wx - this.cx) * this.scale, y: this.focus.y + (wy - this.cy) * this.scale };
  }

  toWorld(sx: number, sy: number): Vec {
    return { x: this.cx + (sx - this.focus.x) / this.scale, y: this.cy + (sy - this.focus.y) / this.scale };
  }

  /** Fit the system into `free`, letting the outer orbits run a little under the panels. */
  fit(viewport: Rect, free: Rect, worldRadius: number): void {
    this.viewport = viewport;
    this.free = free;
    this.worldRadius = worldRadius;
    this.focus = { x: free.x + free.w / 2, y: free.y + free.h / 2 };
    const half = Math.min((free.h - 40) / 2, free.w / 2 + 150);
    this.fitScale = Math.max(0.02, half / worldRadius);
  }

  /** Recentre on the star at the fitted zoom. */
  reset(): void {
    this.stop();
    this.lock = null;
    this.cx = 0;
    this.cy = 0;
    this.scale = this.fitScale;
  }

  /** Cancel any move in progress (the user has taken over). */
  stop(): void {
    this.anim = null;
    this.flight = null;
  }

  /**
   * Zoom about a screen point. Past the system limit the camera may only zoom
   * out (it gets there only by flying into a world).
   */
  zoomAt(sx: number, sy: number, factor: number): void {
    this.stop();
    const before = this.toWorld(sx, sy);
    const hi = Math.max(this.fitScale * this.maxZoom, this.scale);
    this.scale = clamp(this.scale * factor, this.fitScale * this.minZoom, hi);
    const after = this.toWorld(sx, sy);
    this.cx += before.x - after.x;
    this.cy += before.y - after.y;
    this.clampCentre();
  }

  pan(dx: number, dy: number): void {
    this.stop();
    if (this.lock) {
      const lim = Math.min(this.viewport.w, this.viewport.h) * 0.4;
      const ox = clamp(this.lockOffset.x + dx, -lim, lim);
      const oy = clamp(this.lockOffset.y + dy, -lim, lim);
      this.lockOffset = { x: ox, y: oy };
      return;
    }
    this.cx -= dx / this.scale;
    this.cy -= dy / this.scale;
    this.clampCentre();
  }

  clampCentre(): void {
    const lim = this.worldRadius * 1.05;
    const r = Math.hypot(this.cx, this.cy);
    if (r > lim) {
      this.cx *= lim / r;
      this.cy *= lim / r;
    }
  }

  /** Ease towards a (possibly moving) target. */
  flyTo(target: () => { cx: number; cy: number; scale?: number }, dur = 700): void {
    this.flight = null;
    const from = { cx: this.cx, cy: this.cy, scale: this.scale };
    this.anim = {
      from,
      to: () => {
        const t = target();
        return { cx: t.cx, cy: t.cy, scale: t.scale ?? from.scale };
      },
      start: performance.now(),
      dur: Math.max(1, dur),
    };
  }

  flyHome(dur = 700): void {
    this.flyTo(() => ({ cx: 0, cy: 0, scale: this.fitScale }), dur);
  }

  /** Start an anchored move (see Flight). */
  fly(f: Flight, now = performance.now()): void {
    this.anim = null;
    const s0 = this.scale;
    const a = f.anchor(s0);
    const o0 = { x: (a.x - this.cx) * s0, y: (a.y - this.cy) * s0 };
    this.flight = { ...f, dur: Math.max(1, f.dur), start: now, s0, o0, c0: { x: this.cx, y: this.cy } };
  }

  get animating(): boolean {
    return this.anim !== null || this.flight !== null;
  }

  /** Progress 0..1 of the anchored flight in progress, or null. */
  flightProgress(now: number): number | null {
    const f = this.flight;
    return f ? clamp((now - f.start) / f.dur, 0, 1) : null;
  }

  /** Advance any move, then hold the lock. Call once per animation frame. */
  update(now: number): void {
    const a = this.anim;
    if (a) {
      const p = Math.min(1, (now - a.start) / a.dur);
      const e = easeInOutCubic(p);
      const to = a.to();
      this.cx = a.from.cx + (to.cx - a.from.cx) * e;
      this.cy = a.from.cy + (to.cy - a.from.cy) * e;
      // zoom eases geometrically so it feels even
      this.scale = a.from.scale * Math.pow(to.scale / a.from.scale, e);
      if (p >= 1) this.anim = null;
    }
    const f = this.flight;
    if (f) {
      const p = Math.min(1, (now - f.start) / f.dur);
      const e = easeInOutCubic(p);
      const s1 = f.endScale();
      const o1 = f.endOffset(s1);
      if (f.far) {
        // the end point is re-read each frame, so a target that moves is still met exactly
        const a1 = f.anchor(s1);
        const c1 = { x: a1.x - o1.x / s1, y: a1.y - o1.y / s1 };
        // measured against the shorter side of the open view, so both ends stay on screen midway
        const span = Math.min(this.free.w, this.viewport.h) * 0.55;
        const v = zoomPath(f.c0, span / f.s0, c1, span / s1, e);
        this.cx = v.x;
        this.cy = v.y;
        this.scale = span / v.w;
      } else {
        this.scale = Math.exp(Math.log(f.s0) + (Math.log(s1) - Math.log(f.s0)) * e);
        const ox = f.o0.x + (o1.x - f.o0.x) * e;
        const oy = f.o0.y + (o1.y - f.o0.y) * e;
        const w = f.anchor(this.scale);
        this.cx = w.x - ox / this.scale;
        this.cy = w.y - oy / this.scale;
      }
      if (p >= 1) {
        this.flight = null;
        f.done?.();
      }
    }
    if (!this.animating && this.lock) {
      this.scale = this.lock.scale();
      const w = this.lock.anchor(this.scale);
      this.cx = w.x - this.lockOffset.x / this.scale;
      this.cy = w.y - this.lockOffset.y / this.scale;
    }
  }
}
