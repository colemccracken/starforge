/**
 * Canvas 2D fallback for the globe, used when WebGL2 is unavailable or the
 * context is lost. The surface is painted once per world into a small
 * equirectangular map in JS, then each frame is resampled onto the disc at
 * a modest resolution; the crisp parts (limb, graticule, lights, rings) are
 * drawn as vectors on top, so it still reads as the same instrument.
 */
import { hexRgb, rgba, type Palette } from "../map/palette";
import { rockPath } from "../map/bodies";
import { apply, type Mat3, type Vec3 } from "./astro";
import { hasSurface, type WorldParams } from "./params";
import type { WorldTokens } from "./palette";
import { siteRadius } from "./sites";
import type { Prepared, WorldInput } from "./WorldView";

type Ctx = CanvasRenderingContext2D;
type RGB = [number, number, number];
const TAU = Math.PI * 2;
const TEX_W = 256;
const TEX_H = 128;
/** Largest raster (device px) the fallback resamples per frame. */
const MAX_RASTER = 260;

function hash3(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 1440662683) ^ seed;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function vnoise(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fy = y - yi;
  const fz = z - zi;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const c = (a: number, b: number, d: number) => hash3(xi + a, yi + b, zi + d, seed);
  const x00 = c(0, 0, 0) + (c(1, 0, 0) - c(0, 0, 0)) * ux;
  const x10 = c(0, 1, 0) + (c(1, 1, 0) - c(0, 1, 0)) * ux;
  const x01 = c(0, 0, 1) + (c(1, 0, 1) - c(0, 0, 1)) * ux;
  const x11 = c(0, 1, 1) + (c(1, 1, 1) - c(0, 1, 1)) * ux;
  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return (y0 + (y1 - y0) * uz) * 2 - 1;
}

function fbm(x: number, y: number, z: number, oct: number, seed: number): number {
  let s = 0;
  let a = 0.5;
  let n = 0;
  for (let i = 0; i < oct; i++) {
    s += a * vnoise(x, y, z, seed + i * 131);
    n += a;
    a *= 0.5;
    x = x * 2.03 + 19.1;
    y = y * 2.03 + 7.3;
    z = z * 2.03 + 3.7;
  }
  return s / n;
}

const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const scale = (a: RGB, k: number): RGB => [a[0] * k, a[1] * k, a[2] * k];
const sstep = (e0: number, e1: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Paint the static surface of a world into an equirectangular map. */
function paintSurface(p: WorldParams, t: WorldTokens): Uint8ClampedArray {
  const m: Palette = t.map;
  const C = (hex: string): RGB => hexRgb(hex);
  const ocean = C(m.habitable);
  const deep = C(t.oceanDeep);
  const land = C(m.habitableLand);
  const desert = C(t.desert);
  const high = C(t.highland);
  const frost = C(m.frost);
  const ore = C(t.ore);
  const giant = C(p.warm ? m.giantWarm : m.giantCool);
  const out = new Uint8ClampedArray(TEX_W * TEX_H * 4);
  const seed = p.seed | 0;
  const tr = p.traits;
  for (let j = 0; j < TEX_H; j++) {
    const lat = (0.5 - (j + 0.5) / TEX_H) * Math.PI;
    const cl = Math.cos(lat);
    const sy = Math.sin(lat);
    for (let i = 0; i < TEX_W; i++) {
      const lon = ((i + 0.5) / TEX_W - 0.5) * TAU;
      const sx = cl * Math.cos(lon);
      const sz = cl * Math.sin(lon);
      let c: RGB;
      switch (p.cls) {
        case "habitable": {
          const k = 1.2 + 0.7 * tr.rugged;
          const h = fbm(sx * k + 5, sy * k + 5, sz * k + 5, 5, seed);
          const isLand = sstep(p.sea - 0.01, p.sea + 0.01, h);
          const moist = fbm(sx * 2 + 9, sy * 2, sz * 2, 3, seed + 7);
          let lc = mix(desert, land, sstep(-0.15, 0.2, moist));
          lc = mix(lc, high, sstep(0.12, 0.4, h - p.sea));
          c = mix(mix(deep, ocean, sstep(-0.3, p.sea, h)), lc, isLand);
          const cap = sstep(0.8, 0.84, Math.abs(sy) + 0.05 * fbm(sx * 3, sy * 3, sz * 3, 2, seed + 3));
          c = mix(c, scale(frost, 0.95), cap * 0.9);
          if (tr.ore > 0) c = mix(c, ore, tr.ore * isLand * sstep(0.25, 0.45, fbm(sx * 4 + 9, sy * 4, sz * 4, 3, seed + 11)) * 0.7);
          break;
        }
        case "barren":
        case "moon":
        case "rocks": {
          const tone = C(p.cls === "barren" ? m.barren : p.cls === "moon" ? m.moon : m.asteroid);
          const base = fbm(sx * 2, sy * 2, sz * 2, 5, seed);
          c = mix(scale(tone, 0.72), scale(tone, 1.1), sstep(-0.35, 0.45, base));
          const pits = fbm(sx * 7, sy * 7, sz * 7, 2, seed + 5);
          c = scale(c, 0.9 + 0.2 * sstep(-0.1, 0.4, pits) - 0.15 * sstep(0.35, 0.6, -pits) * (0.4 + tr.rugged));
          c = scale(c, 0.86 + 0.28 * tr.energy);
          if (tr.ore > 0) c = mix(c, ore, tr.ore * sstep(0.25, 0.45, fbm(sx * 4 + 9, sy * 4, sz * 4, 3, seed + 11)) * 0.7);
          break;
        }
        case "volcanic": {
          const crust = C(m.volcanic);
          const base = fbm(sx * 2.4, sy * 2.4, sz * 2.4, 5, seed);
          c = mix(scale(crust, 0.5), scale(crust, 1.2), sstep(-0.4, 0.5, base));
          const f = 1 - Math.abs(fbm(sx * 3, sy * 3, sz * 3, 4, seed + 9));
          const line = sstep(0.9, 0.97, f);
          c = mix(c, scale(C(m.ember), 0.75), line * (0.5 + 0.5 * tr.energy));
          break;
        }
        case "ice": {
          const base = fbm(sx * 2, sy * 2, sz * 2, 5, seed);
          c = mix(scale(C(m.ice), 0.9), scale(frost, 0.96), sstep(-0.3, 0.55, base));
          const f = 1 - Math.abs(fbm(sx * (3 + 3 * tr.rugged), sy * 3, sz * 3, 4, seed + 9));
          c = mix(c, C(m.iceBand), sstep(0.9, 0.98, f) * 0.85);
          break;
        }
        default: {
          const warp = fbm(sx * 2, sy * 9, sz * 2, 4, seed);
          const y = sy + (0.02 + 0.08 * tr.rugged) * warp;
          const bands = 0.5 + 0.5 * Math.sin(y * (13 + 6 * p.variant) + p.variant * TAU);
          c = mix(scale(giant, 0.62), mix(giant, [255, 250, 240], 0.32), bands * 0.85);
          c = mix(c, scale(giant, 0.55), sstep(0.78, 0.97, Math.abs(sy)));
        }
      }
      const o = (j * TEX_W + i) * 4;
      out[o] = c[0];
      out[o + 1] = c[1];
      out[o + 2] = c[2];
      out[o + 3] = 255;
    }
  }
  return out;
}

export class GlobeCanvas {
  private surfaces = new Map<string, Uint8ClampedArray>();
  private raster: HTMLCanvasElement | null = null;
  private rctx: Ctx | null = null;
  private image: ImageData | null = null;

  constructor(private readonly tokens: WorldTokens) {}

  private surface(p: WorldParams): Uint8ClampedArray {
    const t = p.traits;
    const key = `${p.seed}|${p.known ? `${t.ore}${t.energy}${t.rugged}` : "x"}`;
    let s = this.surfaces.get(key);
    if (!s) {
      if (this.surfaces.size > 16) this.surfaces.clear();
      s = paintSurface(p, this.tokens);
      this.surfaces.set(key, s);
    }
    return s;
  }

  private ensureRaster(n: number): { c: HTMLCanvasElement; g: Ctx; img: ImageData } | null {
    if (!this.raster || this.raster.width !== n) {
      this.raster = document.createElement("canvas");
      this.raster.width = n;
      this.raster.height = n;
      this.rctx = this.raster.getContext("2d");
      this.image = this.rctx ? this.rctx.createImageData(n, n) : null;
    }
    if (!this.rctx || !this.image) return null;
    return { c: this.raster, g: this.rctx, img: this.image };
  }

  draw(ctx: Ctx, p: Prepared, input: WorldInput): void {
    const { item, params } = p;
    const pal = this.tokens.map;
    const reveal = params.known ? p.scan : 0;
    ctx.save();
    ctx.globalAlpha = p.alpha;
    if (reveal < 1) this.drawTelescope(ctx, p, input, 1 - (input.reduced ? reveal : 0));
    if (reveal > 0) {
      ctx.save();
      if (!input.reduced && reveal < 1) {
        // the scan sweeps from the sunward limb
        const front = 1.2 - 2.45 * reveal;
        const [sx, sy] = p.sun2;
        const nx = sx;
        const ny = -sy;
        const R = item.r * 2;
        const cx = item.x + nx * item.r * front;
        const cy = item.y + ny * item.r * front;
        ctx.beginPath();
        ctx.moveTo(cx - ny * R, cy + nx * R);
        ctx.lineTo(cx - ny * R + nx * R, cy + nx * R + ny * R);
        ctx.lineTo(cx + ny * R + nx * R, cy - nx * R + ny * R);
        ctx.lineTo(cx + ny * R, cy - nx * R);
        ctx.closePath();
        ctx.clip();
      } else if (input.reduced) {
        ctx.globalAlpha *= reveal;
      }
      if (params.cls === "rocks") this.drawRocks(ctx, p, input);
      else this.drawSphere(ctx, p, input);
      ctx.restore();
      if (!input.reduced && reveal < 1) {
        const front = 1.2 - 2.45 * reveal;
        const [sx, sy] = p.sun2;
        const cx = item.x + sx * item.r * front;
        const cy = item.y - sy * item.r * front;
        const h = Math.sqrt(Math.max(0, 1 - front * front)) * item.r;
        ctx.strokeStyle = rgba(pal.ivory1, 0.6);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx + sy * h, cy + sx * h);
        ctx.lineTo(cx - sy * h, cy - sx * h);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawTelescope(ctx: Ctx, p: Prepared, input: WorldInput, alpha: number): void {
    const { item, params } = p;
    const pal = this.tokens.map;
    ctx.save();
    ctx.globalAlpha *= alpha;
    const blobs = params.cls === "rocks" ? params.rocks.map((r) => ({ x: item.x + r.x * item.r, y: item.y + r.y * item.r, r: r.s * item.r * 1.15 })) : [{ x: item.x, y: item.y, r: item.r }];
    for (const b of blobs) {
      const lx = b.x + p.sun2[0] * b.r * 0.35;
      const ly = b.y - p.sun2[1] * b.r * 0.35;
      const g = ctx.createRadialGradient(lx, ly, b.r * 0.1, b.x, b.y, b.r * 1.12);
      g.addColorStop(0, rgba(pal.ivory3, 0.55));
      g.addColorStop(0.7, rgba(pal.ivory3, 0.28));
      g.addColorStop(1, rgba(pal.ivory3, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r * 1.12, 0, TAU);
      ctx.fill();
    }
    if (params.ring) {
      const n = apply(p.bv0, [0, 1, 0]);
      const rot = Math.atan2(n[0], n[1]);
      ctx.strokeStyle = rgba(pal.ivory3, 0.17);
      ctx.lineWidth = Math.max(2, item.r * (params.ring.outer - params.ring.inner) * 0.55);
      ctx.beginPath();
      ctx.ellipse(item.x, item.y, item.r * (params.ring.inner + params.ring.outer) / 2, (item.r * (params.ring.inner + params.ring.outer) / 2) * Math.abs(n[2]), rot, 0, Math.PI);
      ctx.stroke();
    }
    // a little seeing noise
    const step = Math.floor((input.reduced ? 0 : input.now) / 140);
    let h = (params.seed ^ step) >>> 0;
    ctx.fillStyle = rgba(pal.ivory2, 0.18);
    for (let i = 0; i < 90; i++) {
      h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
      const a = (h / 4294967296) * TAU;
      h = Math.imul(h ^ (h >>> 13), 3266489917) >>> 0;
      const d = Math.sqrt(h / 4294967296) * item.r;
      ctx.fillRect(item.x + Math.cos(a) * d, item.y + Math.sin(a) * d, 1, 1);
    }
    ctx.restore();
  }

  private drawSphere(ctx: Ctx, p: Prepared, input: WorldInput): void {
    const { item, params } = p;
    const pal = this.tokens.map;
    const dpr = Math.min(2, typeof devicePixelRatio === "number" ? devicePixelRatio : 1);
    const n = Math.max(16, Math.min(MAX_RASTER, Math.ceil(item.r * 2 * dpr)));
    const r = this.ensureRaster(n);
    const ring = params.ring;
    const north = apply(p.bv0, [0, 1, 0]);
    const ringRot = Math.atan2(north[0], north[1]);
    if (ring) this.ringHalf(ctx, p, ringRot, Math.abs(north[2]), "back");
    if (r) {
      const tex = this.surface(params);
      const data = r.img.data;
      const mv: Mat3 = [p.bv[0], p.bv[3], p.bv[6], p.bv[1], p.bv[4], p.bv[7], p.bv[2], p.bv[5], p.bv[8]];
      const [lx, ly, lz] = p.light;
      const half = n / 2;
      for (let j = 0; j < n; j++) {
        const dy = -((j + 0.5) - half) / half;
        for (let i = 0; i < n; i++) {
          const dx = ((i + 0.5) - half) / half;
          const rr = dx * dx + dy * dy;
          const o = (j * n + i) * 4;
          if (rr > 1) {
            data[o + 3] = 0;
            continue;
          }
          const dz = Math.sqrt(1 - rr);
          const sx = mv[0] * dx + mv[1] * dy + mv[2] * dz;
          const sy = mv[3] * dx + mv[4] * dy + mv[5] * dz;
          const sz = mv[6] * dx + mv[7] * dy + mv[8] * dz;
          const lat = Math.asin(Math.max(-1, Math.min(1, sy)));
          const lon = Math.atan2(sz, sx);
          // bilinear, wrapping in longitude, so coasts stay smooth when the disc is larger than the map
          const fu = (lon / TAU + 0.5) * TEX_W - 0.5;
          const fv = Math.min(TEX_H - 1, Math.max(0, (0.5 - lat / Math.PI) * TEX_H - 0.5));
          const u0 = Math.floor(fu);
          const v0 = Math.floor(fv);
          const au = fu - u0;
          const av = fv - v0;
          const ua = ((u0 % TEX_W) + TEX_W) % TEX_W;
          const ub = (ua + 1) % TEX_W;
          const va = v0;
          const vb = Math.min(TEX_H - 1, v0 + 1);
          const t00 = (va * TEX_W + ua) * 4;
          const t10 = (va * TEX_W + ub) * 4;
          const t01 = (vb * TEX_W + ua) * 4;
          const t11 = (vb * TEX_W + ub) * 4;
          const w00 = (1 - au) * (1 - av);
          const w10 = au * (1 - av);
          const w01 = (1 - au) * av;
          const w11 = au * av;
          const ndl = dx * lx + dy * ly + dz * lz;
          const diff = Math.max(0, Math.min(1, (ndl + 0.12) / 1.12));
          const sh = (0.03 + 0.97 * diff) * (0.78 + 0.22 * dz);
          for (let c = 0; c < 3; c++) {
            const texel = tex[t00 + c]! * w00 + tex[t10 + c]! * w10 + tex[t01 + c]! * w01 + tex[t11 + c]! * w11;
            data[o + c] = texel * sh + 3 + c;
          }
          data[o + 3] = 255;
        }
      }
      r.g.putImageData(r.img, 0, 0);
      ctx.save();
      ctx.beginPath();
      ctx.arc(item.x, item.y, item.r, 0, TAU);
      ctx.clip();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(r.c, item.x - item.r, item.y - item.r, item.r * 2, item.r * 2);
      ctx.restore();
    }
    this.graticule(ctx, p);
    this.lights(ctx, p, input);
    // atmosphere and limb
    ctx.save();
    const a = Math.atan2(-p.sun2[1], p.sun2[0]);
    const atmo = params.cls === "habitable" ? 0.5 : params.cls === "giant" ? 0.3 : params.cls === "ice" ? 0.2 : 0;
    if (atmo > 0) {
      ctx.strokeStyle = rgba(pal.atmosphere, atmo);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(item.x, item.y, item.r + 1.5, a - 1.4, a + 1.4);
      ctx.stroke();
    }
    ctx.strokeStyle = rgba(pal.ivory1, 0.32);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(item.x, item.y, item.r - 0.5, 0, TAU);
    ctx.stroke();
    ctx.restore();
    if (ring) this.ringHalf(ctx, p, ringRot, Math.abs(north[2]), "front");
  }

  private ringHalf(ctx: Ctx, p: Prepared, rot: number, aspect: number, half: "back" | "front"): void {
    const ring = p.params.ring!;
    const { item } = p;
    const pal = this.tokens.map;
    const tint = p.params.warm ? pal.giantWarm : pal.giantCool;
    ctx.save();
    const steps = 6;
    for (let k = 0; k < steps; k++) {
      const rr = item.r * (ring.inner + ((ring.outer - ring.inner) * (k + 0.5)) / steps);
      ctx.strokeStyle = rgba(tint, (0.18 + 0.22 * ((k * 7) % 3) / 2) * ring.density);
      ctx.lineWidth = Math.max(1, (item.r * (ring.outer - ring.inner)) / steps);
      ctx.beginPath();
      ctx.ellipse(item.x, item.y, rr, rr * aspect, rot, half === "back" ? Math.PI : 0, half === "back" ? TAU : Math.PI);
      ctx.stroke();
    }
    ctx.restore();
  }

  private graticule(ctx: Ctx, p: Prepared): void {
    const { item } = p;
    const pal = this.tokens.map;
    ctx.save();
    ctx.strokeStyle = rgba(pal.ivory1, 0.09);
    ctx.lineWidth = 1;
    const line = (pts: Vec3[]) => {
      ctx.beginPath();
      let pen = false;
      for (const b of pts) {
        const v = apply(p.bv, b);
        if (v[2] <= 0.02) {
          pen = false;
          continue;
        }
        const x = item.x + v[0] * item.r;
        const y = item.y - v[1] * item.r;
        if (!pen) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
        pen = true;
      }
      ctx.stroke();
    };
    for (let la = -60; la <= 60; la += 30) {
      const lat = (la * Math.PI) / 180;
      const pts: Vec3[] = [];
      for (let i = 0; i <= 72; i++) {
        const lon = (i / 72) * TAU;
        pts.push([Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)]);
      }
      line(pts);
    }
    for (let lo = 0; lo < 360; lo += 30) {
      const lon = (lo * Math.PI) / 180;
      const pts: Vec3[] = [];
      for (let i = 0; i <= 36; i++) {
        const lat = -1.36 + (i / 36) * 2.72;
        pts.push([Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)]);
      }
      line(pts);
    }
    ctx.restore();
  }

  /**
   * The player's industry at night. SEAM: the WebGL globe also draws the
   * singular site (p.singular: dormant array, deep vein, tidal furnace) and
   * a rival's lights (p.owner === "rival"); this fallback does not yet. The
   * map ring and the caption still carry the owner here.
   */
  private lights(ctx: Ctx, p: Prepared, input: WorldInput): void {
    if (!hasSurface(p.params.cls) || p.looks.length === 0) return;
    const { item } = p;
    const pal = this.tokens.map;
    ctx.save();
    for (const look of p.looks) {
      if (look.level <= 0 || look.intensity <= 0) continue;
      const g = p.ground.find((s) => s.kind === look.kind);
      if (!g) continue;
      const v = apply(p.bv, g.dir);
      if (v[2] < 0.05) continue;
      const night = 1 - Math.max(0, Math.min(1, (v[0] * p.light[0] + v[1] * p.light[1] + v[2] * p.light[2] + 0.12) / 0.42));
      const col = look.kind === "energy_producer" ? pal.energy : look.kind === "datacenter" ? pal.capacity : pal.ivory1;
      const x = item.x + v[0] * item.r;
      const y = item.y - v[1] * item.r;
      const spread = siteRadius(look.kind, look.level) * item.r * v[2];
      const count = look.kind === "command_nexus" ? 1 : 3 + look.level * 2;
      ctx.fillStyle = rgba(col, Math.min(1, (0.3 + 0.7 * night) * look.intensity));
      for (let i = 0; i < count; i++) {
        const a = i * 2.399 + p.params.seed * 0.001;
        const d = count === 1 ? 0 : Math.sqrt((i + 0.5) / count) * spread;
        ctx.beginPath();
        ctx.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, look.kind === "command_nexus" ? 1.8 : 1.1, 0, TAU);
        ctx.fill();
      }
    }
    ctx.restore();
    void input;
  }

  private drawRocks(ctx: Ctx, p: Prepared, input: WorldInput): void {
    const { item, params } = p;
    const pal = this.tokens.map;
    const tone = pal.asteroid;
    const [lx, ly] = p.sun2;
    const order = [...params.rocks].sort((a, b) => a.z - b.z);
    for (const rock of order) {
      const x = item.x + rock.x * item.r;
      const y = item.y + rock.y * item.r;
      const s = rock.s * item.r;
      const spin = input.reduced ? rock.phase : rock.phase + (TAU * input.t) / rock.period;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(spin * 0.5);
      rockPath(ctx, 0, 0, s, rock.pts);
      ctx.restore();
      const g = ctx.createLinearGradient(x + lx * s, y - ly * s, x - lx * s, y + ly * s);
      g.addColorStop(0, rgba(tone, 1));
      g.addColorStop(1, rgba(pal.night, 1));
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = rgba(pal.ivory1, 0.18);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
}
