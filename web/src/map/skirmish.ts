/**
 * What a skirmish adds to the orrery: sensor coverage, the rival's craft and
 * your hostile ones, the ripple that marks a rival training run. Pure canvas
 * helpers; the renderer decides when to call them. Everything drawn here is
 * read from the frame (sensor_radius, transit owner and kind, relay state).
 */
import type { Body, Forces, Frame, Transit } from "../sim/contract";
import { absolutePosition, clamp, easeOutCubic, indexBodies, projectRadial, type Vec } from "../lib/orbit";
import { fmtEta } from "../lib/format";
import { RADIAL_K } from "./layout";
import { rgba, type Palette } from "./palette";
import type { OwnerColours } from "../world/palette";

type Ctx = CanvasRenderingContext2D;
const TAU = Math.PI * 2;

export interface ScreenMap {
  outer: number;
  toScreen(wx: number, wy: number): Vec;
}

interface Circle {
  c: Vec;
  r: number;
}

/** Sensor circles in real orbital space: one per world that reports a radius. */
export function sensorCircles(frame: Frame, t: number): Circle[] {
  const index = indexBodies(frame.bodies);
  const out: Circle[] = [];
  for (const b of frame.bodies) {
    if (!b.sensor_radius || b.sensor_radius <= 0) continue;
    out.push({ c: absolutePosition(index, b.id, t), r: b.sensor_radius });
  }
  return out;
}

/** Is a real-space point inside any sensor circle? (Display only; the sim decides what is seen.) */
export function covered(circles: readonly Circle[], p: Vec, except = -1): boolean {
  for (let i = 0; i < circles.length; i++) {
    if (i === except) continue;
    const c = circles[i]!;
    if (Math.hypot(p.x - c.c.x, p.y - c.c.y) < c.r - 0.5) return true;
  }
  return false;
}

/**
 * Coverage as the union of the circles: a very faint wash, and a fine dotted
 * edge only where an edge is not inside another circle. Circles are sampled
 * in real space and projected, so they bend with the map's radial projection.
 */
export function drawSensors(ctx: Ctx, frame: Frame, t: number, view: ScreenMap, colour: string, alpha: number): void {
  const circles = sensorCircles(frame, t);
  if (!circles.length || alpha <= 0.01) return;
  const N = 144;
  const ring = (c: Circle) => {
    const pts: Array<{ real: Vec; s: Vec }> = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * TAU;
      const real = { x: c.c.x + c.r * Math.cos(a), y: c.c.y + c.r * Math.sin(a) };
      const w = projectRadial(real, view.outer, RADIAL_K);
      pts.push({ real, s: view.toScreen(w.x, w.y) });
    }
    return pts;
  };
  const rings = circles.map(ring);
  ctx.save();
  // the wash: every circle in one path, same winding, so overlaps fill once
  ctx.beginPath();
  for (const pts of rings) {
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.s.x, p.s.y) : ctx.lineTo(p.s.x, p.s.y)));
    ctx.closePath();
  }
  ctx.fillStyle = rgba(colour, 0.028 * alpha);
  ctx.fill("nonzero");
  // the edge
  ctx.strokeStyle = rgba(colour, 0.26 * alpha);
  ctx.lineWidth = 1;
  ctx.setLineDash([1, 4]);
  rings.forEach((pts, i) => {
    let open = false;
    ctx.beginPath();
    for (let k = 0; k <= N; k++) {
      const p = pts[k % N]!;
      const inside = covered(circles, p.real, i);
      if (inside) {
        open = false;
        continue;
      }
      if (!open) {
        ctx.moveTo(p.s.x, p.s.y);
        open = true;
      } else ctx.lineTo(p.s.x, p.s.y);
    }
    ctx.stroke();
  });
  ctx.restore();
}

export interface TransitLook {
  /** Craft and route colour: the owner's, or the hostile red for your raids and assaults. */
  col: string;
  /** Tag colour: alert when the rival is coming for one of your worlds. */
  tag: string;
  label: string;
  /** The rival is coming for one of your worlds. */
  threat: boolean;
  theirs: boolean;
}

const WORD: Record<Transit["kind"], string> = {
  survey: "PROBE",
  claim: "COLONY",
  pacify: "PACIFY",
  raid: "RAID",
  assault: "ASSAULT",
  fleet: "FLEET",
};

/** A fleet's manifest as a tag: warships · ground forces, or nothing when the sensors cannot read it. */
export function forcesTag(f: Forces | null): string {
  if (!f || !Number.isFinite(f.ships) || !Number.isFinite(f.troops)) return "";
  return ` ${f.ships}\u00b7${f.troops}`;
}

export function transitLook(tr: Transit, frame: Frame, pal: Palette, owners: OwnerColours, t: number): TransitLook {
  const theirs = tr.owner === "rival";
  const dest = frame.bodies.find((b) => b.id === tr.destination);
  const fleetAttack = tr.kind === "fleet" && !!dest?.owner && dest.owner !== tr.owner;
  const hostile = tr.kind === "raid" || tr.kind === "assault" || fleetAttack;
  // a rival probe surveying your world is watched, not feared: only raids, assaults and attacking fleets threaten
  const threat = theirs && hostile && (dest?.owner === "you" || (!dest?.owner && dest?.intel === "owned"));
  const col = theirs ? owners.rival : hostile ? pal.alert : tr.kind === "claim" || tr.kind === "fleet" ? owners.you : pal.ivory1;
  const eta = fmtEta(Math.max(0, tr.arrive_tick - t));
  const label = `${theirs ? "RIVAL " : ""}${WORD[tr.kind]}${tr.kind === "fleet" ? forcesTag(tr.forces) : ""}  ${eta}`;
  return { col, tag: threat ? pal.alert : col, label, threat, theirs };
}

/** The craft, drawn at the origin pointing along +x. Each kind has its own silhouette. */
export function craftPath(ctx: Ctx, kind: Transit["kind"]): void {
  ctx.beginPath();
  switch (kind) {
    case "claim":
      ctx.moveTo(6, 0);
      ctx.lineTo(0, -4);
      ctx.lineTo(-6, 0);
      ctx.lineTo(0, 4);
      ctx.closePath();
      return;
    case "pacify":
      ctx.arc(0, 0, 3.6, 0, TAU);
      return;
    case "raid":
      // a narrow dart with a notched tail
      ctx.moveTo(7, 0);
      ctx.lineTo(-4, -3.2);
      ctx.lineTo(-1.5, 0);
      ctx.lineTo(-4, 3.2);
      ctx.closePath();
      return;
    case "assault":
      // a broad head with a bar behind it: heavier than anything else in the sky
      ctx.moveTo(7.5, 0);
      ctx.lineTo(-2.5, -5.5);
      ctx.lineTo(-2.5, 5.5);
      ctx.closePath();
      ctx.rect(-6.5, -4.5, 2, 9);
      return;
    case "fleet":
      // three darts in a V: a formation, not a single craft
      for (const [x, y] of [
        [8, 0],
        [0, -5.5],
        [0, 5.5],
      ] as const) {
        ctx.moveTo(x + 4.5, y);
        ctx.lineTo(x - 3, y - 3);
        ctx.lineTo(x - 1.2, y);
        ctx.lineTo(x - 3, y + 3);
        ctx.closePath();
      }
      return;
    default:
      ctx.moveTo(6, 0);
      ctx.lineTo(-4, -4);
      ctx.lineTo(-2, 0);
      ctx.lineTo(-4, 4);
      ctx.closePath();
  }
}

/** A threat on one of your worlds: a solid ring at the intercept that beats slowly. */
export function drawThreatRing(ctx: Ctx, at: Vec, r: number, colour: string, now: number, reduced: boolean): void {
  const beat = reduced ? 0 : 0.5 + 0.5 * Math.sin(now / 420);
  ctx.save();
  ctx.strokeStyle = rgba(colour, 0.55 + 0.35 * beat);
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.arc(at.x, at.y, r + 5, 0, TAU);
  ctx.stroke();
  // four short ticks, a reticle
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    ctx.beginPath();
    ctx.moveTo(at.x + Math.cos(a) * (r + 8), at.y + Math.sin(a) * (r + 8));
    ctx.lineTo(at.x + Math.cos(a) * (r + 12), at.y + Math.sin(a) * (r + 12));
    ctx.stroke();
  }
  ctx.restore();
}

export const RIPPLE_MS = 2600;
/** An ascension's ripple runs longer and further: the heaviest beat. */
export const ASCENSION_RIPPLE_MS = 4200;

/**
 * The rival began a run: rings run out from its homeworld (or, before it is
 * found, the astrolabe ring itself takes the rival's colour for a moment).
 */
export function drawRipple(
  ctx: Ctx,
  origin: Vec | null,
  ringR: number,
  star: Vec,
  colour: string,
  elapsed: number,
  reduced: boolean,
  heavy = false,
): void {
  const span = heavy ? ASCENSION_RIPPLE_MS : RIPPLE_MS;
  if (elapsed < 0 || elapsed > span + 900) return;
  ctx.save();
  ctx.lineWidth = heavy ? 1.5 : 1.2;
  if (origin) {
    const rings = heavy ? 5 : 3;
    for (let i = 0; i < rings; i++) {
      const e = clamp((elapsed - i * 300) / span, 0, 1);
      if (e <= 0 || e >= 1) continue;
      const r = reduced ? 22 + i * 6 : 10 + easeOutCubic(e) * (heavy ? 320 : 150);
      ctx.strokeStyle = rgba(colour, 0.7 * (1 - e));
      ctx.beginPath();
      ctx.arc(origin.x, origin.y, r, 0, TAU);
      ctx.stroke();
    }
  } else {
    const e = clamp(elapsed / span, 0, 1);
    ctx.strokeStyle = rgba(colour, 0.6 * (1 - e));
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(star.x, star.y, ringR + (reduced ? 0 : easeOutCubic(e) * 10), 0, TAU);
    ctx.stroke();
  }
  ctx.restore();
}

/** A cut relay: the link drawn broken, no traffic, and when it comes back. */
export function drawCutRelay(ctx: Ctx, a: Vec, b: Vec, colour: string, ink: string, font: string, label: string | null): Vec {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const mid = { x: a.x + dx * 0.5, y: a.y + dy * 0.5 };
  ctx.save();
  ctx.strokeStyle = rgba(colour, 0.5);
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 4]);
  for (const [s0, s1] of [
    [0, 0.42],
    [0.58, 1],
  ] as const) {
    ctx.beginPath();
    ctx.moveTo(a.x + dx * s0, a.y + dy * s0);
    ctx.lineTo(a.x + dx * s1, a.y + dy * s1);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  // the break
  ctx.strokeStyle = rgba(colour, 0.9);
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(mid.x - 3, mid.y - 3);
  ctx.lineTo(mid.x + 3, mid.y + 3);
  ctx.moveTo(mid.x + 3, mid.y - 3);
  ctx.lineTo(mid.x - 3, mid.y + 3);
  ctx.stroke();
  if (label) {
    ctx.font = `500 10px ${font}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 3;
    ctx.strokeStyle = rgba(ink, 0.9);
    ctx.strokeText(label, mid.x + 8, mid.y);
    ctx.fillStyle = rgba(colour, 0.95);
    ctx.fillText(label, mid.x + 8, mid.y);
  }
  ctx.restore();
  return mid;
}

/** Is this world's relay cut (as far as the frame says)? */
export function relayCut(b: Body): boolean {
  return b.relay?.status === "cut";
}

/** A singular site at map scale: a small four-point star on the body's rim. */
export function siteMark(ctx: Ctx, x: number, y: number, s: number, fill: string, ink: string): void {
  ctx.save();
  ctx.fillStyle = fill;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y - s);
  ctx.lineTo(x + s * 0.3, y - s * 0.3);
  ctx.lineTo(x + s, y);
  ctx.lineTo(x + s * 0.3, y + s * 0.3);
  ctx.lineTo(x, y + s);
  ctx.lineTo(x - s * 0.3, y + s * 0.3);
  ctx.lineTo(x - s, y);
  ctx.lineTo(x - s * 0.3, y - s * 0.3);
  ctx.closePath();
  ctx.stroke();
  ctx.fill();
  ctx.restore();
}

/**
 * An ascension channelling through a world, at map scale: a fine ring with
 * four rays that turns slowly, and the sequence's progress as an arc over it
 * (when it is known). Interrupted, it stops turning and goes dashed.
 */
export function drawAscensionMark(
  ctx: Ctx,
  at: Vec,
  r: number,
  colour: string,
  progress: number | null,
  stalled: boolean,
  now: number,
  reduced: boolean,
): void {
  const rr = r + 14;
  const spin = reduced || stalled ? 0 : now / 9000;
  const breathe = reduced || stalled ? 0.7 : 0.6 + 0.3 * (0.5 + 0.5 * Math.sin(now / 700));
  ctx.save();
  ctx.lineWidth = 1;
  ctx.strokeStyle = rgba(colour, (stalled ? 0.35 : 0.5) * breathe + 0.1);
  if (stalled) ctx.setLineDash([2, 4]);
  ctx.beginPath();
  ctx.arc(at.x, at.y, rr, 0, TAU);
  ctx.stroke();
  ctx.setLineDash([]);
  // four rays on the diagonals, turning
  ctx.strokeStyle = rgba(colour, stalled ? 0.45 : 0.9);
  ctx.lineWidth = 1.2;
  for (let k = 0; k < 4; k++) {
    const a = spin + Math.PI / 4 + (k * Math.PI) / 2;
    ctx.beginPath();
    ctx.moveTo(at.x + Math.cos(a) * (rr + 2), at.y + Math.sin(a) * (rr + 2));
    ctx.lineTo(at.x + Math.cos(a) * (rr + 8), at.y + Math.sin(a) * (rr + 8));
    ctx.stroke();
  }
  if (progress !== null && progress > 0) {
    ctx.strokeStyle = rgba(colour, stalled ? 0.5 : 1);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(at.x, at.y, rr, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, progress));
    ctx.stroke();
  }
  if (!stalled && !reduced) {
    // a slow pulse outward, the sequence drawing on the system
    const e = (now % 3200) / 3200;
    ctx.strokeStyle = rgba(colour, 0.35 * (1 - e));
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(at.x, at.y, rr + 4 + easeOutCubic(e) * 26, 0, TAU);
    ctx.stroke();
  }
  ctx.restore();
}

/** A built ascension complex, at map scale: a small spire on the rim. */
export function complexMark(ctx: Ctx, x: number, y: number, s: number, fill: string, ink: string): void {
  ctx.save();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 2.5;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x, y + s * 0.7);
  ctx.lineTo(x, y - s);
  ctx.stroke();
  ctx.strokeStyle = fill;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y - s, s * 0.32, 0, TAU);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(x, y + s * 0.7, s * 0.7, s * 0.25, 0, 0, TAU);
  ctx.stroke();
  ctx.restore();
}

/**
 * A siege at a world: a cordon of short dashes in the attacker's colour,
 * turning slowly, and during a hold a second ring that drains as the
 * capture clock runs. Unmistakable at system zoom without filling the map.
 */
export function drawSiege(
  ctx: Ctx,
  at: Vec,
  r: number,
  colour: string,
  stage: "blockade" | "hold",
  left: number | null,
  now: number,
  reduced: boolean,
): void {
  ctx.save();
  const rr = r + 10;
  const n = 18;
  const rot = reduced ? 0 : now / 9000;
  ctx.strokeStyle = rgba(colour, 0.85);
  ctx.lineWidth = 1.6;
  for (let k = 0; k < n; k++) {
    const a = rot + (k * TAU) / n;
    ctx.beginPath();
    ctx.arc(at.x, at.y, rr, a, a + (TAU / n) * 0.45);
    ctx.stroke();
  }
  if (stage === "hold") {
    const share = left === null ? 1 : clamp(left, 0, 1);
    ctx.strokeStyle = rgba(colour, 0.22);
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(at.x, at.y, rr + 5, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = rgba(colour, 0.95);
    ctx.beginPath();
    ctx.arc(at.x, at.y, rr + 5, -Math.PI / 2, -Math.PI / 2 + TAU * share);
    ctx.stroke();
  }
  ctx.restore();
}

/** A tag in the instrument's mono caps, haloed so it reads over anything. Returns its box. */
export function drawTag(ctx: Ctx, text: string, x: number, y: number, colour: string, ink: string, font: string, align: CanvasTextAlign = "left"): { x: number; y: number; w: number; h: number } {
  ctx.save();
  ctx.font = `500 10px ${font}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = align;
  const w = ctx.measureText(text).width;
  ctx.lineWidth = 3;
  ctx.strokeStyle = rgba(ink, 0.9);
  ctx.strokeText(text, x, y);
  ctx.fillStyle = colour;
  ctx.fillText(text, x, y);
  ctx.restore();
  const x0 = align === "left" ? x : align === "right" ? x - w : x - w / 2;
  return { x: x0 - 2, y: y - 8, w: w + 4, h: 16 };
}
