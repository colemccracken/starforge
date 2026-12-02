/**
 * WebGL2 globe renderer: a sphere impostor per world on a transparent canvas
 * layered over the map. Each world's static surface is baked once into a
 * pair of cube maps (progressively, a few tiles a frame), so the per-frame
 * shader stays cheap and the surface stays sharp at any size.
 */
import type { Mat3, Vec3 } from "./astro";
import type { WorldParams } from "./params";
import { CLASS_INDEX } from "./params";
import { BAKE_FS, BAKE_VS, GLOBE_FS, GLOBE_VS } from "./shaders";

export interface GlobeSite {
  dir: Vec3;
  kind: number;
  level: number;
  intensity: number;
  radius: number;
}

export interface GlobeSingular {
  /** SINGULAR_INDEX: 1 dormant array, 2 deep vein, 3 tidal furnace. */
  kind: number;
  dir: Vec3;
  radius: number;
  cell: number;
  /** Furnace glow 0..1. */
  glow: number;
  /** Array or vein lit 0..1, and the array's light colour (rgb 0..1). */
  lit: number;
  colour: [number, number, number];
}

export interface GlobeDraw {
  /** Identifies the baked surface (seed and known traits). */
  key: string;
  params: WorldParams;
  /** Palette for this world (giant tint differs). */
  palette: Float32Array;
  /** Ground site directions (body space) that raise land under industry. */
  landSites: Vec3[];
  storm: Vec3 | null;
  /** Centre and radius, CSS px (y down). */
  x: number;
  y: number;
  r: number;
  alpha: number;
  light: Vec3;
  sun2: [number, number];
  /** View -> body, view -> cloud layer, view -> body without spin. */
  m: Mat3;
  mc: Mat3;
  mi: Mat3;
  ringN: Vec3;
  /** Survey develop 0..1 (1 when done) and whether to cross-fade instead of sweeping. */
  scan: number;
  fade: boolean;
  time: number;
  wall: number;
  atmo: number;
  sites: GlobeSite[];
  /** The contract's singular Site, when the player knows of one (see singular.ts). */
  singular: GlobeSingular | null;
  /** Someone else's world: their lights' colour (rgb 0..1) and strength. */
  held: [number, number, number, number] | null;
  rockMats: Mat3[];
  /** Device texels per cube face this world would like. */
  want: number;
}

interface Bake {
  key: string;
  size: number;
  texA: WebGLTexture;
  texB: WebGLTexture;
  next: number;
  tiles: number;
  ready: boolean;
  used: number;
}

const TILE = 256;
const BUCKETS = [128, 256, 512, 768, 1024];
const MAX_BAKES = 10;
/** Tiles (of TILE x TILE texels) to bake per frame. */
const TILE_BUDGET = 4;

type Uniforms = Record<string, WebGLUniformLocation | null>;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error("createShader failed");
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(sh) ?? "";
    gl.deleteShader(sh);
    throw new Error(`shader: ${log}`);
  }
  return sh;
}

function link(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram();
  if (!p) throw new Error("createProgram failed");
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.bindAttribLocation(p, 0, "a_pos");
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(`link: ${gl.getProgramInfoLog(p) ?? ""}`);
  }
  return p;
}

function uniforms(gl: WebGL2RenderingContext, p: WebGLProgram): Uniforms {
  const out: Uniforms = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(p, i);
    if (!info) continue;
    const name = info.name.replace(/\[0\]$/, "");
    out[name] = gl.getUniformLocation(p, info.name);
  }
  return out;
}

/** Column-major Float32Array for a row-major Mat3 (GL wants columns). */
function glMat(m: Mat3): Float32Array {
  return new Float32Array([m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]);
}

export function bucketFor(texels: number): number {
  for (const b of BUCKETS) if (b >= texels) return b;
  return BUCKETS[BUCKETS.length - 1]!;
}

export class GlobeGL {
  private gl: WebGL2RenderingContext;
  private bake!: WebGLProgram;
  private globe!: WebGLProgram;
  private ub: Uniforms = {};
  private ug: Uniforms = {};
  private vao: WebGLVertexArrayObject | null = null;
  private fbo: WebGLFramebuffer | null = null;
  private bakes = new Map<string, Bake>();
  private frameNo = 0;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private drewLast = false;
  lost = false;
  onLost: (() => void) | null = null;
  onRestored: (() => void) | null = null;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error("WebGL2 is not available");
    this.gl = gl;
    this.init();
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.lost = true;
      this.bakes.clear();
      this.onLost?.();
    });
    canvas.addEventListener("webglcontextrestored", () => {
      try {
        this.init();
        this.lost = false;
        this.onRestored?.();
      } catch (err) {
        console.warn("[starforge] globe: could not restore WebGL", err);
      }
    });
  }

  private init(): void {
    const gl = this.gl;
    this.bake = link(gl, BAKE_VS, BAKE_FS);
    this.globe = link(gl, GLOBE_VS, GLOBE_FS);
    this.ub = uniforms(gl, this.bake);
    this.ug = uniforms(gl, this.globe);
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.fbo = gl.createFramebuffer();
    this.drewLast = true;
  }

  resize(w: number, h: number, dpr: number): void {
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    this.dpr = dpr;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
    this.drewLast = true;
  }

  /** Clear the canvas once when nothing is to be drawn. */
  clear(): void {
    if (!this.drewLast || this.lost) return;
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.drewLast = false;
  }

  render(draws: readonly GlobeDraw[]): void {
    if (this.lost) return;
    const gl = this.gl;
    this.frameNo++;
    // surfaces first: make sure each world has something to show, then refine
    let budget = TILE_BUDGET;
    const ready = new Map<GlobeDraw, Bake | null>();
    const order = [...draws].sort((a, b) => b.r - a.r);
    for (const d of order) {
      if (!d.params.known) {
        ready.set(d, null);
        continue;
      }
      let best = this.bestReady(d.key);
      if (!best) {
        // something now, however small: bake the smallest bucket at once
        best = this.ensure(d, BUCKETS[0]!);
        while (!best.ready) this.bakeTile(best, d);
      }
      const want = bucketFor(d.want);
      if (best.size < want && budget > 0) {
        const b = this.ensure(d, want);
        while (!b.ready && budget > 0) {
          this.bakeTile(b, d);
          budget--;
        }
        if (b.ready) best = b;
      }
      best.used = this.frameNo;
      ready.set(d, best);
    }
    this.evict();

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.globe);
    gl.bindVertexArray(this.vao);
    const u = this.ug;
    gl.uniform2f(u.u_view!, this.canvas.width, this.canvas.height);
    gl.uniform1f(u.u_dpr!, this.dpr);
    gl.uniform1i(u.u_ta!, 0);
    gl.uniform1i(u.u_tb!, 1);
    for (const d of order) {
      const b = ready.get(d) ?? null;
      this.drawOne(d, b);
    }
    gl.bindVertexArray(null);
    this.drewLast = true;
  }

  private drawOne(d: GlobeDraw, b: Bake | null): void {
    const gl = this.gl;
    const u = this.ug;
    const p = d.params;
    const dpr = this.dpr;
    const R = d.r * dpr;
    const cx = d.x * dpr;
    const cy = this.canvas.height - d.y * dpr;
    let ext = 1.14;
    if (p.ring) ext = p.ring.outer + 0.06;
    if (p.cls === "rocks") ext = 1.7;
    gl.uniform2f(u.u_center!, cx, cy);
    gl.uniform1f(u.u_radius!, R);
    gl.uniform1f(u.u_extent!, R * ext + 2);
    gl.uniform3fv(u.u_pal!, d.palette);
    gl.uniform1ui(u.u_seed!, p.seed >>> 0);
    gl.uniform1i(u.u_cls!, CLASS_INDEX[p.cls]);
    gl.uniformMatrix3fv(u.u_m!, false, glMat(d.m));
    gl.uniformMatrix3fv(u.u_mc!, false, glMat(d.mc));
    gl.uniformMatrix3fv(u.u_mi!, false, glMat(d.mi));
    gl.uniform3f(u.u_light!, d.light[0], d.light[1], d.light[2]);
    gl.uniform2f(u.u_sun2!, d.sun2[0], d.sun2[1]);
    gl.uniform1f(u.u_ready!, b ? 1 : 0);
    gl.uniform1f(u.u_texel!, b ? 1.6 / b.size : 0.01);
    gl.uniform1f(u.u_bump!, p.cls === "habitable" ? 0.065 : p.cls === "ice" ? 0.05 : 0.07);
    gl.uniform4f(u.u_tr!, p.traits.ore, p.traits.energy, p.traits.rugged, p.traits.hazard);
    gl.uniform1f(u.u_remnant!, p.traits.remnant);
    gl.uniform1f(u.u_known!, p.known ? 1 : 0);
    gl.uniform1f(u.u_alpha!, d.alpha);
    gl.uniform1f(u.u_scan!, d.scan);
    gl.uniform1f(u.u_fade!, d.fade ? 1 : 0);
    gl.uniform1f(u.u_time!, d.time);
    gl.uniform1f(u.u_wall!, d.wall);
    gl.uniform1f(u.u_atmo!, d.atmo);
    const ns = Math.min(8, d.sites.length);
    gl.uniform1i(u.u_nsite!, ns);
    if (ns > 0) {
      const a = new Float32Array(32);
      const bb = new Float32Array(32);
      d.sites.slice(0, 8).forEach((s, i) => {
        a.set([s.dir[0], s.dir[1], s.dir[2], s.kind], i * 4);
        bb.set([s.level, s.intensity, s.radius, 0], i * 4);
      });
      gl.uniform4fv(u.u_site!, a);
      gl.uniform4fv(u.u_siteB!, bb);
    }
    const sg = d.singular;
    gl.uniform4f(u.u_sing!, sg ? sg.kind : 0, sg ? sg.glow : 0, sg ? sg.lit : 0, sg ? sg.radius : 0);
    if (sg) {
      gl.uniform3f(u.u_singDir!, sg.dir[0], sg.dir[1], sg.dir[2]);
      gl.uniform3f(u.u_singCol!, sg.colour[0], sg.colour[1], sg.colour[2]);
      gl.uniform1f(u.u_singCell!, Math.max(1e-4, sg.cell));
    }
    const held = d.held;
    gl.uniform4f(u.u_held!, held ? held[0] : 0, held ? held[1] : 0, held ? held[2] : 0, held ? held[3] : 0);
    const ring = p.ring;
    gl.uniform4f(u.u_ring!, ring ? ring.inner : 0, ring ? ring.outer : 0, ring ? ring.density : 0, 0.3 + p.variant * 0.4);
    gl.uniform3f(u.u_ringN!, d.ringN[0], d.ringN[1], d.ringN[2]);
    const nr = Math.min(6, p.rocks.length);
    gl.uniform1i(u.u_nrock!, nr);
    if (nr > 0) {
      const rk = new Float32Array(24);
      const lumps = new Float32Array(6);
      const mats = new Float32Array(54);
      p.rocks.slice(0, 6).forEach((r, i) => {
        // icon space is y down; view space is y up
        rk.set([r.x, -r.y, r.z, r.s], i * 4);
        lumps[i] = r.lumps;
        const m = d.rockMats[i];
        if (m) mats.set(glMat(m), i * 9);
      });
      gl.uniform4fv(u.u_rock!, rk);
      gl.uniform1fv(u.u_rockLump!, lumps);
      gl.uniformMatrix3fv(u.u_rockM!, false, mats);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, b ? b.texA : null);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, b ? b.texB : null);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private bestReady(key: string): Bake | null {
    let best: Bake | null = null;
    for (const b of this.bakes.values()) {
      if (b.key === key && b.ready && (!best || b.size > best.size)) best = b;
    }
    return best;
  }

  private ensure(d: GlobeDraw, size: number): Bake {
    const id = `${d.key}@${size}`;
    let b = this.bakes.get(id);
    if (b) return b;
    const gl = this.gl;
    const levels = Math.floor(Math.log2(size)) + 1;
    const mk = () => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, t);
      gl.texStorage2D(gl.TEXTURE_CUBE_MAP, levels, gl.RGBA8, size, size);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    const per = Math.ceil(size / TILE);
    b = { key: d.key, size, texA: mk(), texB: mk(), next: 0, tiles: 6 * per * per, ready: false, used: this.frameNo };
    this.bakes.set(id, b);
    return b;
  }

  private bakeTile(b: Bake, d: GlobeDraw): void {
    const gl = this.gl;
    const per = Math.ceil(b.size / TILE);
    const face = Math.floor(b.next / (per * per));
    const rest = b.next % (per * per);
    const tx = rest % per;
    const ty = Math.floor(rest / per);
    const p = d.params;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, b.texA, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, b.texB, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.viewport(0, 0, b.size, b.size);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(tx * TILE, ty * TILE, TILE, TILE);
    gl.disable(gl.BLEND);
    gl.useProgram(this.bake);
    gl.bindVertexArray(this.vao);
    const u = this.ub;
    gl.uniform1i(u.u_face!, face);
    gl.uniform1f(u.u_size!, b.size);
    gl.uniform1i(u.u_cls!, CLASS_INDEX[p.cls]);
    gl.uniform1ui(u.u_seed!, p.seed >>> 0);
    gl.uniform4f(u.u_tr!, p.traits.ore, p.traits.energy, p.traits.rugged, p.traits.hazard);
    gl.uniform1f(u.u_sea!, p.sea);
    gl.uniform1f(u.u_variant!, p.variant);
    gl.uniform3fv(u.u_pal!, d.palette);
    const st = d.storm ?? [0, 0, 1];
    gl.uniform4f(u.u_storm!, st[0], st[1], st[2], p.storm ? p.storm.size : 0.1);
    const ns = Math.min(8, d.landSites.length);
    gl.uniform1i(u.u_nsite!, ns);
    if (ns > 0) {
      const a = new Float32Array(24);
      d.landSites.slice(0, 8).forEach((s, i) => a.set(s, i * 3));
      gl.uniform3fv(u.u_siteDir!, a);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    b.next++;
    if (b.next >= b.tiles) {
      for (const t of [b.texA, b.texB]) {
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, t);
        gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
      }
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
      b.ready = true;
    }
  }

  private evict(): void {
    if (this.bakes.size <= MAX_BAKES) return;
    const list = [...this.bakes.entries()].filter(([, b]) => b.used < this.frameNo).sort((a, b) => a[1].used - b[1].used);
    while (this.bakes.size > MAX_BAKES && list.length) {
      const [id, b] = list.shift()!;
      this.gl.deleteTexture(b.texA);
      this.gl.deleteTexture(b.texB);
      this.bakes.delete(id);
    }
  }

  /** Forget baked surfaces (palette change). */
  flush(): void {
    for (const b of this.bakes.values()) {
      this.gl.deleteTexture(b.texA);
      this.gl.deleteTexture(b.texB);
    }
    this.bakes.clear();
  }
}
