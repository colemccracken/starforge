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
import { ownerColour, type OwnerColours } from "../world/palette";
import { isTable, transitSlot, type Slot } from "../lib/players";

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
  /** At a table: the owner's colour slot, so the tag leads with their mark instead of the word RIVAL. */
  mark: Slot | null;
}

const WORD: Record<Transit["kind"], string> = {
  survey: "PROBE",
  claim: "COLONY",
  pacify: "PACIFY",
  raid: "RAID",
  assault: "ASSAULT",
  fleet: "FLEET",
  strike: "SALVO",
};

/** A fleet's manifest as a tag: warships · ground forces, or nothing when the sensors cannot read it. */
export function forcesTag(f: Forces | null): string {
  if (!f || !Number.isFinite(f.ships) || !Number.isFinite(f.troops)) return "";
  return ` ${f.ships}\u00b7${f.troops}`;
}

export function transitLook(tr: Transit, frame: Frame, pal: Palette, owners: OwnerColours, t: number): TransitLook {
  const theirs = tr.owner === "rival";
  const dest = frame.bodies.find((b) => b.id === tr.destination);
  const table = theirs && isTable(frame);
  const slot = theirs ? transitSlot(frame, tr) : 0;
  const mark = table ? slot : null;
  const theirCol = ownerColour(owners, "rival", slot) ?? owners.rival;
  const who = theirs && !table ? "RIVAL " : "";
  if (tr.kind === "strike") {
    // a salvo: its route in its owner's colour (yours hostile red), its head and its tag white-hot; at you, the tag is alert
    const threat = theirs && dest?.owner === "you";
    const col = theirs ? theirCol : pal.alert;
    const eta = fmtEta(Math.max(0, tr.arrive_tick - t));
    const n = tr.strike ? ` ${tr.strike.warheads}` : "";
    return { col, tag: threat ? pal.alert : pal.strike, label: `${who}SALVO${n}  ${eta}`, threat, theirs, mark };
  }
  const fleetAttack = tr.kind === "fleet" && !!dest?.owner && dest.owner !== tr.owner;
  const hostile = tr.kind === "raid" || tr.kind === "assault" || fleetAttack;
  // a rival probe surveying your world is watched, not feared: only raids, assaults and attacking fleets threaten
  const threat = theirs && hostile && (dest?.owner === "you" || (!dest?.owner && dest?.intel === "owned"));
  const col = theirs ? theirCol : hostile ? pal.alert : tr.kind === "claim" || tr.kind === "fleet" ? owners.you : pal.ivory1;
  const eta = fmtEta(Math.max(0, tr.arrive_tick - t));
  const label = `${who}${WORD[tr.kind]}${tr.kind === "fleet" ? forcesTag(tr.forces) : ""}  ${eta}`;
  return { col, tag: threat ? pal.alert : col, label, threat, theirs, mark };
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

/**
 * A salvo's head: a bright point with a short burning tail along its arc,
 * unlike any craft. Drawn at the origin pointing along +x.
 */
export function drawSalvoHead(ctx: Ctx, head: string, glow: string, ink: string, n: number): void {
  ctx.save();
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 9);
  g.addColorStop(0, rgba(glow, 0.55));
  g.addColorStop(1, rgba(glow, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, 9, 0, TAU);
  ctx.fill();
  // the tail: as many short strokes as warheads (up to six), fanned behind
  const k = Math.max(1, Math.min(6, n));
  ctx.strokeStyle = rgba(head, 0.75);
  ctx.lineWidth = 1;
  for (let i = 0; i < k; i++) {
    const off = (i - (k - 1) / 2) * 1.6;
    ctx.beginPath();
    ctx.moveTo(-2, off * 0.6);
    ctx.lineTo(-10 - (i % 2) * 2, off);
    ctx.stroke();
  }
  ctx.fillStyle = head;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(5, 0);
  ctx.lineTo(0, -2.6);
  ctx.lineTo(-2.4, 0);
  ctx.lineTo(0, 2.6);
  ctx.closePath();
  ctx.stroke();
  ctx.fill();
  ctx.restore();
}

/** Where a salvo will land: a crosshair on the target, quietly turning; it beats when the target is yours. */
export function drawCrosshair(ctx: Ctx, at: Vec, r: number, colour: string, now: number, reduced: boolean, beat: boolean): void {
  const pulse = reduced || !beat ? 0.5 : 0.5 + 0.5 * Math.sin(now / 300);
  const rot = reduced ? 0 : now / 5000;
  ctx.save();
  ctx.strokeStyle = rgba(colour, 0.55 + 0.4 * pulse);
  ctx.lineWidth = 1.2;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.arc(at.x, at.y, r + 7, rot, rot + TAU);
  ctx.stroke();
  ctx.setLineDash([]);
  for (let k = 0; k < 4; k++) {
    const a = rot + Math.PI / 4 + (k * Math.PI) / 2;
    ctx.beginPath();
    ctx.moveTo(at.x + Math.cos(a) * (r + 3), at.y + Math.sin(a) * (r + 3));
    ctx.lineTo(at.x + Math.cos(a) * (r + 13), at.y + Math.sin(a) * (r + 13));
    ctx.stroke();
  }
  ctx.restore();
}

/** A dead world: an ashen ring broken twice, and nothing else. */
export function drawDead(ctx: Ctx, p: Vec, r: number, colour: string): void {
  ctx.save();
  ctx.strokeStyle = rgba(colour, 0.9);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(p.x, p.y, r + 4.5, -Math.PI * 0.42, Math.PI * 0.38);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(p.x, p.y, r + 4.5, Math.PI * 0.62, Math.PI * 1.42);
  ctx.stroke();
  // a short slash across the gap: struck out
  ctx.beginPath();
  ctx.moveTo(p.x - (r + 8) * 0.6, p.y + (r + 8) * 0.8);
  ctx.lineTo(p.x - (r + 1) * 0.2, p.y + (r + 1) * 0.35);
  ctx.stroke();
  ctx.restore();
}

/** The moment a world is destroyed: a flash, then a slow ring of ash running out. */
export const DEATH_MS = 3600;
export function drawDeathBeat(ctx: Ctx, p: Vec, r: number, flash: string, ash: string, elapsed: number, reduced: boolean): void {
  if (elapsed < 0 || elapsed > DEATH_MS) return;
  const e = clamp(elapsed / DEATH_MS, 0, 1);
  ctx.save();
  if (!reduced) {
    const f = clamp(1 - elapsed / 500, 0, 1);
    if (f > 0) {
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r + 40);
      g.addColorStop(0, rgba(flash, 0.9 * f));
      g.addColorStop(1, rgba(flash, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 40, 0, TAU);
      ctx.fill();
    }
  }
  for (let i = 0; i < 2; i++) {
    const k = clamp(e - i * 0.18, 0, 1);
    if (k <= 0 || k >= 1) continue;
    ctx.strokeStyle = rgba(i === 0 ? flash : ash, 0.75 * (1 - k));
    ctx.lineWidth = i === 0 ? 1.6 : 1;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r + 4 + (reduced ? 8 : easeOutCubic(k) * 120), 0, TAU);
    ctx.stroke();
  }
  ctx.restore();
}

/** A salvo landed without destroying: a short shudder of rings. Stopped salvos get a small spark at the rim. */
export function drawHitBeat(ctx: Ctx, p: Vec, r: number, colour: string, elapsed: number, reduced: boolean, stopped: boolean): void {
  const span = stopped ? 1400 : 2200;
  if (elapsed < 0 || elapsed > span) return;
  const e = clamp(elapsed / span, 0, 1);
  ctx.save();
  ctx.strokeStyle = rgba(colour, 0.8 * (1 - e));
  ctx.lineWidth = 1.2;
  const rings = stopped ? 1 : 3;
  for (let i = 0; i < rings; i++) {
    const k = clamp(e - i * 0.12, 0, 1);
    if (k <= 0 || k >= 1) continue;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r + (stopped ? 14 : 5) + (reduced ? 4 : easeOutCubic(k) * (stopped ? 10 : 46)), 0, TAU);
    ctx.stroke();
  }
  ctx.restore();
}

/** A world of yours on its own stock: a small boxed store on the rim at four o'clock. */
export function drawIsolated(ctx: Ctx, p: Vec, r: number, colour: string, ink: string): void {
  const a = Math.PI * 0.2;
  const x = p.x + Math.cos(a) * (r + 4.5);
  const y = p.y + Math.sin(a) * (r + 4.5);
  ctx.save();
  ctx.fillStyle = ink;
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.rect(x - 3, y - 3, 6, 6);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - 3, y - 0.5);
  ctx.lineTo(x + 3, y - 0.5);
  ctx.stroke();
  ctx.restore();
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

/**
 * A battle at a world (stage 12): not a cordon but two solid arcs meeting,
 * the attacker's from the left and the defender's from the right, each as
 * long as its share of the strength this round, with a bright front where
 * they meet and short spark strokes across it. The defender's fixed
 * defences are the inner, dashed part of its arc. Each round lands as one
 * ring flashing out (`since` is the share of the round gone, 0 just after
 * one). `hold`, when a hold's clock runs on under a relief, is the hold's
 * outer arc as in drawSiege. `front` is the ivory of the fronts and flash.
 */
export function drawBattle(
  ctx: Ctx,
  at: Vec,
  r: number,
  attacker: { colour: string; strength: number },
  defender: { colour: string; strength: number; fixed: number },
  since: number | null,
  hold: { colour: string; left: number | null } | null,
  front: string,
  now: number,
  reduced: boolean,
): void {
  ctx.save();
  const rr = r + 10;
  const total = Math.max(1, attacker.strength + defender.strength);
  const share = clamp(attacker.strength / total, 0.06, 0.94);
  // the fronts sway a little while the fight runs; reduced motion keeps them still
  const sway = reduced ? 0 : Math.sin(now / 700) * 0.05;
  // the attacker's arc is centred on the left (π), the defender's on the right (0)
  const half = Math.PI * share + sway;
  const a0 = Math.PI - half;
  const a1 = Math.PI + half;
  ctx.lineCap = "round";
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = rgba(attacker.colour, 0.95);
  ctx.beginPath();
  ctx.arc(at.x, at.y, rr, a0, a1);
  ctx.stroke();
  // the defender's arc: units solid, fixed defences dashed on the inside of the same span
  const fixedShare = defender.strength > 0 ? clamp(defender.fixed / defender.strength, 0, 1) : 0;
  ctx.strokeStyle = rgba(defender.colour, 0.95);
  ctx.beginPath();
  ctx.arc(at.x, at.y, rr, a1, a0 + TAU);
  ctx.stroke();
  if (fixedShare > 0) {
    const span = TAU - (a1 - a0);
    const mid = a1 + span / 2;
    const w = (span * fixedShare) / 2;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([2, 2.5]);
    ctx.beginPath();
    ctx.arc(at.x, at.y, rr - 4, mid - w, mid + w);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  // the two fronts: a bright bar across the ring, and sparks
  for (const a of [a0, a1]) {
    const c = Math.cos(a);
    const s = Math.sin(a);
    ctx.strokeStyle = rgba(front, 0.9);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(at.x + c * (rr - 5), at.y + s * (rr - 5));
    ctx.lineTo(at.x + c * (rr + 5), at.y + s * (rr + 5));
    ctx.stroke();
    if (!reduced) {
      const k = (now / 160 + a * 3) % 1;
      ctx.globalAlpha = 1 - k;
      ctx.lineWidth = 1;
      for (const d of [-1, 1]) {
        const sa = a + d * 0.12;
        ctx.beginPath();
        ctx.moveTo(at.x + Math.cos(sa) * (rr + 3 + 4 * k), at.y + Math.sin(sa) * (rr + 3 + 4 * k));
        ctx.lineTo(at.x + Math.cos(sa) * (rr + 6 + 5 * k), at.y + Math.sin(sa) * (rr + 6 + 5 * k));
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }
  // a round just fought: one ring flashing out
  if (since !== null && since < 0.35) {
    const k = since / 0.35;
    ctx.strokeStyle = rgba(front, (1 - k) * 0.55);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(at.x, at.y, rr + 4 + (reduced ? 0 : 10 * easeOutCubic(k)), 0, TAU);
    ctx.stroke();
  }
  if (hold) {
    const left = hold.left === null ? 1 : clamp(hold.left, 0, 1);
    ctx.lineCap = "butt";
    ctx.strokeStyle = rgba(hold.colour, 0.22);
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(at.x, at.y, rr + 8, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = rgba(hold.colour, 0.95);
    ctx.beginPath();
    ctx.arc(at.x, at.y, rr + 8, -Math.PI / 2, -Math.PI / 2 + TAU * left);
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
