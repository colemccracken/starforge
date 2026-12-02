/**
 * The world view's rendering layers: globes on a WebGL2 canvas (or a Canvas
 * 2D fallback), and a 2D overlay for things that orbit or mark the surface.
 * The map renderer hands it the bodies that are big enough to be globes.
 */
import type { Body, Frame, InfraKind, Owner } from "../sim/contract";
import type { Vec } from "../lib/orbit";
import { KIND_NAME } from "../lib/format";
import { hexRgb, rgba } from "../map/palette";
import { apply, axisAngle, bodyToView, lightVector, spinAngle, transpose, type Mat3, type Vec3 } from "./astro";
import { GlobeGL, type GlobeDraw, type GlobeSingular, type GlobeSite } from "./gl";
import { GlobeCanvas } from "./canvas2d";
import { hasSurface, ownerOf, rubble, worldParams, type Speck, type WorldParams } from "./params";
import { ownerColour, ownerColours, readWorldTokens, shaderPalette, type WorldTokens } from "./palette";
import { bodySlot } from "../lib/players";
import {
  KIND_INDEX,
  SKIM_ALT,
  familyOnWorld,
  familyScale,
  groundSites,
  orbitSlots,
  siteLooks,
  siteRadius,
  slotPosition,
  type GroundSite,
  type OrbitSlot,
  type SiteLook,
} from "./sites";
import { SINGULAR_INDEX, furnaceGlow, singularLight, singularOf, type Singular } from "./singular";
import { setActiveWorld, type SitePosition } from "./api";
import { ascensions } from "../lib/ascension";

type Ctx = CanvasRenderingContext2D;
const TAU = Math.PI * 2;

export interface GlobeItem {
  body: Body;
  /** Centre and radius on screen, CSS px. */
  x: number;
  y: number;
  r: number;
  /** 0 = still a map icon, 1 = fully a globe. */
  k: number;
  /** Star position on screen. */
  star: Vec;
  /** Survey develop progress 0..1 while a reveal plays, else null. */
  scan: number | null;
  /** The world being viewed. */
  focus: boolean;
}

export interface WorldInput {
  frame: Frame;
  items: GlobeItem[];
  t: number;
  now: number;
  reduced: boolean;
}

/** Everything about one globe this frame. */
export interface Prepared {
  item: GlobeItem;
  params: WorldParams;
  spin: number;
  /** Body -> view with and without spin. */
  bv: Mat3;
  bv0: Mat3;
  light: Vec3;
  sun2: [number, number];
  looks: SiteLook[];
  ground: GroundSite[];
  slots: OrbitSlot[];
  scan: number;
  alpha: number;
  /** Who holds the world, as far as the player knows. */
  owner: Owner | null;
  /** The holder's colour slot (lib/players), so each opponent's world wears its own colour. */
  slot: number | null;
  /** The contract's singular Site on this world, when known. */
  singular: Singular | null;
  /** Asteroid clusters: the rubble round them. */
  specks: readonly Speck[];
}

/** Families that light up the ground or circle in orbit. "owner" is the holder's colour. */
const FAMILY_COLOUR: Record<InfraKind, "energy" | "capacity" | "owner" | "ivory2"> = {
  command_nexus: "owner",
  energy_producer: "energy",
  datacenter: "capacity",
  mining_site: "ivory2",
  relay_uplink: "owner",
  shipyard_ring: "owner",
  military_works: "ivory2",
  ground_defense_site: "ivory2",
  ascension_complex: "owner",
  defense_lattice: "owner",
  sensor_array: "owner",
  compute_platform: "capacity",
  harvest_platform: "ivory2",
  strategic_arsenal: "ivory2",
};

const NO_SPECKS: readonly Speck[] = Object.freeze([]);

function unit(hex: string): [number, number, number] {
  const [r, g, b] = hexRgb(hex);
  return [r / 255, g / 255, b / 255];
}

function traitsSig(p: WorldParams): string {
  const t = p.traits;
  return p.known ? `${t.ore}:${t.energy}:${t.rugged}:${t.hazard}:${t.remnant}` : "x";
}

export class WorldView {
  private gl: GlobeGL | null = null;
  private fallback: GlobeCanvas;
  private fx: Ctx;
  private tokens: WorldTokens;
  /** Shader palettes by giant tint and holder (the EMPIRE slot is the holder's colour). */
  private pals = new Map<string, Float32Array>();
  private paramsCache = new Map<string, WorldParams>();
  private groundCache = new Map<string, GroundSite[]>();
  private slotCache = new Map<number, OrbitSlot[]>();
  private singularCache = new Map<string, Singular | null>();
  private rubbleCache = new Map<number, Speck[]>();
  private sites = new Map<number, Map<InfraKind, SitePosition>>();
  private w = 1;
  private h = 1;
  private dpr = 1;
  private fxDirty = true;
  private captionKey = "";
  private captionShown = false;
  private captionW = 0;
  private captionH = 0;
  private readonly pauseWhenHidden =
    typeof document !== "undefined" && !(import.meta.env.DEV && typeof location !== "undefined" && location.search.includes("timerloop"));

  constructor(
    private readonly glCanvas: HTMLCanvasElement,
    private readonly fxCanvas: HTMLCanvasElement,
    private readonly caption: HTMLElement,
  ) {
    const fx = fxCanvas.getContext("2d");
    if (!fx) throw new Error("Canvas 2D is not available");
    this.fx = fx;
    this.tokens = readWorldTokens();
    this.fallback = new GlobeCanvas(this.tokens);
    const forceCanvas = typeof location !== "undefined" && /[?&]globe=2d\b/.test(location.search);
    if (!forceCanvas) {
      try {
        this.gl = new GlobeGL(glCanvas);
        this.gl.onLost = () => {
          this.glCanvas.style.visibility = "hidden";
        };
        this.gl.onRestored = () => {
          this.glCanvas.style.visibility = "";
        };
      } catch (err) {
        console.warn("[starforge] globe: WebGL2 unavailable, using the 2D fallback", err);
        this.gl = null;
      }
    }
    if (!this.gl) glCanvas.style.display = "none";
    setActiveWorld(this);
  }

  /** Which renderer is drawing globes right now. */
  get mode(): "webgl" | "canvas" {
    return this.gl && !this.gl.lost ? "webgl" : "canvas";
  }

  dispose(): void {
    setActiveWorld(null);
  }

  refreshTokens(): void {
    this.tokens = readWorldTokens();
    this.pals.clear();
    this.fallback = new GlobeCanvas(this.tokens);
    this.gl?.flush();
  }

  private palFor(warm: boolean, owner: Owner | null, slot: number | null): Float32Array {
    const key = `${warm ? "w" : "c"}:${owner ?? "-"}:${slot ?? "-"}`;
    let p = this.pals.get(key);
    if (!p) {
      p = shaderPalette(this.tokens, warm, owner ?? "you", slot);
      this.pals.set(key, p);
    }
    return p;
  }

  /** The holder's colour, from the one place owners become colours. */
  ownerColour(owner: Owner | null, slot: number | null = null): string | null {
    return ownerColour(ownerColours(this.tokens), owner, slot);
  }

  get worldTokens(): WorldTokens {
    return this.tokens;
  }

  resize(w: number, h: number, dpr: number): void {
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    this.dpr = dpr;
    this.fxCanvas.width = Math.round(this.w * dpr);
    this.fxCanvas.height = Math.round(this.h * dpr);
    this.fxCanvas.style.width = `${this.w}px`;
    this.fxCanvas.style.height = `${this.h}px`;
    this.gl?.resize(this.w, this.h, dpr);
    this.fxDirty = true;
  }

  params(seed: number, body: Body): WorldParams {
    const tr = body.traits;
    const key = `${seed}:${body.id}:${body.kind}:${body.intel}:${tr ? `${tr.richness}${tr.energy_potential}${tr.build_capacity}${tr.hazard ? 1 : 0}${tr.remnant ? 1 : 0}` : "-"}`;
    let p = this.paramsCache.get(key);
    if (!p) {
      if (this.paramsCache.size > 200) this.paramsCache.clear();
      p = worldParams(seed, body);
      this.paramsCache.set(key, p);
    }
    return p;
  }

  private ground(p: WorldParams): GroundSite[] {
    const key = `${p.seed}`;
    let g = this.groundCache.get(key);
    if (!g) {
      g = groundSites(p);
      this.groundCache.set(key, g);
    }
    return g;
  }

  /** The known singular site, and the ground sites with a dormant array standing in for the datacenter. */
  private singularAndGround(p: WorldParams, b: Body): { singular: Singular | null; ground: GroundSite[] } {
    const base = this.ground(p);
    // the real wasm does not send `site` yet: missing means none
    const site = b.site ?? null;
    const sKey = `${p.seed}:${p.known ? 1 : 0}:${site ? site.kind : "-"}`;
    let singular = this.singularCache.get(sKey);
    if (singular === undefined) {
      if (this.singularCache.size > 200) this.singularCache.clear();
      singular = singularOf(p, site, base);
      this.singularCache.set(sKey, singular);
    }
    if (singular?.kind !== "dormant_array") return { singular, ground: base };
    // the array is a pre-built datacenter: the player's datacenter is that lattice
    const gKey = `${p.seed}:array`;
    let g = this.groundCache.get(gKey);
    if (!g) {
      const dir = singular.dir;
      g = base.map((s) => (s.kind === "datacenter" ? { ...s, dir, lat: Math.asin(dir[1]), lon: Math.atan2(dir[2], dir[0]) } : s));
      this.groundCache.set(gKey, g);
    }
    return { singular, ground: g };
  }

  private specks(p: WorldParams): readonly Speck[] {
    if (p.cls !== "rocks") return NO_SPECKS;
    let s = this.rubbleCache.get(p.seed);
    if (!s) {
      s = rubble(p.seed);
      this.rubbleCache.set(p.seed, s);
    }
    return s;
  }

  private slots(p: WorldParams): OrbitSlot[] {
    let s = this.slotCache.get(p.seed);
    if (!s) {
      s = orbitSlots(p);
      this.slotCache.set(p.seed, s);
    }
    return s;
  }

  prepare(input: WorldInput): Prepared[] {
    const out: Prepared[] = [];
    for (const item of input.items) {
      const b = item.body;
      const params = this.params(input.frame.seed, b);
      const spin = spinAngle(params, input.t, input.reduced);
      const light = lightVector({ x: item.x, y: item.y }, item.star);
      const l2 = Math.hypot(light[0], light[1]) || 1;
      // industry is only known on the player's own worlds; a family the kind cannot hold is never drawn
      const looks = b.intel === "owned" ? siteLooks(b.infrastructure, input.now, input.reduced, b.id).filter((l) => familyOnWorld(params.cls, l.kind)) : [];
      const { singular, ground } = this.singularAndGround(params, b);
      out.push({
        item,
        params,
        spin,
        bv: bodyToView(params, spin),
        bv0: bodyToView(params, 0),
        light,
        sun2: [light[0] / l2, light[1] / l2],
        looks,
        ground,
        slots: this.slots(params),
        scan: item.scan === null ? 1 : Math.max(0, Math.min(1, item.scan)),
        alpha: item.k,
        owner: ownerOf(b),
        slot: bodySlot(input.frame, b),
        singular,
        specks: this.specks(params),
      });
    }
    return out;
  }

  /**
   * Behind the globes, on the map canvas: the far halves of orbiting
   * platforms and their paths (the globe covers what it should).
   */
  drawBehind(ctx: Ctx, prepared: readonly Prepared[], input: WorldInput): void {
    for (const p of prepared) {
      this.drawRubble(ctx, p, input, "back");
      this.drawOrbiters(ctx, p, input, "back");
    }
  }

  render(prepared: readonly Prepared[], input: WorldInput): void {
    // A hidden tab does no globe work at all (rAF stops there anyway; this
    // also covers timer-driven loops). The dev `?timerloop` aid exists to keep
    // rendering in a throttled, hidden pane, so it keeps the globes too.
    if (this.pauseWhenHidden && document.visibilityState === "hidden") return;
    this.sites.clear();
    if (prepared.length === 0) {
      this.gl?.clear();
      if (this.fxDirty) {
        this.fx.setTransform(1, 0, 0, 1, 0, 0);
        this.fx.clearRect(0, 0, this.fxCanvas.width, this.fxCanvas.height);
        this.fxDirty = false;
      }
      this.setCaption(null, input);
      return;
    }
    const fx = this.fx;
    fx.setTransform(1, 0, 0, 1, 0, 0);
    fx.clearRect(0, 0, this.fxCanvas.width, this.fxCanvas.height);
    fx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.fxDirty = true;

    if (this.mode === "webgl") {
      this.gl!.render(prepared.map((p) => this.toDraw(p, input)));
    } else {
      this.gl?.clear();
      for (const p of [...prepared].sort((a, b) => b.item.r - a.item.r)) this.fallback.draw(fx, p, input);
    }
    const channelling = ascensions(input.frame);
    for (const p of prepared) {
      this.drawLimbMarks(fx, p);
      this.drawRubble(fx, p, input, "front");
      this.drawOrbiters(fx, p, input, "front");
      this.drawGroundMarks(fx, p, input);
      this.drawAscension(fx, p, input, channelling.find((a) => a.site?.id === p.item.body.id) ?? null);
      this.recordSites(p, input);
    }
    this.setCaption(prepared.find((p) => p.item.focus) ?? null, input, prepared);
  }

  // ----------------------------------------------------------------- webgl

  private toDraw(p: Prepared, input: WorldInput): GlobeDraw {
    const { item, params } = p;
    const reduced = input.reduced;
    const sites: GlobeSite[] = [];
    if (hasSurface(params.cls)) {
      for (const look of p.looks) {
        const g = p.ground.find((s) => s.kind === look.kind);
        if (!g || look.level <= 0) continue;
        const radius = siteRadius(look.kind, look.level) * familyScale(params.cls, look.kind);
        sites.push({ dir: g.dir, kind: KIND_INDEX[look.kind], level: look.level, intensity: look.intensity, radius });
      }
    }
    const singular = this.singularDraw(p);
    // a world someone else holds shows their lights (we do not see their industry)
    const heldHex = p.owner !== null && p.owner !== "you" && params.known ? this.ownerColour(p.owner, p.slot) : null;
    const held: GlobeDraw["held"] = heldHex ? [...unit(heldHex), 1] : null;
    // on a habitable world the array and the vein sit on land
    const landSites = params.cls === "habitable" ? p.ground.map((g) => g.dir) : [];
    if (params.cls === "habitable" && p.singular && p.singular.kind !== "tidal_furnace") landSites.push(p.singular.dir);
    const cloudSpin = reduced ? params.spinPhase + 0.7 : p.spin * 1.06 + input.t * 0.0009;
    const rockMats = params.rocks.map((r) => transpose(axisAngle(r.axis, r.phase + (reduced ? 0 : (TAU * input.t) / r.period))));
    const storm = params.storm ? stormDir(params.storm.lat, params.storm.lon) : null;
    const atmo = params.cls === "habitable" ? 1 : params.cls === "giant" ? 0.55 : params.cls === "ice" ? 0.35 : params.cls === "volcanic" ? 0.25 : 0;
    const dpr = this.dpr;
    return {
      key: `${params.seed}|${params.cls}|${params.warm ? "w" : "c"}|${traitsSig(params)}|${p.singular?.kind ?? ""}`,
      params,
      palette: this.palFor(params.warm, p.owner, p.slot),
      landSites,
      storm,
      x: item.x,
      y: item.y,
      r: item.r,
      alpha: p.alpha,
      light: p.light,
      sun2: p.sun2,
      m: transpose(p.bv),
      mc: transpose(bodyToView(params, cloudSpin)),
      mi: transpose(p.bv0),
      ringN: apply(p.bv0, [0, 1, 0]),
      scan: p.scan,
      fade: reduced,
      // nothing drifts under reduced motion: aurora curtains, pulses and grain hold still
      time: reduced ? 0 : input.t,
      wall: reduced ? 0 : input.now / 1000,
      atmo,
      sites,
      singular,
      held,
      rockMats,
      want: item.r * dpr * 1.8,
    };
  }

  private singularDraw(p: Prepared): GlobeSingular | null {
    const s = p.singular;
    if (!s) return null;
    const site = p.item.body.site ?? null;
    const dcBuilt = p.looks.some((l) => l.kind === "datacenter" && l.level > 0);
    const light = singularLight(s.kind, p.owner, dcBuilt);
    const pal = this.tokens.map;
    const hex = light.colour === "owner" ? this.ownerColour(p.owner, p.slot) : light.colour === "capacity" ? pal.capacity : null;
    return {
      kind: SINGULAR_INDEX[s.kind],
      dir: s.dir,
      radius: s.radius,
      cell: s.cell,
      glow: s.kind === "tidal_furnace" ? furnaceGlow(site) : 0,
      lit: light.lit,
      colour: hex ? unit(hex) : [0, 0, 0],
    };
  }

  // --------------------------------------------------------------- overlay

  /** Obscured worlds keep the map's language: a dashed limb, because the detail is not real yet. */
  private drawLimbMarks(ctx: Ctx, p: Prepared): void {
    const { item, params } = p;
    const hiddenShare = params.known ? 1 - p.scan : 1;
    if (hiddenShare <= 0.01) return;
    const pal = this.tokens.map;
    ctx.save();
    ctx.globalAlpha = p.alpha * hiddenShare;
    ctx.strokeStyle = rgba(pal.ivory3, 0.75);
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 5]);
    ctx.beginPath();
    if (params.cls === "rocks") ctx.arc(item.x, item.y, item.r * 1.42, 0, TAU);
    else ctx.arc(item.x, item.y, item.r + 2.5, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  private colourOf(kind: InfraKind, owner: Owner | null, slot: number | null = null): string {
    const pal = this.tokens.map;
    const c = FAMILY_COLOUR[kind];
    return c === "energy" ? pal.energy : c === "capacity" ? pal.capacity : c === "owner" ? (this.ownerColour(owner, slot) ?? pal.ivory2) : pal.ivory2;
  }

  /**
   * Asteroid clusters sit in rubble: grains in a tilted disc drifting round
   * the rocks. Grains well in front go on the overlay; the rest go on the map
   * canvas underneath, where the rocks hide whichever they pass behind.
   */
  private drawRubble(ctx: Ctx, p: Prepared, input: WorldInput, half: "front" | "back"): void {
    if (p.specks.length === 0 || p.alpha < 0.03 || p.item.r < 14) return;
    const { item, params } = p;
    const pal = this.tokens.map;
    const R = item.r;
    const seen = params.known ? p.scan : 0;
    // stones, not sparks: rock-coloured, dark, brighter on the sunward side
    const [cr, cg, cb] = hexRgb(seen > 0.5 ? pal.asteroid : pal.ivory3);
    const L = p.light;
    ctx.save();
    for (let i = 0; i < p.specks.length; i++) {
      const s = p.specks[i]!;
      const a = s.a + (input.reduced ? 0 : s.rate * input.t);
      const v = apply(p.bv0, [Math.cos(a) * s.d, s.h, Math.sin(a) * s.d]);
      if ((half === "front") !== v[2] > 0.5) continue;
      const rad = Math.max(0.6, s.s * R);
      const len = Math.hypot(v[0], v[1], v[2]) || 1;
      const lit = 0.3 + 0.7 * Math.max(0, (v[0] * L[0] + v[1] * L[1] + v[2] * L[2]) / len);
      const k = (0.25 + 0.6 * lit) * s.tone * (0.6 + 0.4 * seen);
      const alpha = p.alpha * Math.min(1, rad * 0.9);
      if (alpha < 0.03) continue;
      ctx.fillStyle = `rgba(${Math.round(cr * k)},${Math.round(cg * k)},${Math.round(cb * k)},${alpha.toFixed(3)})`;
      const x = item.x + v[0] * R;
      const y = item.y - v[1] * R;
      ctx.beginPath();
      if (rad < 1.6) ctx.arc(x, y, rad, 0, TAU);
      else {
        // a lumpy little polygon, turning slowly
        const spin = s.a * 3 + (input.reduced ? 0 : input.t * s.rate * 4);
        for (let c = 0; c < 5; c++) {
          const ang = spin + (c * TAU) / 5;
          const rr = rad * (0.75 + 0.35 * Math.sin(i * 12.9898 + c * 78.233));
          if (c === 0) ctx.moveTo(x + Math.cos(ang) * rr, y + Math.sin(ang) * rr);
          else ctx.lineTo(x + Math.cos(ang) * rr, y + Math.sin(ang) * rr);
        }
        ctx.closePath();
      }
      ctx.fill();
    }
    ctx.restore();
  }

  /** A skimmer's wake: a short glowing streak behind it, low over the cloud tops. */
  private drawWake(ctx: Ctx, p: Prepared, slot: OrbitSlot, col: string, on: number, input: WorldInput, half: "front" | "back"): void {
    const { item, params } = p;
    const a0 = slot.phase + (input.reduced ? 0 : (TAU * input.t) / slot.period);
    const steps = 16;
    const span = 0.85;
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(1, item.r * 0.008);
    let prev = slotPosition(params, { ...slot, phase: a0 }, 0, true);
    for (let i = 1; i <= steps; i++) {
      const v = slotPosition(params, { ...slot, phase: a0 - (span * i) / steps }, 0, true);
      if ((half === "front") === prev[2] > 0) {
        ctx.strokeStyle = rgba(col, 0.55 * on * (1 - i / steps));
        ctx.beginPath();
        ctx.moveTo(item.x + prev[0] * item.r, item.y - prev[1] * item.r);
        ctx.lineTo(item.x + v[0] * item.r, item.y - v[1] * item.r);
        ctx.stroke();
      }
      prev = v;
    }
    ctx.restore();
  }

  /** Families in orbit: the orbital installations, and all industry on worlds without ground. */
  private orbiting(p: Prepared): Array<{ slot: OrbitSlot; look: SiteLook }> {
    const b = p.item.body;
    if (b.intel !== "owned") return [];
    const out: Array<{ slot: OrbitSlot; look: SiteLook }> = [];
    for (const look of p.looks) {
      if (look.level <= 0 && look.project === null) continue;
      if (look.kind === "relay_uplink" && !b.connected) continue;
      const slot = p.slots.find((s) => s.kind === look.kind);
      if (slot) out.push({ slot, look });
    }
    return out;
  }

  private drawOrbiters(ctx: Ctx, p: Prepared, input: WorldInput, half: "front" | "back"): void {
    const list = this.orbiting(p);
    if (list.length === 0) return;
    const { item, params } = p;
    const pal = this.tokens.map;
    const R = item.r;
    ctx.save();
    ctx.globalAlpha = p.alpha;
    for (const { slot, look } of list) {
      // the path: a faint ellipse, split into near and far halves
      ctx.strokeStyle = rgba(pal.ivory1, 0.1);
      ctx.lineWidth = 1;
      ctx.beginPath();
      const steps = 72;
      let pen = false;
      for (let i = 0; i <= steps; i++) {
        const probe = { ...slot, phase: (i / steps) * TAU };
        const v = slotPosition(params, probe, 0, true);
        const front = v[2] > 0;
        const want = half === "front" ? front : !front;
        const x = item.x + v[0] * R;
        const y = item.y - v[1] * R;
        if (want) {
          if (!pen) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
          pen = true;
        } else pen = false;
      }
      ctx.stroke();
      const col = this.colourOf(look.kind, p.owner, p.slot);
      const on = look.offline ? 0 : look.intensity;
      // a gas giant works its atmosphere from low orbit: the skimmers leave a wake
      if (slot.alt < SKIM_ALT && on > 0) this.drawWake(ctx, p, slot, col, on, input, half);
      // the platform itself
      const v = slotPosition(params, slot, input.t, input.reduced);
      const front = v[2] > 0;
      if ((half === "front") !== front) continue;
      const x = item.x + v[0] * R;
      const y = item.y - v[1] * R;
      const s = Math.max(1.8, Math.min(4.2, R * 0.02));
      const lit = 0.55 + 0.45 * Math.max(0, (v[0] * p.light[0] + v[1] * p.light[1] + v[2] * p.light[2]) / Math.max(1e-6, Math.hypot(v[0], v[1], v[2])));
      ctx.save();
      ctx.translate(x, y);
      if (look.kind === "relay_uplink") {
        // a small satellite: body and two panels across its path
        ctx.strokeStyle = rgba(this.ownerColour(p.owner, p.slot) ?? pal.ivory2, 0.55 + 0.4 * lit);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(-s * 1.9, 0);
        ctx.lineTo(s * 1.9, 0);
        ctx.stroke();
      }
      ctx.fillStyle = on > 0 ? rgba(col, 0.35 + 0.6 * on * lit) : rgba(pal.ink0, 0.9);
      ctx.strokeStyle = on > 0 ? rgba(col, 0.9) : rgba(pal.ivory4, 0.9);
      ctx.lineWidth = 1;
      platformShape(ctx, look.kind, s);
      ctx.restore();
      if (look.project !== null) this.projectRing(ctx, x, y, s * 2.6, look.project, input);
      if (look.offline) this.alertTick(ctx, x, y, s + 3, item.x, item.y);
    }
    ctx.restore();
  }

  /** Work in progress: a faint ring with the progress drawn brighter, breathing slowly. */
  private projectRing(ctx: Ctx, x: number, y: number, rr: number, progress: number, input: WorldInput): void {
    const pal = this.tokens.map;
    const breathe = input.reduced ? 0.8 : 0.6 + 0.4 * (0.5 + 0.5 * Math.sin(input.now / 600));
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = rgba(pal.ivory1, 0.22 * breathe);
    ctx.beginPath();
    ctx.arc(x, y, rr, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = rgba(pal.ivory1, 0.85 * breathe);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(x, y, rr, -Math.PI / 2, -Math.PI / 2 + TAU * Math.max(0.02, progress));
    ctx.stroke();
    ctx.restore();
  }

  /** Offline: a small alert tick pointing out from the globe. */
  private alertTick(ctx: Ctx, x: number, y: number, off: number, cx: number, cy: number): void {
    const pal = this.tokens.map;
    let dx = x - cx;
    let dy = y - cy;
    const l = Math.hypot(dx, dy);
    if (l < 1e-3) {
      dx = 0;
      dy = -1;
    } else {
      dx /= l;
      dy /= l;
    }
    ctx.save();
    ctx.strokeStyle = pal.alert;
    ctx.lineWidth = 1.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x + dx * off, y + dy * off);
    ctx.lineTo(x + dx * (off + 6), y + dy * (off + 6));
    ctx.stroke();
    ctx.fillStyle = pal.alert;
    ctx.beginPath();
    ctx.arc(x + dx * (off + 9.5), y + dy * (off + 9.5), 1.3, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  /** Project rings and alert ticks for ground sites facing the viewer. */
  private drawGroundMarks(ctx: Ctx, p: Prepared, input: WorldInput): void {
    if (!hasSurface(p.params.cls) || p.looks.length === 0 || p.alpha < 0.05) return;
    const { item } = p;
    ctx.save();
    ctx.globalAlpha = p.alpha;
    for (const look of p.looks) {
      if (look.project === null && !look.offline) continue;
      const g = p.ground.find((s) => s.kind === look.kind);
      if (!g) continue;
      const v = apply(p.bv, g.dir);
      if (v[2] < 0.08) continue;
      const fade = Math.min(1, (v[2] - 0.08) / 0.2);
      const x = item.x + v[0] * item.r;
      const y = item.y - v[1] * item.r;
      ctx.globalAlpha = p.alpha * fade;
      if (look.project !== null) {
        // a ring on the surface, foreshortened like the ground it sits on
        const rad = siteRadius(look.kind, Math.max(1, look.level)) * 1.5;
        this.surfaceRing(ctx, p, g.dir, rad, look.project, input);
      }
      if (look.offline) this.alertTick(ctx, x, y, 4, item.x, item.y);
    }
    ctx.restore();
  }

  /**
   * The ascension complex as a landmark: a spire standing out of the ground
   * beside the datacenter it needs. While a sequence channels through it, a
   * beam rises from the spire and rings climb it; interrupted, the beam goes
   * dark and dashed. The rival's site shows the beam alone (its industry is
   * not ours to see).
   */
  private drawAscension(ctx: Ctx, p: Prepared, input: WorldInput, asc: { progress: number | null; stalled: boolean } | null): void {
    if (!hasSurface(p.params.cls) || p.alpha < 0.05) return;
    const built = p.looks.find((l) => l.kind === "ascension_complex" && l.level > 0);
    if (!built && !asc) return;
    const dc = p.ground.find((g) => g.kind === "datacenter") ?? p.ground[0];
    if (!dc) return;
    // a little way from the datacenter, toward the equator
    const off: Vec3 = norm([dc.dir[0] * 0.94, dc.dir[1] * 0.8, dc.dir[2] * 0.94 + 0.18]);
    const v = apply(p.bv, off);
    const { item } = p;
    const pal = this.tokens.map;
    const col = pal.ascend;
    const toScreen = (k: number) => ({ x: item.x + v[0] * item.r * k, y: item.y - v[1] * item.r * k });
    const planar = Math.hypot(v[0], v[1]);
    // where the radial line clears the disc when the base is on the far side
    const k0 = v[2] >= 0 ? 1 : planar > 1e-3 ? Math.max(1, 1 / planar) : Infinity;
    ctx.save();
    ctx.globalAlpha = p.alpha;
    ctx.lineCap = "round";
    if (asc) {
      const reach = 1.9;
      if (k0 < reach) {
        const a = toScreen(k0);
        const b = toScreen(reach);
        const grad = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
        const strength = asc.stalled ? 0.25 : 0.75;
        grad.addColorStop(0, rgba(col, strength));
        grad.addColorStop(1, rgba(col, 0));
        ctx.strokeStyle = grad;
        ctx.lineWidth = asc.stalled ? 1 : 2.2;
        if (asc.stalled) ctx.setLineDash([3, 5]);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.setLineDash([]);
        if (!asc.stalled && !input.reduced) {
          // rings climbing the beam, foreshortened across it
          const ang = Math.atan2(-(v[1]), v[0]);
          for (let i = 0; i < 3; i++) {
            const e = ((input.now / 2400 + i / 3) % 1 + 1) % 1;
            const k = k0 + (reach - k0) * e;
            const c = toScreen(k);
            ctx.strokeStyle = rgba(col, 0.6 * (1 - e));
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.ellipse(c.x, c.y, 3 + 5 * (1 - e), (3 + 5 * (1 - e)) * Math.max(0.25, Math.abs(v[2])), ang + Math.PI / 2, 0, TAU);
            ctx.stroke();
          }
        }
      }
    }
    if (built && v[2] > 0.05) {
      // the spire: a short radial stroke with a lit tip, on a foreshortened base
      const fade = Math.min(1, (v[2] - 0.05) / 0.2);
      ctx.globalAlpha = p.alpha * fade;
      const base = toScreen(1);
      const tip = toScreen(1.16);
      ctx.strokeStyle = rgba(pal.ink0, 0.8);
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(base.x, base.y);
      ctx.lineTo(tip.x, tip.y);
      ctx.stroke();
      ctx.strokeStyle = rgba(col, built.intensity > 0 ? 0.95 : 0.4);
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = rgba(col, built.intensity > 0 ? 1 : 0.4);
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 2.2, 0, TAU);
      ctx.fill();
      if (asc && !asc.stalled) {
        ctx.fillStyle = rgba(col, 0.25);
        ctx.beginPath();
        ctx.arc(tip.x, tip.y, 6 + (input.reduced ? 0 : 2 * Math.sin(input.now / 500)), 0, TAU);
        ctx.fill();
      }
      ctx.strokeStyle = rgba(col, 0.6);
      ctx.lineWidth = 1;
      this.surfaceRing(ctx, p, off, 0.07, asc?.progress ?? 1, input, col);
      if (built.offline) this.alertTick(ctx, base.x, base.y, 4, item.x, item.y);
    }
    ctx.restore();
  }

  private surfaceRing(ctx: Ctx, p: Prepared, c: Vec3, rad: number, progress: number, input: WorldInput, colour?: string): void {
    const pal = this.tokens.map;
    const { item } = p;
    const ref: Vec3 = Math.abs(c[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
    const e1 = norm(cross(ref, c));
    const e2 = cross(c, e1);
    const t = Math.tan(rad);
    const pts: Array<{ x: number; y: number; z: number }> = [];
    const n = 48;
    for (let i = 0; i <= n; i++) {
      const a = -Math.PI / 2 + (i / n) * TAU;
      const q = norm([c[0] + t * (Math.cos(a) * e1[0] + Math.sin(a) * e2[0]), c[1] + t * (Math.cos(a) * e1[1] + Math.sin(a) * e2[1]), c[2] + t * (Math.cos(a) * e1[2] + Math.sin(a) * e2[2])]);
      const v = apply(p.bv, q);
      pts.push({ x: item.x + v[0] * item.r, y: item.y - v[1] * item.r, z: v[2] });
    }
    const breathe = input.reduced ? 0.8 : 0.6 + 0.4 * (0.5 + 0.5 * Math.sin(input.now / 600));
    const stroke = (from: number, to: number, alpha: number, width: number) => {
      ctx.strokeStyle = rgba(colour ?? pal.ivory1, alpha * breathe);
      ctx.lineWidth = width;
      ctx.beginPath();
      let pen = false;
      for (let i = from; i <= to; i++) {
        const pt = pts[i]!;
        if (pt.z <= 0) {
          pen = false;
          continue;
        }
        if (!pen) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
        pen = true;
      }
      ctx.stroke();
    };
    stroke(0, n, 0.25, 1);
    stroke(0, Math.max(1, Math.round(n * progress)), 0.9, 1.4);
  }

  // ------------------------------------------------------------------- api

  private recordSites(p: Prepared, input: WorldInput): void {
    const b = p.item.body;
    if (b.intel !== "owned" || !b.infrastructure) return;
    const map = new Map<InfraKind, SitePosition>();
    const { item } = p;
    const shown = p.alpha > 0.5;
    for (const f of b.infrastructure) {
      if (!familyOnWorld(p.params.cls, f.kind)) continue;
      const g = hasSurface(p.params.cls) ? p.ground.find((s) => s.kind === f.kind) : undefined;
      if (g) {
        const v = apply(p.bv, g.dir);
        map.set(f.kind, { x: item.x + v[0] * item.r, y: item.y - v[1] * item.r, visible: shown && v[2] > 0.05 });
        continue;
      }
      const slot = p.slots.find((s) => s.kind === f.kind);
      if (slot) {
        const v = slotPosition(p.params, slot, input.t, input.reduced);
        const out = Math.hypot(v[0], v[1]) > 1;
        map.set(f.kind, { x: item.x + v[0] * item.r, y: item.y - v[1] * item.r, visible: shown && (v[2] > 0 || out) });
      }
    }
    this.sites.set(b.id, map);
  }

  siteScreenPosition(bodyId: number, kind: InfraKind): SitePosition | null {
    return this.sites.get(bodyId)?.get(kind) ?? null;
  }

  // --------------------------------------------------------------- caption

  private setCaption(p: Prepared | null, input: WorldInput, all: readonly Prepared[] = []): void {
    const el = this.caption;
    if (!p || p.alpha < 0.02) {
      if (this.captionShown) {
        el.style.opacity = "0";
        this.captionShown = false;
      }
      return;
    }
    const b = p.item.body;
    const owner = p.owner;
    const state = b.destroyed
      ? "Destroyed"
      : owner === "you"
        ? b.is_home
          ? "Homeworld"
          : "Yours"
        : owner === "rival"
          ? "Rival"
          : b.intel === "surveyed"
            ? "Surveyed"
            : "Obscured";
    // the state's colour class: the holder when there is one, else what we know
    const tone = b.destroyed ? "dead" : owner === "rival" ? "rival" : owner === "you" ? "owned" : b.intel;
    const key = `${b.id}:${state}:${tone}`;
    if (key !== this.captionKey) {
      this.captionKey = key;
      el.replaceChildren();
      const cls = document.createElement("span");
      cls.className = "world-caption__class";
      cls.textContent = KIND_NAME[b.kind];
      const sep = document.createElement("span");
      sep.className = "world-caption__sep";
      sep.textContent = "·";
      const st = document.createElement("span");
      st.className = `world-caption__state world-caption__state--${tone}`;
      st.textContent = state;
      el.append(cls, sep, st);
      this.captionW = el.offsetWidth;
      this.captionH = el.offsetHeight;
    }
    const below = this.extentBelow(p);
    const x = p.item.x;
    const y = Math.min(p.item.y + below + 18, this.h - 40);
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translateX(-50%)`;
    // a moon passing under the caption: step the caption back rather than print over it
    let clash = 0;
    const hw = this.captionW / 2 + 6;
    for (const o of all) {
      if (o === p) continue;
      const dx = Math.max(0, Math.abs(o.item.x - x) - hw);
      const dy = Math.max(0, Math.abs(o.item.y - (y + this.captionH / 2)) - this.captionH / 2 - 4);
      if (Math.hypot(dx, dy) < o.item.r * 1.1) clash = Math.max(clash, o.alpha);
    }
    const shown = Math.max(0, (p.alpha - 0.4) / 0.6) * (1 - 0.8 * clash);
    el.style.opacity = shown.toFixed(3);
    this.captionShown = true;
    void input;
  }

  private extentBelow(p: Prepared): number {
    const { item, params } = p;
    if (params.cls === "rocks") return item.r * Math.max(1, ...params.rocks.map((k) => k.y + k.s * 1.35));
    if (params.ring) {
      const n = apply(p.bv0, [0, 1, 0]);
      const a = params.ring.outer * item.r;
      const bb = a * Math.abs(n[2]);
      const th = Math.atan2(n[0], n[1]);
      const half = Math.hypot(a * Math.sin(th), bb * Math.cos(th));
      return Math.max(item.r, half);
    }
    return item.r + 3;
  }
}

function stormDir(lat: number, lon: number): Vec3 {
  const c = Math.cos(lat);
  return [c * Math.cos(lon), Math.sin(lat), c * Math.sin(lon)];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function norm(a: Vec3): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/**
 * Each orbital installation has its own silhouette, so a world's orbit reads
 * at a glance: lattice a triangle, sensors a dish, compute a slab, harvest a
 * scoop; everything else (relay body, shipyard, industry over a giant) the
 * small diamond it always was. Fill and stroke are set by the caller.
 */
function platformShape(ctx: Ctx, kind: InfraKind, s: number): void {
  ctx.beginPath();
  if (kind === "defense_lattice") {
    ctx.moveTo(0, -s * 0.95);
    ctx.lineTo(s * 0.85, s * 0.55);
    ctx.lineTo(-s * 0.85, s * 0.55);
    ctx.closePath();
  } else if (kind === "sensor_array") {
    ctx.arc(0, 0, s * 0.8, Math.PI * 0.15, Math.PI * 1.15);
    ctx.closePath();
  } else if (kind === "compute_platform") {
    ctx.rect(-s * 0.9, -s * 0.4, s * 1.8, s * 0.8);
  } else if (kind === "harvest_platform") {
    ctx.moveTo(-s * 0.85, -s * 0.5);
    ctx.lineTo(s * 0.85, -s * 0.5);
    ctx.lineTo(s * 0.4, s * 0.55);
    ctx.lineTo(-s * 0.4, s * 0.55);
    ctx.closePath();
  } else {
    ctx.rotate(Math.PI / 4);
    ctx.rect(-s * 0.6, -s * 0.6, s * 1.2, s * 1.2);
  }
  ctx.fill();
  ctx.stroke();
}
