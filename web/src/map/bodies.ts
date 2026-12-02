/**
 * Body portraits for the map. Restrained: a lit sphere with a terminator
 * facing away from the star, plus one or two marks of character per class.
 * Obscured bodies are hairline outlines; `develop` (0..1) brings in colour.
 */
import type { BodyKind } from "../sim/contract";
import { apply, bodyToView } from "../world/astro";
import { clusterRocks, type Rock, type WorldParams } from "../world/params";
import { type Palette, rgba, shade } from "./palette";

type Ctx = CanvasRenderingContext2D;

export interface BodyLook {
  kind: BodyKind;
  id: number;
  x: number;
  y: number;
  r: number;
  /** Unit vector pointing from the body towards the star. */
  lx: number;
  ly: number;
  develop: number;
  /** The world's seeded parameters: the icon shares its rocks and ring with the globe. */
  world?: WorldParams;
}

const TAU = Math.PI * 2;

function circle(ctx: Ctx, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0.1, r), 0, TAU);
}

/** A sphere lit from (lx, ly). */
function sphere(ctx: Ctx, x: number, y: number, r: number, base: string, lx: number, ly: number, night: number, shadow: string): void {
  const g = ctx.createRadialGradient(x + lx * r * 0.5, y + ly * r * 0.5, r * 0.05, x, y, r * 1.08);
  g.addColorStop(0, shade(base, 0.32));
  g.addColorStop(0.5, shade(base, 0));
  g.addColorStop(1, shade(base, -0.45));
  ctx.fillStyle = g;
  circle(ctx, x, y, r);
  ctx.fill();
  terminator(ctx, x, y, r, lx, ly, night, shadow);
}

function terminator(ctx: Ctx, x: number, y: number, r: number, lx: number, ly: number, night: number, shadow: string): void {
  const t = ctx.createLinearGradient(x + lx * r, y + ly * r, x - lx * r, y - ly * r);
  t.addColorStop(0, rgba(shadow, 0));
  t.addColorStop(0.48, rgba(shadow, 0.04));
  t.addColorStop(0.72, rgba(shadow, night * 0.7));
  t.addColorStop(1, rgba(shadow, night));
  ctx.fillStyle = t;
  circle(ctx, x, y, r);
  ctx.fill();
}

const rocksCache = new Map<number, Rock[]>();

/** Rock layout for a cluster: the world's own, or one from the id when no world is given. */
function rocks(b: BodyLook): Rock[] {
  if (b.world && b.world.rocks.length) return b.world.rocks;
  let r = rocksCache.get(b.id);
  if (!r) {
    r = clusterRocks(b.id * 7919 + 13);
    rocksCache.set(b.id, r);
  }
  return r;
}

export function rockPath(ctx: Ctx, x: number, y: number, s: number, pts: number[]): void {
  ctx.beginPath();
  pts.forEach((p, k) => {
    const a = (k / pts.length) * TAU;
    const px = x + Math.cos(a) * s * p;
    const py = y + Math.sin(a) * s * p;
    if (k === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
}

function giantTint(b: BodyLook, pal: Palette): string {
  const warm = b.world ? b.world.warm : b.id % 2 === 0;
  return warm ? pal.giantWarm : pal.giantCool;
}

/** Ring and band geometry for a giant: from the world when known, else the old fixed tilt. */
function giantFrame(b: BodyLook): { rot: number; aspect: number; mid: number; width: number } {
  const w = b.world;
  if (!w || !w.ring) return { rot: -0.32, aspect: 0.27, mid: 1.85, width: 0.12 };
  const n = apply(bodyToView(w, 0), [0, 1, 0]);
  return {
    rot: Math.atan2(n[0], n[1]),
    aspect: Math.max(0.08, Math.abs(n[2])),
    mid: (w.ring.inner + w.ring.outer) / 2,
    width: (w.ring.outer - w.ring.inner) * 0.6,
  };
}

/** Colour portrait. */
function drawColour(ctx: Ctx, b: BodyLook, pal: Palette): void {
  const { x, y, r, lx, ly } = b;
  switch (b.kind) {
    case "habitable_planet": {
      sphere(ctx, x, y, r, pal.habitable, lx, ly, 0.7, pal.night);
      ctx.save();
      circle(ctx, x, y, r);
      ctx.clip();
      ctx.fillStyle = rgba(pal.habitableLand, 0.55);
      ctx.beginPath();
      ctx.ellipse(x - r * 0.25, y - r * 0.2, r * 0.45, r * 0.22, -0.5, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(x + r * 0.35, y + r * 0.35, r * 0.3, r * 0.16, 0.4, 0, TAU);
      ctx.fill();
      terminator(ctx, x, y, r, lx, ly, 0.7, pal.night);
      ctx.restore();
      // atmosphere on the lit limb
      const a = Math.atan2(ly, lx);
      ctx.strokeStyle = rgba(pal.atmosphere, 0.45);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(x, y, r + 0.9, a - 1.5, a + 1.5);
      ctx.stroke();
      break;
    }
    case "ice_world": {
      sphere(ctx, x, y, r, pal.ice, lx, ly, 0.72, pal.night);
      ctx.save();
      circle(ctx, x, y, r);
      ctx.clip();
      ctx.fillStyle = rgba(pal.frost, 0.35);
      ctx.beginPath();
      ctx.ellipse(x, y - r * 0.85, r * 0.7, r * 0.3, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = rgba(pal.iceBand, 0.25);
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(x - r, y + r * 0.15);
      ctx.lineTo(x + r, y + r * 0.05);
      ctx.stroke();
      terminator(ctx, x, y, r, lx, ly, 0.72, pal.night);
      ctx.restore();
      break;
    }
    case "barren_world": {
      sphere(ctx, x, y, r, pal.barren, lx, ly, 0.8, pal.night);
      ctx.save();
      circle(ctx, x, y, r);
      ctx.clip();
      ctx.fillStyle = rgba(pal.night, 0.4);
      circle(ctx, x - r * 0.3, y + r * 0.1, r * 0.22);
      ctx.fill();
      circle(ctx, x + r * 0.25, y - r * 0.35, r * 0.14);
      ctx.fill();
      circle(ctx, x + r * 0.35, y + r * 0.4, r * 0.1);
      ctx.fill();
      ctx.restore();
      break;
    }
    case "volcanic_world": {
      sphere(ctx, x, y, r, pal.volcanic, lx, ly, 0.6, pal.night);
      const spots: Array<[number, number]> = [
        [-0.3, 0.2],
        [0.2, -0.3],
        [0.35, 0.3],
        [-0.05, -0.05],
      ];
      for (const [dx, dy] of spots) {
        const px = x + dx * r;
        const py = y + dy * r;
        const g = ctx.createRadialGradient(px, py, 0, px, py, r * 0.32);
        g.addColorStop(0, rgba(pal.ember, 0.95));
        g.addColorStop(1, rgba(pal.ember, 0));
        ctx.fillStyle = g;
        circle(ctx, px, py, r * 0.32);
        ctx.fill();
      }
      break;
    }
    case "moon": {
      sphere(ctx, x, y, r, pal.moon, lx, ly, 0.8, pal.night);
      break;
    }
    case "gas_giant": {
      const tint = giantTint(b, pal);
      const gf = giantFrame(b);
      const tilt = gf.rot;
      // ring, back half
      ringArc(ctx, x, y, r, gf, Math.PI, TAU, tint);
      sphere(ctx, x, y, r, tint, lx, ly, 0.75, pal.night);
      ctx.save();
      circle(ctx, x, y, r);
      ctx.clip();
      ctx.translate(x, y);
      ctx.rotate(tilt);
      const bands = [-0.62, -0.3, 0.05, 0.38, 0.66];
      bands.forEach((by, i) => {
        ctx.fillStyle = i % 2 === 0 ? shade(tint, -0.35, 0.35) : shade(tint, 0.25, 0.25);
        ctx.fillRect(-r * 1.2, by * r, r * 2.4, r * (i % 2 === 0 ? 0.16 : 0.1));
      });
      ctx.restore();
      ctx.save();
      circle(ctx, x, y, r);
      ctx.clip();
      terminator(ctx, x, y, r, lx, ly, 0.75, pal.night);
      ctx.restore();
      ringArc(ctx, x, y, r, gf, 0, Math.PI, tint);
      break;
    }
    case "asteroid_cluster": {
      for (const rock of rocks(b)) {
        const px = x + rock.x * r;
        const py = y + rock.y * r;
        const s = rock.s * r;
        rockPath(ctx, px, py, s, rock.pts);
        const g = ctx.createLinearGradient(px + lx * s, py + ly * s, px - lx * s, py - ly * s);
        g.addColorStop(0, shade(pal.asteroid, 0.3));
        g.addColorStop(1, shade(pal.asteroid, -0.6));
        ctx.fillStyle = g;
        ctx.fill();
      }
      break;
    }
  }
}

function ringArc(ctx: Ctx, x: number, y: number, r: number, gf: { rot: number; aspect: number; mid: number; width: number }, a0: number, a1: number, tint: string): void {
  ctx.save();
  ctx.strokeStyle = shade(tint, 0.2, 0.55);
  ctx.lineWidth = Math.max(0.8, r * gf.width);
  ctx.beginPath();
  ctx.ellipse(x, y, r * gf.mid, r * gf.mid * gf.aspect, gf.rot, a0, a1);
  ctx.stroke();
  ctx.restore();
}

/** Hairline outline for an obscured body. */
function drawOutline(ctx: Ctx, b: BodyLook, pal: Palette, alpha: number): void {
  const { x, y, r } = b;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.strokeStyle = pal.ivory3;
  ctx.lineWidth = 1;
  ctx.fillStyle = pal.ink0;
  if (b.kind === "asteroid_cluster") {
    for (const rock of rocks(b)) {
      rockPath(ctx, x + rock.x * r, y + rock.y * r, rock.s * r, rock.pts);
      ctx.fill();
      ctx.stroke();
    }
  } else {
    const gf = b.kind === "gas_giant" ? giantFrame(b) : null;
    if (gf) {
      ctx.beginPath();
      ctx.ellipse(x, y, r * gf.mid, r * gf.mid * gf.aspect, gf.rot, Math.PI, Math.PI * 2);
      ctx.stroke();
    }
    circle(ctx, x, y, r);
    ctx.fill();
    ctx.stroke();
    if (gf) {
      ctx.beginPath();
      ctx.ellipse(x, y, r * gf.mid, r * gf.mid * gf.aspect, gf.rot, 0, Math.PI);
      ctx.stroke();
    }
    // a hint of the class: one interior hairline, like an atlas engraving
    ctx.globalAlpha *= 0.5;
    ctx.beginPath();
    ctx.arc(x, y, r * 0.55, Math.PI * 0.15, Math.PI * 0.85);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawBody(ctx: Ctx, b: BodyLook, pal: Palette): void {
  const d = Math.max(0, Math.min(1, b.develop));
  if (d < 1) drawOutline(ctx, b, pal, 1 - d * 0.85);
  if (d <= 0) return;
  ctx.save();
  if (d < 1) {
    // develop from the sunward limb across the disc
    const reach = b.r * 2.6 * d;
    ctx.beginPath();
    ctx.arc(b.x + b.lx * b.r * 1.1, b.y + b.ly * b.r * 1.1, Math.max(0.1, reach), 0, TAU);
    ctx.clip();
    ctx.globalAlpha *= Math.min(1, d * 1.6);
  }
  drawColour(ctx, b, pal);
  ctx.restore();
}
