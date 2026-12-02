/**
 * The orrery. Draws one moment of the system every animation frame from the
 * latest Frame and a fractional sim time, so orbits, transits and effects move
 * smoothly between ticks.
 */
import type { Body, Frame, Intel } from "../sim/contract";
import { bezier, bezierTangent, clamp, easeOutCubic, transferControl, type Vec } from "../lib/orbit";
import { mulberry32 } from "../lib/rng";
import { KIND_NAME, fmtEta } from "../lib/format";
import { Camera, type Rect } from "./camera";
import { drawBody } from "./bodies";
import { Projector, viewSize, type Placed, type ViewScale } from "./layout";
import { readPalette, rgba, type Palette } from "./palette";
import { drawHomeFlow, drawRelayFlow } from "./flows";
import { WorldView, type GlobeItem, type Prepared, type WorldInput } from "../world/WorldView";
import { globeness, worldZoom } from "../world/zoom";
import { ownerOf } from "../world/params";
import { ownerColour, readOwnerColours, type OwnerColours } from "../world/palette";
import { isMatch } from "../lib/mode";
import {
  ASCENSION_RIPPLE_MS,
  RIPPLE_MS,
  complexMark,
  craftPath,
  drawAscensionMark,
  drawCrosshair,
  drawCutRelay,
  drawDead,
  drawDeathBeat,
  drawHitBeat,
  drawIsolated,
  drawOverdrive,
  drawRipple,
  drawSalvoHead,
  drawSensors,
  drawSiege,
  drawTag,
  drawThreatRing,
  forcesTag,
  relayCut,
  siteMark,
  transitLook,
} from "./skirmish";
import { ascensions } from "../lib/ascension";
import { hasForces, isCapital } from "../lib/war";
import { bodySlot, isTable, nameOf, slotOf, type Slot } from "../lib/players";

type Ctx = CanvasRenderingContext2D;
const TAU = Math.PI * 2;

/** Canvases and the caption the world view draws into (above the map, below the HUD). */
export interface WorldLayers {
  globe: HTMLCanvasElement;
  fx: HTMLCanvasElement;
  caption: HTMLElement;
}

/** How the camera leaves a world: to the whole system, or back to where the player was. */
export type LeaveTo = "home" | "prior";

export interface RenderInput {
  frame: Frame;
  /** Fractional sim time. */
  t: number;
  /** performance.now() */
  now: number;
  selected: number | null;
  hovered: number | null;
  reducedMotion: boolean;
  /** Start screen: no labels, no marks, just the instrument turning. */
  attract: boolean;
  /** A rival training run (or either side's ascension) was just announced: ripple out from its homeworld or site. */
  announce?: {
    home: number | null;
    site?: number | null;
    kind?: "training" | "ascension" | "incoming" | "collapse" | "salvo" | "impact" | "defeat" | "fell";
    side?: "you" | "rival";
    /** The opponent it is about: the ripple takes their colour. */
    player?: number;
    at: number;
    /** "salvo" and "impact": the world under it. */
    body?: number;
    impact?: { result: "destroyed" | "crippled" | "stopped" | "disarmed" };
  } | null;
  /** The fleet being composed: its route is drawn, and while it picks, worlds answer the pointer. */
  composer?: { kind?: "fleet" | "strike"; origin: number | null; target: number | null; picking: "origin" | "target" | null } | null;
  /** The longest hold seen per contested world, for the draining ring. */
  holds?: ReadonlyMap<number, number>;
}

const REVEAL_MS = 1700;
const CLAIM_MS = 1900;

interface Particle {
  r: number;
  a: number;
  s: number;
  alpha: number;
}

interface LabelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export class MapRenderer {
  readonly cam = new Camera();
  readonly proj = new Projector();
  placed: Placed[] = [];

  private ctx: Ctx;
  private pal: Palette;
  /** Owner colours: every owner-coloured mark asks ownerColour() with these. */
  private owners: OwnerColours;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private starfield: HTMLCanvasElement | null = null;
  private belt: Particle[] = [];
  private beltSeed = -1;

  private lastFrame: Frame | null = null;
  /** Screen boxes of transit ETA tags this frame; body labels avoid them. */
  private tagBoxes: LabelBox[] = [];
  private seenIntel = new Map<number, Intel>();
  private reveals = new Map<number, number>();
  private claims = new Map<number, number>();
  private quiet = true; // next frame records state without animating
  private fitted = false;
  private free: Rect = { x: 0, y: 0, w: 1, h: 1 };

  // world view
  readonly world: WorldView | null = null;
  /** The world being viewed, or flown into. */
  private focusId: number | null = null;
  /** The world being flown out of. */
  private leaving: number | null = null;
  private flightDir: "in" | "out" | null = null;
  /** The player's own zoom within a world view (1 = the framed globe). */
  private worldMul = 1;
  /** Where the system camera was before flying in, for zooming back out. */
  private prior: { cx: number; cy: number; scale: number } | null = null;
  private pendingFocus: { id: number; instant: boolean } | null = null;
  /** performance.now() when the last camera move settled. */
  settledAt = 0;
  private t = 0;
  private reduced = false;
  /** How much the screen is a world view right now (0..1). */
  private worldness = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    layers?: WorldLayers,
  ) {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Canvas 2D is not available");
    this.ctx = ctx;
    this.pal = readPalette();
    this.owners = readOwnerColours(document.documentElement, this.pal);
    if (layers) {
      try {
        this.world = new WorldView(layers.globe, layers.fx, layers.caption);
      } catch (err) {
        console.warn("[starforge] world view unavailable", err);
      }
    }
  }

  refreshPalette(): void {
    this.pal = readPalette();
    this.owners = readOwnerColours(document.documentElement, this.pal);
    this.starfield = null;
    this.world?.refreshTokens();
  }

  /** Forget previous intel so a load or new game does not replay reveals. */
  resetEffects(): void {
    this.quiet = true;
    this.reveals.clear();
    this.claims.clear();
    this.seenIntel.clear();
    this.lastFrame = null;
  }

  resize(w: number, h: number, dpr: number, free: Rect): void {
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    this.dpr = dpr;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
    this.starfield = null;
    this.world?.resize(this.w, this.h, dpr);
    const oldFit = this.cam.fitScale;
    const zoom = this.cam.zoom;
    this.free = free;
    this.cam.fit({ x: 0, y: 0, w: this.w, h: this.h }, free, this.proj.outer * 1.06);
    if (!this.fitted) {
      this.cam.reset();
      this.fitted = true;
    } else if (oldFit > 0 && !this.cam.lock) {
      this.cam.scale = this.cam.fitScale * zoom;
    }
  }

  recentre(animate = true): void {
    this.cam.fit(this.cam.viewport, this.free, this.proj.outer * 1.06);
    if (!animate) {
      this.clearWorld();
      this.cam.reset();
      return;
    }
    if (this.focusId !== null) {
      this.leaveWorld("home");
      return;
    }
    this.interrupt();
    this.cam.flyHome(800);
  }

  // -------------------------------------------------------------- world view

  /** The world on screen (or being flown into), if any. */
  get worldId(): number | null {
    return this.focusId;
  }

  /** Settled in a world view: not flying in or out. */
  get inWorld(): boolean {
    return this.focusId !== null && this.flightDir === null;
  }

  get flying(): "in" | "out" | null {
    return this.flightDir;
  }

  private viewAt(s: number): ViewScale {
    return { scale: s, fitScale: this.cam.fitScale, viewport: this.cam.viewport, free: this.cam.free };
  }

  private moveMs(): number {
    const base = this.world?.worldTokens.durMove ?? 900;
    return this.reduced ? Math.min(base, 260) : base;
  }

  /** Camera scale at which a body fills its world view. */
  private worldScale(id: number): number {
    const b = this.proj.get(id);
    if (!b) return this.cam.scale;
    const fill = this.world?.worldTokens.fill;
    return this.cam.fitScale * worldZoom(b.kind, { ...viewSize(this.cam), fill }) * this.worldMul;
  }

  private anchorFn(id: number): (s: number) => Vec {
    return (s: number) => this.proj.anchor(id, this.t, this.viewAt(s));
  }

  /** Fly into a body's world view (or move there from another world). */
  enterWorld(id: number, instant = false): void {
    if (!this.world) return;
    if (!this.proj.get(id) || this.quiet) {
      this.pendingFocus = { id, instant };
      return;
    }
    if (this.focusId === id) return;
    if (this.focusId === null && this.flightDir === null) {
      this.prior = { cx: this.cam.cx, cy: this.cam.cy, scale: Math.min(this.cam.scale, this.cam.fitScale * this.cam.maxZoom) };
    }
    this.focusId = id;
    this.leaving = null;
    this.worldMul = 1;
    this.cam.lockOffset = { x: 0, y: 0 };
    const anchor = this.anchorFn(id);
    const endScale = () => this.worldScale(id);
    this.cam.lock = { anchor, scale: endScale };
    if (instant) {
      this.cam.stop();
      this.flightDir = null;
      this.cam.update(performance.now());
      return;
    }
    // a world across the system: rise out and come back down rather than skating over it
    const a = anchor(this.cam.scale);
    const off = Math.hypot((a.x - this.cam.cx) * this.cam.scale, (a.y - this.cam.cy) * this.cam.scale);
    const reach = Math.hypot(this.cam.viewport.w, this.cam.viewport.h) * 0.45;
    const far = off > reach;
    this.flightDir = "in";
    this.cam.fly({
      anchor,
      endScale,
      endOffset: () => ({ x: 0, y: 0 }),
      dur: this.moveMs() * (far && !this.reduced ? 1.3 : 1),
      far,
      done: () => {
        this.flightDir = null;
        this.settledAt = performance.now();
      },
    });
  }

  /** Leave the world view: to the whole system, or back to the view the player flew in from. */
  leaveWorld(to: LeaveTo = "home"): void {
    const id = this.focusId;
    if (id === null) return;
    this.focusId = null;
    this.cam.lock = null;
    const home = { cx: 0, cy: 0, scale: this.cam.fitScale };
    const target = to === "prior" && this.prior ? this.prior : home;
    const anchor = this.anchorFn(id);
    this.leaving = id;
    this.flightDir = "out";
    this.cam.fly({
      anchor,
      endScale: () => (target === home ? this.cam.fitScale : target.scale),
      endOffset: (s) => {
        const a = anchor(s);
        return { x: (a.x - target.cx) * s, y: (a.y - target.cy) * s };
      },
      dur: this.moveMs(),
      done: () => {
        this.flightDir = null;
        this.leaving = null;
        this.settledAt = performance.now();
      },
    });
  }

  /** Zoom within a world view. Returns true when that zoomed far enough out to leave it. */
  worldZoomBy(factor: number): boolean {
    if (!this.inWorld) return false;
    this.worldMul = clamp(this.worldMul * factor, 0.62, 1.7);
    if (this.worldMul < 0.8) {
      this.leaveWorld("prior");
      return true;
    }
    return false;
  }

  /** The player has taken the camera: stop any move. A half-finished fly-in becomes a free view. */
  interrupt(): void {
    if (!this.cam.animating) return;
    this.cam.stop();
    if (this.flightDir === "in") {
      this.focusId = null;
      this.cam.lock = null;
    }
    this.flightDir = null;
    this.leaving = null;
  }

  private clearWorld(): void {
    this.focusId = null;
    this.leaving = null;
    this.flightDir = null;
    this.pendingFocus = null;
    this.cam.lock = null;
    this.cam.stop();
    this.worldMul = 1;
  }

  render(input: RenderInput): void {
    const { frame, now } = input;
    this.t = input.t;
    this.reduced = input.reducedMotion;
    if (frame !== this.lastFrame) this.ingest(frame, now);
    if (input.attract && (this.focusId !== null || this.leaving !== null)) this.clearWorld();
    if (this.focusId !== null && !this.proj.get(this.focusId)) this.clearWorld();
    if (this.pendingFocus && !input.attract && this.proj.get(this.pendingFocus.id)) {
      const { id, instant } = this.pendingFocus;
      this.pendingFocus = null;
      this.enterWorld(id, instant);
    }
    this.cam.update(now);
    const ctx = this.ctx;
    const pal = this.pal;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = pal.ink0;
    ctx.fillRect(0, 0, this.w, this.h);
    this.drawStarfield();

    const t = input.t;
    this.placed = this.proj.place(frame.bodies, t, this.cam);
    const byId = new Map<number, Placed>();
    for (const p of this.placed) byId.set(p.body.id, p);
    const star = this.cam.toScreen(0, 0);
    const viewed = this.focusId ?? this.leaving;
    const vp = viewed === null ? undefined : byId.get(viewed);
    this.worldness = vp && this.world ? globeness(vp.r) : 0;

    this.drawGlare(star);
    this.drawGraduation(star);
    this.drawBelt(frame, t, star);
    this.drawOrbits(input, byId, star);
    if (!input.attract && isMatch(frame.match.mode)) {
      drawSensors(ctx, frame, t, { outer: this.proj.outer, toScreen: (x, y) => this.cam.toScreen(x, y) }, this.owners.you, 1 - this.worldness);
    }
    if (!input.attract) this.drawRelays(frame, byId, input);
    this.drawStar(star, now, input.reducedMotion);
    if (!input.attract) this.drawTransits(frame, input, byId, star);
    const items = this.drawBodies(input, star);
    const winput: WorldInput = { frame, items, t, now, reduced: input.reducedMotion };
    let prepared: Prepared[] = [];
    if (this.world) {
      prepared = this.world.prepare(winput);
      this.world.drawBehind(ctx, prepared, winput);
    }
    if (!input.attract) {
      this.drawMarks(input, byId);
      this.drawComposer(input, byId, star);
      const a = input.announce;
      const heavy = a?.kind === "ascension";
      // runs ripple out; an incoming attack and a collapse have their own marks on the map
      if (a && (a.kind === undefined || a.kind === "training" || a.kind === "ascension") && input.now - a.at < (heavy ? ASCENSION_RIPPLE_MS : RIPPLE_MS) + 900) {
        const from = heavy ? a.site ?? null : a.home;
        const origin = from === null || from === undefined ? null : byId.get(from) ?? null;
        const ringR = this.proj.orbitRadius(this.proj.outer) * this.cam.scale + 22;
        const rippleCol = a.player !== undefined ? this.playerColour(frame, "rival", a.player) : this.owners.rival;
        drawRipple(ctx, origin, ringR, star, heavy ? this.pal.ascend : rippleCol, input.now - a.at, input.reducedMotion, heavy);
      }
      if (a && a.kind === "impact" && a.body !== undefined && a.impact) {
        const at = byId.get(a.body);
        if (at) {
          const el = input.now - a.at;
          if (a.impact.result === "destroyed") drawDeathBeat(ctx, at, at.r, pal.strike, pal.dead, el, input.reducedMotion);
          else drawHitBeat(ctx, at, at.r, a.impact.result === "crippled" ? pal.strike : pal.ivory1, el, input.reducedMotion, a.impact.result !== "crippled");
        }
      }
      this.drawLabels(input, byId, star);
    }
    this.world?.render(prepared, winput);
  }

  // ------------------------------------------------------------- bookkeeping

  private ingest(frame: Frame, now: number): void {
    this.proj.setBodies(frame.bodies);
    if (frame.seed !== this.beltSeed) this.makeBelt(frame);
    for (const b of frame.bodies) {
      const prev = this.seenIntel.get(b.id);
      if (!this.quiet && prev !== undefined && prev !== b.intel) {
        if (prev === "obscured" && b.intel !== "obscured") this.reveals.set(b.id, now);
        if (b.intel === "owned" && prev !== "owned") this.claims.set(b.id, now);
      }
      this.seenIntel.set(b.id, b.intel);
    }
    if (this.quiet) {
      // first sight of this system: fit the camera to it
      this.cam.fit(this.cam.viewport, this.free, this.proj.outer * 1.06);
      if (!this.lastFrame || this.lastFrame.seed !== frame.seed) {
        const pending = this.pendingFocus;
        this.clearWorld();
        this.pendingFocus = pending;
        this.cam.reset();
      }
    }
    this.quiet = false;
    this.lastFrame = frame;
  }

  private makeBelt(frame: Frame): void {
    this.beltSeed = frame.seed;
    const rocks = frame.bodies.filter((b) => b.kind === "asteroid_cluster" && b.orbit.parent === null);
    this.belt = [];
    if (rocks.length === 0) return;
    const rMin = Math.min(...rocks.map((b) => b.orbit.radius)) - 26;
    const rMax = Math.max(...rocks.map((b) => b.orbit.radius)) + 26;
    const rng = mulberry32(frame.seed + 99);
    for (let i = 0; i < 520; i++) {
      // denser towards the middle of the band
      const u = (rng() + rng() + rng()) / 3;
      this.belt.push({ r: rMin + (rMax - rMin) * u, a: rng() * TAU, s: rng() < 0.1 ? 1.4 : 0.9, alpha: 0.08 + rng() * 0.22 });
    }
  }

  // ------------------------------------------------------------------ layers

  private drawStarfield(): void {
    if (!this.starfield) {
      const c = document.createElement("canvas");
      c.width = Math.round(this.w * this.dpr);
      c.height = Math.round(this.h * this.dpr);
      const g = c.getContext("2d")!;
      g.scale(this.dpr, this.dpr);
      const rng = mulberry32(7);
      const n = Math.round((this.w * this.h) / 2600);
      for (let i = 0; i < n; i++) {
        const x = rng() * this.w;
        const y = rng() * this.h;
        const m = rng();
        const a = 0.05 + Math.pow(m, 3) * 0.45;
        const s = m > 0.97 ? 1.3 : 0.8;
        g.fillStyle = rgba(m > 0.93 ? this.pal.starWarm : m < 0.08 ? this.pal.starCool : this.pal.ivory1, a);
        g.beginPath();
        g.arc(x, y, s * 0.6, 0, TAU);
        g.fill();
      }
      this.starfield = c;
    }
    this.ctx.save();
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.drawImage(this.starfield, 0, 0);
    this.ctx.restore();
  }

  /**
   * In a world view the star is far off screen. Its glare comes in softly
   * from its true direction at the edge of the view, so the lighting on the
   * globe makes sense.
   */
  private drawGlare(star: Vec): void {
    const W = this.worldness;
    if (W <= 0.01) return;
    const f = this.cam.focus;
    let dx = star.x - f.x;
    let dy = star.y - f.y;
    const d = Math.hypot(dx, dy) || 1;
    dx /= d;
    dy /= d;
    const span = Math.max(this.w, this.h);
    const away = clamp((d - span * 0.45) / (span * 0.4), 0, 1);
    const k = W * away;
    if (k <= 0.01) return;
    const cx = f.x + dx * span * 0.6;
    const cy = f.y + dy * span * 0.6;
    const ctx = this.ctx;
    ctx.save();
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, span * 0.8);
    g.addColorStop(0, rgba(this.pal.starGlow, 0.13 * k));
    g.addColorStop(0.3, rgba(this.pal.starGlow, 0.05 * k));
    g.addColorStop(0.65, rgba(this.pal.starGlow, 0.012 * k));
    g.addColorStop(1, rgba(this.pal.starGlow, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.restore();
  }

  /** The astrolabe ring: degree graduations just beyond the outermost orbit. */
  private drawGraduation(star: Vec): void {
    const ctx = this.ctx;
    const R = this.proj.orbitRadius(this.proj.outer) * this.cam.scale + 22;
    ctx.save();
    ctx.strokeStyle = rgba(this.pal.ivory1, 0.07);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(star.x, star.y, R, 0, TAU);
    ctx.stroke();
    for (let d = 0; d < 360; d += 5) {
      const major = d % 30 === 0;
      const a = (d * Math.PI) / 180;
      const len = major ? 7 : 3;
      ctx.strokeStyle = rgba(this.pal.ivory1, major ? 0.2 : 0.09);
      ctx.beginPath();
      ctx.moveTo(star.x + Math.cos(a) * R, star.y + Math.sin(a) * R);
      ctx.lineTo(star.x + Math.cos(a) * (R + len), star.y + Math.sin(a) * (R + len));
      ctx.stroke();
    }
    if (this.cam.zoom < 1.6) {
      ctx.fillStyle = rgba(this.pal.ivory1, 0.22);
      ctx.font = `400 9px ${this.pal.fontMono}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (let d = 0; d < 360; d += 90) {
        const a = (d * Math.PI) / 180;
        ctx.fillText(`${d}°`, star.x + Math.cos(a) * (R + 17), star.y + Math.sin(a) * (R + 17));
      }
    }
    ctx.restore();
  }

  private drawBelt(frame: Frame, t: number, star: Vec): void {
    if (this.belt.length === 0) return;
    const rocks = frame.bodies.filter((b) => b.kind === "asteroid_cluster" && b.orbit.parent === null);
    const period = rocks.reduce((s, b) => s + b.orbit.period_ticks, 0) / Math.max(1, rocks.length) || 2000;
    const spin = (TAU * t) / period;
    const ctx = this.ctx;
    const sc = this.cam.scale;
    ctx.save();
    for (const p of this.belt) {
      const r = this.proj.orbitRadius(p.r) * sc;
      const a = p.a + spin;
      ctx.fillStyle = rgba(this.pal.ivory2, p.alpha);
      ctx.fillRect(star.x + Math.cos(a) * r, star.y + Math.sin(a) * r, p.s, p.s);
    }
    ctx.restore();
  }

  private drawOrbits(input: RenderInput, byId: Map<number, Placed>, star: Vec): void {
    const ctx = this.ctx;
    const pal = this.pal;
    ctx.save();
    ctx.lineWidth = 1;
    for (const p of this.placed) {
      const b = p.body;
      const sel = b.id === input.selected || b.id === input.hovered;
      if (b.orbit.parent === null) {
        const R = this.proj.orbitRadius(b.orbit.radius) * this.cam.scale;
        const base = b.intel === "owned" ? 0.13 : b.intel === "surveyed" ? 0.09 : 0.06;
        ctx.strokeStyle = rgba(pal.ivory1, sel && !input.attract ? 0.24 : base);
        ctx.beginPath();
        ctx.arc(star.x, star.y, R, 0, TAU);
        ctx.stroke();
        this.drawTrail(star.x, star.y, R, Math.atan2(p.y - star.y, p.x - star.x), b, sel ? 0.5 : 0.28);
      } else if (p.moonOrbit) {
        const parent = byId.get(b.orbit.parent);
        if (!parent) continue;
        ctx.strokeStyle = rgba(pal.ivory1, sel && !input.attract ? 0.22 : 0.07);
        ctx.beginPath();
        ctx.arc(p.moonOrbit.x, p.moonOrbit.y, p.moonOrbit.r, 0, TAU);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** A held world's colour: its holder's slot (brass for you). */
  private holderColour(b: Body): string | null {
    const f = this.lastFrame;
    return ownerColour(this.owners, ownerOf(b), f ? bodySlot(f, b) : null);
  }

  /** A player's colour by id (an attacker, a fleet's owner). */
  private playerColour(f: Frame, owner: "you" | "rival", id: number | null | undefined): string {
    return ownerColour(this.owners, owner, owner === "you" ? 0 : id === null || id === undefined ? 1 : slotOf(f, id)) ?? this.owners.rival;
  }

  /** A short fading arc behind each body: which way it is going. */
  private drawTrail(cx: number, cy: number, R: number, angle: number, b: Body, strength: number): void {
    const ctx = this.ctx;
    const dir = b.orbit.period_ticks >= 0 ? -1 : 1;
    const span = Math.min(0.5, 26 / Math.max(R, 1));
    const n = 8;
    const col = this.holderColour(b) ?? (b.intel === "obscured" ? this.pal.ivory3 : this.pal.ivory1);
    ctx.save();
    ctx.lineWidth = 1.2;
    for (let i = 0; i < n; i++) {
      const a0 = angle + dir * (span * i) / n;
      const a1 = angle + dir * (span * (i + 1)) / n;
      ctx.strokeStyle = rgba(col, strength * (1 - i / n) * (b.intel === "obscured" ? 0.6 : 1));
      ctx.beginPath();
      ctx.arc(cx, cy, R, Math.min(a0, a1), Math.max(a0, a1));
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawStar(s: Vec, now: number, reduced: boolean): void {
    const ctx = this.ctx;
    const pal = this.pal;
    const z = clamp(Math.pow(this.cam.zoom, 0.4), 0.85, 2.2);
    const breathe = reduced ? 1 : 1 + 0.035 * Math.sin(now / 1500) + 0.014 * Math.sin(now / 470 + 1.3);
    const core = 8.5 * z;
    const glowR = 70 * z * breathe;
    ctx.save();
    const g = ctx.createRadialGradient(s.x, s.y, core * 0.4, s.x, s.y, glowR);
    g.addColorStop(0, rgba(pal.starGlow, 0.42));
    g.addColorStop(0.18, rgba(pal.starGlow, 0.16));
    g.addColorStop(0.5, rgba(pal.starGlow, 0.04));
    g.addColorStop(1, rgba(pal.starGlow, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(s.x, s.y, glowR, 0, TAU);
    ctx.fill();
    // faint corona rays, turning very slowly
    const rot = reduced ? 0 : now / 90000;
    ctx.lineWidth = 1;
    for (let i = 0; i < 16; i++) {
      const a = rot + (i / 16) * TAU;
      const len = core * (2.2 + ((i * 37) % 7) / 4 + (reduced ? 0 : 0.25 * Math.sin(now / 900 + i)));
      const rg = ctx.createLinearGradient(s.x, s.y, s.x + Math.cos(a) * len, s.y + Math.sin(a) * len);
      rg.addColorStop(0, rgba(pal.starCore, 0.18));
      rg.addColorStop(1, rgba(pal.starCore, 0));
      ctx.strokeStyle = rg;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(s.x + Math.cos(a) * len, s.y + Math.sin(a) * len);
      ctx.stroke();
    }
    const cg = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, core);
    cg.addColorStop(0, pal.starCore);
    cg.addColorStop(0.7, rgba(pal.starCore, 0.95));
    cg.addColorStop(1, rgba(pal.starGlow, 0.6));
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(s.x, s.y, core, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  private drawRelays(frame: Frame, byId: Map<number, Placed>, input: RenderInput): void {
    const home = frame.bodies.find((b) => b.is_home);
    if (!home) return;
    const h = byId.get(home.id);
    if (!h) return;
    const ctx = this.ctx;
    const pal = this.pal;
    ctx.save();
    for (const b of frame.bodies) {
      if (b.is_home || b.intel !== "owned") continue;
      const p = byId.get(b.id);
      if (!p) continue;
      if (relayCut(b)) {
        // cut by a raid: the link broken, nothing flowing, and when it comes back
        const dx = p.x - h.x;
        const dy = p.y - h.y;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len;
        const uy = dy / len;
        const a = { x: h.x + ux * (h.r + 6), y: h.y + uy * (h.r + 6) };
        const z = { x: p.x - ux * (p.r + 6), y: p.y - uy * (p.r + 6) };
        const left = b.relay?.restore_ticks;
        const label = left == null ? "RELAY CUT" : `RELAY  ${fmtEta(Math.max(0, left - (input.t - frame.tick)))}`;
        drawCutRelay(ctx, a, z, pal.alert, pal.ink0, pal.fontMono, label);
        continue;
      }
      if (!b.connected) continue;
      const started = this.claims.get(b.id);
      let draw = 1;
      let flare = 0;
      if (started !== undefined) {
        const e = input.now - started - 350;
        draw = input.reducedMotion ? 1 : clamp(e / 1100, 0, 1);
        flare = clamp(1 - (input.now - started - 1450) / 1400, 0, 1);
      }
      if (draw <= 0) continue;
      const dx = p.x - h.x;
      const dy = p.y - h.y;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;
      const x0 = h.x + ux * (h.r + 6);
      const y0 = h.y + uy * (h.r + 6);
      const x1 = h.x + ux * (h.r + 6) + (dx - ux * (h.r + p.r + 12)) * easeOutCubic(draw);
      const y1 = h.y + uy * (h.r + 6) + (dy - uy * (h.r + p.r + 12)) * easeOutCubic(draw);
      ctx.strokeStyle = rgba(this.owners.you, 0.32 + flare * 0.5);
      ctx.lineWidth = 1 + flare * 1.2;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      // the link carries traffic (see flows.ts)
      if (draw >= 1) {
        drawRelayFlow(ctx, pal, {
          frame,
          body: b,
          home: { x: x0, y: y0 },
          colony: { x: x1, y: y1 },
          now: input.now,
          reducedMotion: input.reducedMotion,
        });
      }
    }
    drawHomeFlow(ctx, pal, {
      frame,
      x: h.x,
      y: h.y,
      r: h.r,
      now: input.now,
      reducedMotion: input.reducedMotion,
    });
    ctx.restore();
  }

  private drawTransits(frame: Frame, input: RenderInput, byId: Map<number, Placed>, star: Vec): void {
    const ctx = this.ctx;
    const pal = this.pal;
    this.tagBoxes = [];
    for (const tr of frame.transits) {
      const a = this.proj.screen(tr.origin, tr.depart_tick, this.cam);
      const b = this.proj.screen(tr.destination, tr.arrive_tick, this.cam);
      const salvo = tr.kind === "strike";
      // a salvo flies a high ballistic arc, never a transfer orbit's gentle curve
      const c = transferControl(a, b, star, salvo ? 0.42 : 0.16);
      const span = Math.max(1, tr.arrive_tick - tr.depart_tick);
      const p = clamp((input.t - tr.depart_tick) / span, 0, 1);
      const look = transitLook(tr, frame, pal, this.owners, input.t);
      const col = look.col;
      ctx.save();
      // whole route, dashed
      ctx.setLineDash(look.theirs ? [1, 4] : [2, 5]);
      ctx.strokeStyle = rgba(col, look.threat ? 0.5 : 0.32);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(c.x, c.y, b.x, b.y);
      ctx.stroke();
      ctx.setLineDash([]);
      // travelled portion, solid
      ctx.strokeStyle = rgba(col, 0.7);
      ctx.lineWidth = tr.kind === "assault" || tr.kind === "fleet" ? 1.6 : 1;
      ctx.beginPath();
      const steps = 28;
      for (let i = 0; i <= steps; i++) {
        const q = bezier(a, c, b, (p * i) / steps);
        if (i === 0) ctx.moveTo(q.x, q.y);
        else ctx.lineTo(q.x, q.y);
      }
      ctx.stroke();
      ctx.lineWidth = 1;
      // intercept: where the destination will be on arrival
      const dest = byId.get(tr.destination);
      const dr = dest ? dest.r : 5;
      if (salvo) {
        drawCrosshair(ctx, b, dr, look.threat ? pal.alert : pal.strike, input.now, input.reducedMotion, look.threat);
      } else if (look.threat) {
        drawThreatRing(ctx, b, dr, pal.alert, input.now, input.reducedMotion);
      } else {
        ctx.setLineDash([1.5, 3]);
        ctx.strokeStyle = rgba(col, 0.45);
        ctx.beginPath();
        ctx.arc(b.x, b.y, dr + 4, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      // the craft
      const pos = bezier(a, c, b, p);
      const tan = bezierTangent(a, c, b, Math.min(0.999, Math.max(0.001, p)));
      const ang = Math.atan2(tan.y, tan.x);
      ctx.translate(pos.x, pos.y);
      ctx.rotate(ang);
      if (salvo) {
        drawSalvoHead(ctx, pal.strike, pal.strikeGlow, pal.ink0, tr.strike?.warheads ?? 1);
      } else {
        ctx.fillStyle = col;
        ctx.strokeStyle = pal.ink0;
        ctx.lineWidth = 1.5;
        craftPath(ctx, tr.kind);
        ctx.stroke();
        ctx.fill();
      }
      ctx.restore();
      // ETA tag
      const label = look.label;
      ctx.save();
      ctx.font = `500 10px ${pal.fontMono}`;
      ctx.textBaseline = "middle";
      const nx = -Math.sin(ang);
      const ny = Math.cos(ang);
      const side = ny > 0 ? 1 : -1;
      const left = nx * side >= 0;
      // at a table an opponent's craft is tagged with its owner's mark, not the word RIVAL
      const markW = look.mark !== null ? 11 : 0;
      const lx = pos.x + nx * 13 * side + (left ? markW : 0);
      const ly = pos.y + ny * 13 * side;
      ctx.textAlign = left ? "left" : "right";
      const tw = ctx.measureText(label).width;
      const x0 = left ? lx - 2 - markW : lx - tw - 2 - markW;
      this.tagBoxes.push({ x: x0, y: ly - 8, w: tw + 4 + markW, h: 16 });
      ctx.lineWidth = 3;
      ctx.strokeStyle = rgba(pal.ink0, 0.9);
      ctx.strokeText(label, lx, ly);
      ctx.fillStyle = rgba(look.tag, 0.92);
      ctx.fillText(label, lx, ly);
      if (look.mark !== null) playerGlyph(ctx, look.mark, left ? lx - 6 : lx - tw - 6, ly, 3.2, look.col, pal.ink0);
      ctx.restore();
      // In a world view, an expedition to or from this world that is off
      // screen still shows: a pointer at the edge of the view, with its tag.
      if (this.worldness > 0.5) {
        const viewed = this.focusId ?? this.leaving;
        // a salvo shows from anywhere: it is public, and it can end a world
        if (viewed !== null && (salvo || tr.origin === viewed || tr.destination === viewed)) this.edgeTag(pos, label, look.tag);
      }
    }
  }

  private edgeTag(pos: Vec, label: string, col: string): void {
    const fr = this.free;
    const inset = 28;
    const x0 = fr.x + inset;
    const y0 = fr.y + inset + 64; // clear of the guidance line
    const x1 = fr.x + fr.w - inset;
    const y1 = fr.y + fr.h - inset;
    if (pos.x > x0 && pos.x < x1 && pos.y > y0 && pos.y < y1) return;
    const f = this.cam.focus;
    const dx = pos.x - f.x;
    const dy = pos.y - f.y;
    let t = Infinity;
    if (dx > 0) t = Math.min(t, (x1 - f.x) / dx);
    if (dx < 0) t = Math.min(t, (x0 - f.x) / dx);
    if (dy > 0) t = Math.min(t, (y1 - f.y) / dy);
    if (dy < 0) t = Math.min(t, (y0 - f.y) / dy);
    if (!Number.isFinite(t) || t <= 0) return;
    const ex = f.x + dx * t;
    const ey = f.y + dy * t;
    const ang = Math.atan2(dy, dx);
    const ctx = this.ctx;
    const pal = this.pal;
    const a = this.worldness;
    ctx.save();
    ctx.translate(ex, ey);
    ctx.rotate(ang);
    ctx.strokeStyle = rgba(col, 0.8 * a);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-5, -4);
    ctx.lineTo(0, 0);
    ctx.lineTo(-5, 4);
    ctx.stroke();
    ctx.restore();
    ctx.save();
    ctx.font = `500 10px ${pal.fontMono}`;
    ctx.textBaseline = "middle";
    const right = Math.cos(ang) > 0;
    ctx.textAlign = right ? "right" : "left";
    const lx = ex - Math.cos(ang) * 12;
    const ly = ey - Math.sin(ang) * 12 + (Math.abs(Math.sin(ang)) > 0.7 ? -Math.sign(Math.sin(ang)) * 4 : 0);
    const tw = ctx.measureText(label).width;
    this.tagBoxes.push({ x: right ? lx - tw - 2 : lx - 2, y: ly - 8, w: tw + 4, h: 16 });
    ctx.lineWidth = 3;
    ctx.strokeStyle = rgba(pal.ink0, 0.9 * a);
    ctx.strokeText(label, lx, ly);
    ctx.fillStyle = rgba(col, 0.92 * a);
    ctx.fillText(label, lx, ly);
    ctx.restore();
  }

  /**
   * Bodies as map icons, cross-fading into globes as they grow past the
   * icon sizes. Returns the ones the world view should draw as globes.
   */
  private drawBodies(input: RenderInput, star: Vec): GlobeItem[] {
    const ctx = this.ctx;
    const items: GlobeItem[] = [];
    const viewed = this.focusId ?? this.leaving;
    const seed = input.frame.seed;
    for (const p of this.placed) {
      const b = p.body;
      const pad = p.r * 2 + 40;
      if (p.x < -pad || p.x > this.w + pad || p.y < -pad || p.y > this.h + pad) continue;
      const dx = star.x - p.x;
      const dy = star.y - p.y;
      const d = Math.hypot(dx, dy) || 1;
      // a dead world keeps only its outline: no colour comes back
      let develop = b.destroyed ? 0.12 : b.intel === "obscured" ? 0 : 1;
      const rs = this.reveals.get(b.id);
      if (rs !== undefined) {
        const e = (input.now - rs) / (input.reducedMotion ? 300 : REVEAL_MS);
        if (e >= 1) this.reveals.delete(b.id);
        else develop = easeOutCubic(e);
      }
      if (input.attract) develop = Math.min(develop, 1);
      const k = this.world && !input.attract ? globeness(p.r) : 0;
      const world = this.world ? this.world.params(seed, b) : undefined;
      if (k < 1) {
        ctx.save();
        ctx.globalAlpha = 1 - k;
        drawBody(ctx, { kind: b.kind, id: b.id, x: p.x, y: p.y, r: p.r, lx: dx / d, ly: dy / d, develop, world }, this.pal);
        ctx.restore();
      }
      if (k > 0) {
        items.push({
          body: b,
          x: p.x,
          y: p.y,
          r: p.r,
          k,
          star,
          scan: b.destroyed ? 0.12 : rs !== undefined && b.intel !== "obscured" ? develop : null,
          focus: b.id === viewed,
        });
      }
      if (rs !== undefined && !input.reducedMotion) {
        // the reveal ping
        const e = clamp((input.now - rs) / 1400, 0, 1);
        ctx.save();
        ctx.strokeStyle = rgba(this.pal.ivory1, 0.7 * (1 - e));
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r + 3 + easeOutCubic(e) * 30, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }
    }
    return items;
  }

  private drawMarks(input: RenderInput, byId: Map<number, Placed>): void {
    const ctx = this.ctx;
    const pal = this.pal;
    const destinations = new Set(input.frame.transits.filter((t) => t.owner !== "rival").map((t) => t.destination));
    const channelling = new Map(ascensions(input.frame).filter((a) => a.site).map((a) => [a.site!.id, a] as const));
    for (const p of this.placed) {
      const b = p.body;
      if (p.x < -p.r * 2 - 60 || p.x > this.w + p.r * 2 + 60 || p.y < -p.r * 2 - 60 || p.y > this.h + p.r * 2 + 60) continue;
      // around a globe the rings stand a little further off, like a bezel
      const gk = this.world ? globeness(p.r) : 0;
      const gap = gk * 9;
      ctx.save();
      // a held world wears its holder's colour (brass for the player, the holder's slot colour otherwise) and its mark
      const owner = ownerOf(b);
      const slot = bodySlot(input.frame, b) ?? 0;
      const ownCol = this.holderColour(b);
      if (owner && ownCol) {
        const cs = owner === "you" ? this.claims.get(b.id) : undefined;
        let sweep = 1;
        let ping = 0;
        if (cs !== undefined) {
          const e = (input.now - cs) / (input.reducedMotion ? 200 : 900);
          sweep = easeOutCubic(clamp(e, 0, 1));
          ping = clamp((input.now - cs) / CLAIM_MS, 0, 1);
          if (input.now - cs > CLAIM_MS + 1500) this.claims.delete(b.id);
        }
        const rr = p.r + 4.5 + gap;
        ctx.strokeStyle = rgba(ownCol, 0.85 - 0.4 * gk);
        ctx.lineWidth = 1;
        // a cut relay breaks the holder's ring too; a world still settling after capture wears it dotted
        if (relayCut(b) || (b.disconnected && owner === "you")) ctx.setLineDash([2.5, 3]);
        else if (b.pacifying_ticks !== null) ctx.setLineDash([0.8, 2.6]);
        ctx.beginPath();
        ctx.arc(p.x, p.y, rr, -Math.PI / 2, -Math.PI / 2 + TAU * sweep);
        ctx.stroke();
        ctx.setLineDash([]);
        // the second ring marks the capital: the seat of the sovereign nexus
        if (isCapital(input.frame, b)) {
          ctx.strokeStyle = rgba(ownCol, 0.3);
          ctx.beginPath();
          ctx.arc(p.x, p.y, rr + 3.5, 0, TAU);
          ctx.stroke();
        }
        if (sweep >= 1) playerGlyph(ctx, slot, p.x, p.y - rr, 3.6 + gk * 1.4, ownCol, pal.ink0);
        if (cs !== undefined && ping < 1 && !input.reducedMotion) {
          ctx.strokeStyle = rgba(ownCol, 0.6 * (1 - ping));
          ctx.beginPath();
          ctx.arc(p.x, p.y, rr + easeOutCubic(ping) * 36, 0, TAU);
          ctx.stroke();
        }
      }
      if (b.destroyed) {
        drawDead(ctx, p, p.r + gap, pal.dead);
        ctx.restore();
        continue;
      }
      if (b.overdrive?.on && owner === "you") drawOverdrive(ctx, p, p.r + gap, pal.energy, input.now, input.reducedMotion);
      if (b.disconnected && owner === "you" && b.local_stock) drawIsolated(ctx, p, p.r + gap, ownCol ?? pal.ivory1, pal.ink0);
      const asc = channelling.get(b.id);
      if (asc) drawAscensionMark(ctx, p, p.r + gap, pal.ascend, asc.progress, asc.stalled, input.now, input.reducedMotion);
      this.drawWar(input, p, gap);
      if (b.infrastructure?.some((x) => x.kind === "ascension_complex" && x.level > 0)) {
        const rr = p.r + 4.5 + gap;
        complexMark(ctx, p.x - rr * 0.72, p.y + rr * 0.72, 3.4 + gk * 1.2, pal.ascend, pal.ink0);
      }
      // a singular site, and a remnant still holding its world: small, on the rim
      if (b.site && b.intel !== "obscured") {
        const rr = p.r + 4.5 + gap;
        siteMark(ctx, p.x + rr * 0.72, p.y + rr * 0.72, 3.2 + gk * 1.2, pal.ivory1, pal.ink0);
      }
      if (b.traits?.remnant) {
        ctx.setLineDash([1.5, 2.5]);
        ctx.strokeStyle = rgba(pal.alert, 0.6);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r + 4.5 + gap, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (destinations.has(b.id) && b.id !== input.selected) {
        ctx.setLineDash([2, 3]);
        ctx.strokeStyle = rgba(pal.ivory1, 0.4);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r + 8 + gap, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (b.id === input.hovered && b.id !== input.selected) {
        ctx.strokeStyle = rgba(pal.ivory1, 0.4);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r + 9 + gap, 0, TAU);
        ctx.stroke();
      }
      if (b.id === input.selected) {
        const rr = p.r + 10 + gap * 1.6;
        const rot = input.reducedMotion ? 0 : input.now / 7000;
        ctx.strokeStyle = rgba(pal.ivory1, 0.16);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(p.x, p.y, rr, 0, TAU);
        ctx.stroke();
        ctx.strokeStyle = pal.ivory1;
        ctx.lineWidth = 1.4;
        for (let k = 0; k < 4; k++) {
          const a = rot + Math.PI / 4 + (k * Math.PI) / 2;
          ctx.beginPath();
          ctx.arc(p.x, p.y, rr, a - 0.32, a + 0.32);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
    void byId;
  }

  /**
   * War marks at one world: a siege's cordon (and hold clock), and the
   * forces stationed there as a small mono tally under the rim. The
   * player's are exact; the rival's are the last seen, dimmed and underlined
   * with dashes when the world is out of sensor range.
   */
  private drawWar(input: RenderInput, p: Placed, gap: number): void {
    const b = p.body;
    const ctx = this.ctx;
    const pal = this.pal;
    const c = b.contest;
    if (c) {
      const defending = b.owner === "you";
      const col = this.playerColour(input.frame, c.attacker, c.attacker_id);
      // the sim's hold length when it sends one; otherwise the longest seen
      const len = c.hold_ticks ?? input.holds?.get(b.id) ?? null;
      const left = c.stage === "hold" && c.remaining_ticks !== null && len ? Math.max(0, c.remaining_ticks - (input.t - input.frame.tick)) / len : null;
      drawSiege(ctx, p, p.r + gap, col, c.stage, left, input.now, input.reducedMotion);
      const clock = c.stage === "hold" && c.remaining_ticks !== null ? `  ${fmtEta(Math.max(0, c.remaining_ticks - (input.t - input.frame.tick)))}` : "";
      // between two other players the tag names neither side in words: the attacker's mark leads it, in its colour
      const third = c.attacker !== "you" && !defending;
      const word = c.stage === "hold" ? (defending ? "OCCUPIED" : third ? "HOLD" : "HOLDING") : defending ? "BLOCKADED" : "BLOCKADE";
      const y = p.y - p.r - gap - 24;
      const box = drawTag(ctx, `${word}${clock}`, p.x + (third ? 6 : 0), y, defending ? pal.alert : col, pal.ink0, pal.fontMono, "center");
      if (third) playerGlyph(ctx, slotOf(input.frame, c.attacker_id), box.x - 5, y, 3.4, col, pal.ink0);
      this.tagBoxes.push(third ? { ...box, x: box.x - 11, w: box.w + 11 } : box);
    }
    const f = b.forces;
    if (!hasForces(f) || (b.owner !== "you" && b.owner !== "rival")) return;
    const stale = b.owner === "rival" && !b.in_sensor_range;
    const col = this.holderColour(b) ?? this.owners.rival;
    const text = forcesTag(f).trim();
    const y = p.y + p.r + gap + 13;
    ctx.save();
    ctx.globalAlpha = stale ? 0.55 : 0.95;
    const box = drawTag(ctx, text, p.x, y, col, pal.ink0, pal.fontMono, "center");
    if (stale) {
      ctx.strokeStyle = rgba(col, 0.8);
      ctx.lineWidth = 1;
      ctx.setLineDash([1.5, 2]);
      ctx.beginPath();
      ctx.moveTo(box.x + 2, y + 7);
      ctx.lineTo(box.x + box.w - 2, y + 7);
      ctx.stroke();
    }
    ctx.restore();
    this.tagBoxes.push(box);
  }

  /** The fleet being composed: the route as it would fly, dashed, and while picking, a hint ring under the pointer. */
  private drawComposer(input: RenderInput, byId: Map<number, Placed>, star: Vec): void {
    const c = input.composer;
    if (!c) return;
    const ctx = this.ctx;
    const pal = this.pal;
    const o = c.origin === null ? null : byId.get(c.origin) ?? null;
    const t = c.target === null ? null : byId.get(c.target) ?? null;
    const target = c.target === null ? null : input.frame.bodies.find((b) => b.id === c.target) ?? null;
    const attack = target?.owner === "rival";
    const strike = c.kind === "strike";
    const col = strike ? pal.strike : attack ? pal.alert : this.owners.you;
    ctx.save();
    if (o && t) {
      const ctl = transferControl(o, t, star, strike ? 0.42 : 0.16);
      ctx.setLineDash([5, 5]);
      ctx.lineDashOffset = input.reducedMotion ? 0 : -input.now / 60;
      ctx.strokeStyle = rgba(col, 0.75);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(o.x, o.y);
      ctx.quadraticCurveTo(ctl.x, ctl.y, t.x, t.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = rgba(col, 0.9);
      ctx.beginPath();
      ctx.arc(t.x, t.y, t.r + 12, 0, TAU);
      ctx.stroke();
    }
    if (o) {
      ctx.strokeStyle = rgba(this.owners.you, 0.8);
      ctx.lineWidth = 1.2;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.arc(o.x, o.y, o.r + 12, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (c.picking && input.hovered !== null && input.hovered !== c.origin) {
      const h = byId.get(input.hovered);
      if (h && h.body.intel !== "obscured") {
        ctx.strokeStyle = rgba(h.body.owner === "rival" ? pal.alert : pal.ivory1, 0.8);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(h.x, h.y, h.r + 12, 0, TAU);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawLabels(input: RenderInput, byId: Map<number, Placed>, star: Vec): void {
    const ctx = this.ctx;
    const pal = this.pal;
    const zoom = this.cam.zoom;
    const obstacles: LabelBox[] = [{ x: star.x - 14, y: star.y - 14, w: 28, h: 28 }];
    for (const p of this.placed) {
      // keep labels off bodies and off the rings drawn around them
      const pad = p.body.id === input.selected ? 13 : ownerOf(p.body) ? 6 : 2;
      obstacles.push({ x: p.x - p.r - pad, y: p.y - p.r - pad, w: (p.r + pad) * 2, h: (p.r + pad) * 2 });
    }
    const placedBoxes: LabelBox[] = [...this.tagBoxes];
    const destinations = new Set(input.frame.transits.map((t) => t.destination));
    const ascSites = new Set(ascensions(input.frame).flatMap((a) => (a.site ? [a.site.id] : [])));

    const prio = (p: Placed): number => {
      const b = p.body;
      if (b.id === input.hovered) return 0;
      if (b.id === input.selected) return 1;
      if (b.is_home || ascSites.has(b.id)) return 2;
      if (destinations.has(b.id)) return 3;
      if (ownerOf(b)) return 4;
      if (b.intel === "surveyed") return 5;
      if (b.kind === "gas_giant") return 6;
      if (b.kind === "moon") return 9;
      if (b.kind === "asteroid_cluster") return 8;
      return 7;
    };
    const order = [...this.placed].sort((a, b) => prio(a) - prio(b));
    ctx.save();
    ctx.textBaseline = "alphabetic";
    const viewed = this.focusId ?? this.leaving;
    for (const p of order) {
      const b = p.body;
      if (this.world && b.id === viewed && globeness(p.r) > 0.35) continue;
      const focus = b.id === input.hovered || b.id === input.selected;
      if (!focus) {
        if (b.kind === "moon" && zoom < 1.9 && b.intel === "obscured") continue;
        if (b.kind === "asteroid_cluster" && zoom < 1.25 && b.intel === "obscured" && !destinations.has(b.id)) continue;
      }
      const name = b.name;
      const sub = focus ? subline(b, input.frame) : null;
      const nameSize = b.kind === "moon" || b.kind === "asteroid_cluster" ? 14 : 16;
      ctx.font = `italic 500 ${nameSize}px ${pal.fontSerif}`;
      const nw = ctx.measureText(name).width;
      let sw = 0;
      if (sub) {
        ctx.font = `500 9px ${pal.fontSans}`;
        sw = ctx.measureText(sub).width + sub.length * 1.3;
      }
      const w = Math.max(nw, sw);
      const h = sub ? nameSize + 13 : nameSize;
      const gap = p.r + (b.id === input.selected ? 15 : ownerOf(b) ? 10 : 7);
      const d = gap * 0.72;
      const cands: Array<{ x: number; y: number; align: CanvasTextAlign }> = [
        { x: p.x + gap, y: p.y - h / 2 + 2, align: "left" },
        { x: p.x - gap - w, y: p.y - h / 2 + 2, align: "left" },
        { x: p.x - w / 2, y: p.y + gap - 2, align: "left" },
        { x: p.x - w / 2, y: p.y - gap - h, align: "left" },
        { x: p.x + d, y: p.y - d - h, align: "left" },
        { x: p.x + d, y: p.y + d, align: "left" },
        { x: p.x - d - w, y: p.y - d - h, align: "left" },
        { x: p.x - d - w, y: p.y + d, align: "left" },
      ];
      // prefer the side away from the star so labels fan outwards
      if (p.x < star.x) cands.unshift(cands.splice(1, 1)[0]!);
      // Bodies in the open map keep their labels out from under the panels.
      const fr = this.free;
      const inFree = p.x >= fr.x && p.x <= fr.x + fr.w && p.y >= fr.y && p.y <= fr.y + fr.h;
      const bound = inFree ? { x: fr.x + 2, y: fr.y + 2, x2: fr.x + fr.w - 2, y2: fr.y + fr.h - 2 } : { x: 2, y: 2, x2: this.w - 2, y2: this.h - 2 };
      let chosen: LabelBox | null = null;
      for (const c of cands) {
        const box = { x: c.x - 2, y: c.y - 1, w: w + 4, h: h + 2 };
        if (box.x < bound.x || box.y < bound.y || box.x + box.w > bound.x2 || box.y + box.h > bound.y2) continue;
        const hitsLabel = placedBoxes.some((o) => overlap(o, box));
        const hitsBody = obstacles.some((o, i) => i > 0 && overlap(o, box) && !(Math.abs(o.x + o.w / 2 - p.x) < 0.5 && Math.abs(o.y + o.h / 2 - p.y) < 0.5));
        const hitsStar = overlap(obstacles[0]!, box);
        if (!hitsLabel && !hitsBody && !hitsStar) {
          chosen = box;
          break;
        }
      }
      if (!chosen) {
        if (!focus) continue;
        // a focused body always gets its label: the in-bounds spot that covers least
        let best: LabelBox | null = null;
        let bestCost = Infinity;
        for (const c of cands) {
          const box = { x: c.x - 2, y: c.y - 1, w: w + 4, h: h + 2 };
          const outside = box.x < bound.x || box.y < bound.y || box.x + box.w > bound.x2 || box.y + box.h > bound.y2;
          let cost = outside ? 1e6 : 0;
          for (const o of placedBoxes) cost += overlapArea(o, box);
          for (let i = 0; i < obstacles.length; i++) cost += overlapArea(obstacles[i]!, box) * (i === 0 ? 4 : 1);
          if (cost < bestCost) {
            bestCost = cost;
            best = box;
          }
        }
        chosen = best!;
      }
      placedBoxes.push(chosen);
      const tx = chosen.x + 2;
      const ty = chosen.y + 1 + nameSize * 0.8;
      const colour =
        ownerOf(b) ? pal.ivory1 : b.intel === "surveyed" ? pal.ivory2 : focus ? pal.ivory2 : pal.ivory3;
      ctx.font = `italic 500 ${nameSize}px ${pal.fontSerif}`;
      ctx.textAlign = "left";
      ctx.lineWidth = 3.5;
      ctx.lineJoin = "round";
      ctx.strokeStyle = rgba(pal.ink0, 0.85);
      ctx.strokeText(name, tx, ty);
      ctx.fillStyle = colour;
      ctx.fillText(name, tx, ty);
      if (sub) {
        ctx.font = `500 9px ${pal.fontSans}`;
        setSpacing(ctx, "1.3px");
        ctx.strokeText(sub, tx, ty + 12);
        ctx.fillStyle = this.holderColour(b) ?? pal.ivory3;
        ctx.fillText(sub, tx, ty + 12);
        setSpacing(ctx, "0px");
      }
    }
    ctx.restore();
    void byId;
  }
}

function subline(b: Body, f: Frame): string {
  const cls = KIND_NAME[b.kind].toUpperCase();
  if (b.destroyed) return `DESTROYED · ${cls}`;
  const owner = ownerOf(b);
  const asc = ascensions(f).find((a) => a.site?.id === b.id);
  if (asc) {
    const whose = isTable(f) ? `${nameOf(f, b.owner_id, "rival").toUpperCase()} ASCENSION` : "RIVAL ASCENSION";
    return asc.side === "you" ? `ASCENDING${asc.stalled ? " · INTERRUPTED" : ""} · ${cls}` : `${whose}${asc.stalled ? " · INTERRUPTED" : ""} · ${cls}`;
  }
  const cap = isCapital(f, b);
  if (owner === "you") {
    if (b.contest) return `${b.contest.stage === "hold" ? "OCCUPIED" : "BLOCKADED"} · ${cls}`;
    if (b.pacifying_ticks !== null) return `SETTLING · ${cls}`;
    if (b.disconnected && b.local_stock) return `${cap ? "CAPITAL · " : ""}CUT OFF · ${cls}`;
    if (b.overdrive?.on) return `${cap ? "CAPITAL · " : ""}OVERDRIVE · ${cls}`;
    return cap ? (b.is_home ? `CAPITAL · ${cls}` : `NEW CAPITAL · ${cls}`) : b.is_home ? `HOMEWORLD · ${cls}` : relayCut(b) ? `RELAY CUT · ${cls}` : `YOURS · ${cls}`;
  }
  if (owner === "rival") {
    if (b.contest?.attacker === "you") return `${b.contest.stage === "hold" ? "YOUR HOLD" : "YOUR BLOCKADE"} · ${cls}`;
    if (isTable(f)) {
      // at a table the holder is named; a siege between two others says who is at the gate
      const who = nameOf(f, b.owner_id, "rival").toUpperCase();
      if (b.contest) return `${who} · ${b.contest.stage === "hold" ? "OCCUPIED" : "BLOCKADED"} BY ${nameOf(f, b.contest.attacker_id, "another").toUpperCase()}`;
      return cap ? `${who} CAPITAL · ${cls}` : `${who} · ${cls}`;
    }
    return cap ? `RIVAL CAPITAL · ${cls}` : f.rival?.home === b.id ? `RIVAL HOMEWORLD · ${cls}` : `RIVAL · ${cls}`;
  }
  const dark = isMatch(f.match.mode) && !b.in_sensor_range ? " · OUT OF RANGE" : "";
  if (b.traits?.remnant) return `REMNANT · ${cls}${dark}`;
  if (b.intel === "surveyed") return `SURVEYED · ${cls}${dark}`;
  return `OBSCURED · ${cls}${dark}`;
}

function overlapArea(a: LabelBox, b: LabelBox): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

function overlap(a: LabelBox, b: LabelBox): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function setSpacing(ctx: Ctx, v: string): void {
  const c = ctx as Ctx & { letterSpacing?: string };
  if ("letterSpacing" in c) c.letterSpacing = v;
}

/** The empire mark at map scale: a four-pointed star. */
function markGlyph(ctx: Ctx, x: number, y: number, s: number, fill: string, ink: string): void {
  ctx.save();
  ctx.fillStyle = fill;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y - s);
  ctx.quadraticCurveTo(x, y, x + s, y);
  ctx.quadraticCurveTo(x, y, x, y + s);
  ctx.quadraticCurveTo(x, y, x - s, y);
  ctx.quadraticCurveTo(x, y, x, y - s);
  ctx.closePath();
  ctx.stroke();
  ctx.fill();
  ctx.restore();
}

/**
 * A player's mark at map scale, by colour slot: your four-pointed star, then
 * a hollow diamond, triangle and square, so a held world (and an opponent's
 * craft) is told apart by shape as well as colour.
 */
function playerGlyph(ctx: Ctx, slot: Slot, x: number, y: number, s: number, colour: string, ink: string): void {
  if (slot === 0) markGlyph(ctx, x, y, s, colour, ink);
  else if (slot === 1) rivalGlyph(ctx, x, y, s, colour, ink);
  else hollowGlyph(ctx, slot === 2 ? "triangle" : "square", x, y, s, colour, ink);
}

function hollowGlyph(ctx: Ctx, shape: "triangle" | "square", x: number, y: number, s: number, colour: string, ink: string): void {
  ctx.save();
  ctx.beginPath();
  if (shape === "triangle") {
    const r = s * 0.95;
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r * 0.95, y + r * 0.72);
    ctx.lineTo(x - r * 0.95, y + r * 0.72);
  } else {
    const r = s * 0.68;
    ctx.rect(x - r, y - r, r * 2, r * 2);
  }
  ctx.closePath();
  ctx.lineJoin = "round";
  ctx.fillStyle = ink;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fill();
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.restore();
}

/** The rival's mark: a hollow diamond, so a held world is told apart by shape as well as colour. */
function rivalGlyph(ctx: Ctx, x: number, y: number, s: number, colour: string, ink: string): void {
  const r = s * 0.85;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r, y);
  ctx.closePath();
  ctx.fillStyle = ink;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fill();
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.restore();
}
