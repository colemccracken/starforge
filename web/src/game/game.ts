/**
 * The game controller: owns the sim client, the clock and the loop, and
 * exposes everything the HUD and map need as signals. It never applies game
 * rules; it steps the sim, reads frames and forwards commands.
 */
import { batch, signal } from "@preact/signals";
import type { Command, EventTone, Frame, GameEvent, InfraKind } from "../sim/contract";
import type { SimClient } from "../sim/client";
import { localSaveStore, saveKey, type SaveRecord, type SaveStore } from "./save";

export type Speed = 0 | 1 | 2 | 4;
export type Phase = "start" | "playing";

export interface Celebration {
  stage: "beat" | "card";
  tierName: string;
  tier: number;
  /** The opening just finished: show the end card after the beat. */
  opening: boolean;
}

export interface Toast {
  id: number;
  text: string;
  tone: EventTone;
}

export interface Stats {
  peakThroughput: number;
  probes: number;
  colonies: number;
}

const AUTOSAVE_MS = 20000;
const MAX_STEPS_PER_FRAME = 8;
const ATTRACT_RATE = 3; // visual ticks per second on the start screen
const LOG_LIMIT = 80;
const SAVE_ON: ReadonlySet<GameEvent["kind"]> = new Set([
  "survey_arrived",
  "claim_arrived",
  "project_completed",
  "training_started",
  "training_completed",
]);

type FrameListener = (now: number) => void;

export class Game {
  readonly frame = signal<Frame | null>(null);
  /** Fractional sim time: frame.tick plus progress towards the next tick. */
  readonly clock = signal(0);
  readonly speed = signal<Speed>(1);
  readonly phase = signal<Phase>("start");
  readonly selected = signal<number | null>(null);
  readonly hovered = signal<number | null>(null);
  readonly log = signal<GameEvent[]>([]);
  readonly celebration = signal<Celebration | null>(null);
  readonly toast = signal<Toast | null>(null);
  readonly save = signal<SaveRecord | null>(null);
  readonly savedFlash = signal(0);
  /** Ask the map to bring a body into view. */
  readonly focusRequest = signal<{ id: number; at: number } | null>(null);
  /** Ask the world panel to draw attention to an infrastructure row. */
  readonly highlight = signal<{ body: number; infra: InfraKind | null; at: number } | null>(null);
  readonly recentreRequest = signal(0);
  readonly stats = signal<Stats>({ peakThroughput: 0, probes: 0, colonies: 0 });
  readonly error = signal<string | null>(null);

  private acc = 0;
  private lastTs = 0;
  private nextEvent = 0;
  private raf = 0;
  private lastSaveWall = 0;
  private lastSavedTick = -1;
  private celebrated = false;
  private resumeSpeed: Speed = 1;
  private toastSeq = 0;
  private listeners = new Set<FrameListener>();

  private readonly store: SaveStore;

  constructor(
    readonly sim: SimClient,
    store?: SaveStore,
  ) {
    this.store = store ?? localSaveStore(undefined, saveKey(sim.kind));
    this.save.value = this.compatibleSave();
  }

  // ------------------------------------------------------------- lifecycle

  run(): void {
    if (this.raf) return;
    // Dev aid: `?timerloop` drives the loop from a timer, for embedded or
    // headless browsers that throttle requestAnimationFrame.
    const timer = import.meta.env.DEV && typeof location !== "undefined" && location.search.includes("timerloop");
    const loop = (ts: number) => {
      this.raf = timer ? (setTimeout(() => loop(performance.now()), 16) as unknown as number) : requestAnimationFrame(loop);
      this.onAnimationFrame(ts);
    };
    this.raf = timer ? (setTimeout(() => loop(performance.now()), 16) as unknown as number) : requestAnimationFrame(loop);
    addEventListener("pagehide", () => this.autosave(true));
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") this.autosave(true);
    });
  }

  onFrame(fn: FrameListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Show a system on the start screen without starting play. */
  preview(seed: number): void {
    this.guard(() => {
      this.sim.newGame(seed);
      this.resetSession();
      this.phase.value = "start";
      this.refresh(false);
    });
  }

  newGame(seed: number): void {
    this.guard(() => {
      this.sim.newGame(seed);
      this.resetSession();
      batch(() => {
        this.phase.value = "playing";
        this.speed.value = 1;
        this.selected.value = this.homeId();
      });
      this.refresh(false);
      this.selected.value = this.homeId();
      this.autosave(true);
    });
  }

  continueGame(): boolean {
    const rec = this.compatibleSave();
    if (!rec) return false;
    let ok = false;
    this.guard(() => {
      this.sim.load(rec.snapshot);
      this.resetSession();
      this.celebrated = rec.finished;
      this.phase.value = "playing";
      this.speed.value = 1;
      this.refresh(false);
      this.selected.value = this.homeId();
      ok = true;
    });
    return ok;
  }

  /** Jump into an already-prepared sim state (dev presets). */
  adoptCurrent(select: number | null, opts: { showEndCard?: boolean } = {}): void {
    this.resetSession();
    this.phase.value = "playing";
    this.speed.value = 1;
    this.refresh(false);
    this.selected.value = select ?? this.homeId();
    const f = this.frame.value;
    if (f?.opening?.finished) {
      this.celebrated = true;
      if (opts.showEndCard) {
        this.speed.value = 0;
        this.celebration.value = { stage: "card", tier: f.model.tier, tierName: f.model.tier_name, opening: true };
      }
    }
  }

  toMenu(): void {
    this.autosave(true);
    this.save.value = this.compatibleSave();
    this.celebration.value = null;
    this.phase.value = "start";
  }

  // ------------------------------------------------------------------ play

  setSpeed(s: Speed): void {
    if (this.celebration.value) return;
    if (s !== 0) this.resumeSpeed = s;
    this.speed.value = s;
  }

  togglePause(): void {
    this.setSpeed(this.speed.value === 0 ? this.resumeSpeed : 0);
  }

  command(cmd: Command): boolean {
    let ok = false;
    this.guard(() => {
      const res = this.sim.command(cmd);
      if (!res.ok) {
        this.notify(res.message, "warn");
      } else {
        ok = true;
        if (cmd.type === "survey") this.bumpStat("probes");
        if (cmd.type === "claim") this.bumpStat("colonies");
      }
      this.refresh(true);
      if (ok && (cmd.type === "start_training" || cmd.type === "claim")) this.autosave(true);
    });
    return ok;
  }

  select(id: number | null): void {
    this.selected.value = id;
  }

  focus(id: number, opts: { infra?: InfraKind | null } = {}): void {
    const now = performance.now();
    batch(() => {
      this.selected.value = id;
      this.focusRequest.value = { id, at: now };
      if (opts.infra !== undefined) this.highlight.value = { body: id, infra: opts.infra, at: now };
    });
  }

  recentre(): void {
    this.recentreRequest.value++;
  }

  keepPlaying(): void {
    this.celebration.value = null;
    this.speed.value = this.resumeSpeed || 1;
  }

  /** Called by the overlay when the tier beat has played. */
  finishBeat(): void {
    const c = this.celebration.value;
    if (!c) return;
    if (c.opening) this.celebration.value = { ...c, stage: "card" };
    else this.keepPlaying();
  }

  /** Dev tools: advance immediately, processing events as live. */
  stepNow(ticks: number): void {
    this.guard(() => {
      this.sim.step(ticks);
      this.refresh(true);
    });
  }

  /** Dev tools: re-read the frame after poking the sim directly. */
  refreshNow(): void {
    this.guard(() => this.refresh(true));
  }

  notify(text: string, tone: EventTone = "info"): void {
    this.toast.value = { id: ++this.toastSeq, text, tone };
  }

  homeId(): number | null {
    return this.frame.value?.bodies.find((b) => b.is_home)?.id ?? null;
  }

  // ------------------------------------------------------------------ loop

  private onAnimationFrame(ts: number): void {
    const dt = this.lastTs ? Math.min(0.25, (ts - this.lastTs) / 1000) : 0;
    this.lastTs = ts;
    const f = this.frame.value;
    if (f) {
      if (this.phase.value === "playing" && !this.celebration.value && !this.error.value) {
        const sp = this.speed.value;
        if (sp > 0) {
          this.acc += dt * sp;
          if (this.acc >= 1) {
            const n = Math.min(MAX_STEPS_PER_FRAME, Math.floor(this.acc));
            this.acc -= n;
            if (this.acc >= 1) this.acc = 0.999; // fell behind; drop time rather than spiral
            this.guard(() => {
              this.sim.step(n);
              this.refresh(true);
            });
          }
        }
        const cur = this.frame.value ?? f;
        this.clock.value = cur.tick + this.acc;
      } else if (this.phase.value === "start") {
        this.acc += dt * ATTRACT_RATE;
        this.clock.value = f.tick + this.acc;
      } else {
        this.clock.value = f.tick + this.acc;
      }
      if (this.phase.value === "playing" && ts - this.lastSaveWall > AUTOSAVE_MS) this.autosave(false);
    }
    for (const fn of this.listeners) fn(ts);
  }

  private resetSession(): void {
    this.acc = 0;
    this.nextEvent = 0;
    this.celebrated = false;
    this.lastSavedTick = -1;
    batch(() => {
      this.log.value = [];
      this.celebration.value = null;
      this.selected.value = null;
      this.hovered.value = null;
      this.error.value = null;
      this.stats.value = { peakThroughput: 0, probes: 0, colonies: 0 };
    });
  }

  /** Read the frame. `live` events trigger saves and celebrations; history does not. */
  private refresh(live: boolean): void {
    const prev = this.frame.value;
    const f = this.sim.frame(this.nextEvent);
    this.nextEvent = f.next_event_index;
    const fresh = f.events;
    batch(() => {
      this.frame.value = f;
      if (fresh.length) {
        const merged = this.log.value.concat(fresh);
        this.log.value = merged.length > LOG_LIMIT ? merged.slice(merged.length - LOG_LIMIT) : merged;
      }
      const st = this.stats.value;
      if (f.compute.throughput > st.peakThroughput) this.stats.value = { ...st, peakThroughput: f.compute.throughput };
      if (!live) this.clock.value = f.tick + this.acc;
    });
    if (!live) {
      if (f.opening?.finished) this.celebrated = true;
      return;
    }
    if (fresh.some((e) => SAVE_ON.has(e.kind))) this.autosave(true);
    const advanced = fresh.find((e) => e.kind === "training_completed");
    const justFinished = !!prev && !prev.opening?.finished && !!f.opening?.finished;
    if (justFinished && !this.celebrated) {
      this.celebrated = true;
      this.beginCelebration(f, true);
    } else if (advanced && prev && f.model.tier > prev.model.tier) {
      this.beginCelebration(f, false);
    }
  }

  private beginCelebration(f: Frame, opening: boolean): void {
    if (this.speed.value !== 0) this.resumeSpeed = this.speed.value;
    this.celebration.value = { stage: "beat", tier: f.model.tier, tierName: f.model.tier_name, opening };
    this.autosave(true);
  }

  private bumpStat(k: "probes" | "colonies"): void {
    const st = this.stats.value;
    this.stats.value = { ...st, [k]: st[k] + 1 };
  }

  // ------------------------------------------------------------------ saves

  autosave(force: boolean): void {
    const f = this.frame.value;
    if (!f || this.phase.value !== "playing" || this.error.value) return;
    this.lastSaveWall = performance.now();
    if (!force && f.tick === this.lastSavedTick) return;
    try {
      const snapshot = this.sim.save();
      const rec: SaveRecord = {
        v: 1,
        sim: this.sim.kind,
        seed: f.seed,
        tick: f.tick,
        tierName: f.model.tier_name,
        worlds: f.bodies.filter((b) => b.intel === "owned").length,
        finished: !!f.opening?.finished,
        savedAt: Date.now(),
        snapshot,
      };
      if (this.store.write(rec)) {
        this.lastSavedTick = f.tick;
        this.save.value = rec;
        this.savedFlash.value = performance.now();
      }
    } catch (err) {
      console.warn("[starforge] autosave failed", err);
    }
  }

  private compatibleSave(): SaveRecord | null {
    const rec = this.store.read();
    return rec && rec.sim === this.sim.kind ? rec : null;
  }

  discardSave(): void {
    this.store.clear();
    this.save.value = null;
  }

  private guard(fn: () => void): void {
    try {
      fn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[starforge] simulation error", err);
      this.speed.value = 0;
      this.error.value = msg;
    }
  }
}
