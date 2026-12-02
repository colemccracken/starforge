/**
 * The game controller: owns the sim client, the clock and the loop, and
 * exposes everything the HUD and map need as signals. It never applies game
 * rules; it steps the sim, reads frames and forwards commands.
 */
import { batch, signal } from "@preact/signals";
import type { Command, EventTone, Frame, GameEvent, InfraKind, MatchMode, Outcome, Owner } from "../sim/contract";
import type { SimClient } from "../sim/client";
import { normalizeFrame } from "../sim/normalize";
import { isMatch } from "../lib/mode";
import { localSaveStore, saveKey, type SaveRecord, type SaveStore } from "./save";

export type Speed = 0 | 1 | 2 | 4;
export type Phase = "start" | "playing";
/** The mind drawer's tabs. */
export type MindTab = "agents" | "research";

export interface Celebration {
  stage: "beat" | "card";
  tierName: string;
  tier: number;
  /** The opening just finished: show the end card after the beat. */
  opening: boolean;
  /** A skirmish was decided: the result card follows any beat. */
  outcome: Outcome | null;
  /** What the new tier made possible, in the sim's words (the tier's grants). */
  added: string[];
}

/**
 * The rival began a training run, or either side began an ascension. The
 * most important things that can happen in a match, so they get a beat of
 * their own rather than a log line.
 */
export interface Announcement {
  id: number;
  side: Owner;
  kind: "training" | "ascension";
  targetTier: number;
  targetName: string;
  /** Completing this run wins the match. */
  wins: boolean;
  /** The rival homeworld, when known: the map ripples out from it. */
  home: number | null;
  /** An ascension's site: revealed, and the ripple's origin. */
  site: number | null;
  /** The sim's own sentence for the start, when it sent one. */
  line: string | null;
  /** performance.now() when it was announced. */
  at: number;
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
const LOG_LIMIT = 160;
const MODE_KEY = "starforge.mode";
const SAVE_ON: ReadonlySet<GameEvent["kind"]> = new Set([
  "survey_arrived",
  "claim_arrived",
  "project_completed",
  "training_started",
  "training_completed",
  "pacify_arrived",
  "relay_cut",
  "world_captured",
  "world_lost",
  "match_won",
  "match_lost",
  "research_completed",
  "ascension_started",
  "rival_ascension_started",
]);

type FrameListener = (now: number) => void;
type Saves = Record<MatchMode, SaveRecord | null>;

export class Game {
  readonly frame = signal<Frame | null>(null);
  /** Fractional sim time: frame.tick plus progress towards the next tick. */
  readonly clock = signal(0);
  readonly speed = signal<Speed>(1);
  readonly phase = signal<Phase>("start");
  /** The mode chosen on the start screen (and of the match being played). */
  readonly mode = signal<MatchMode>("opening");
  /** Which modes this sim build can play. The real wasm learnt skirmishes later. */
  readonly modes = signal<readonly MatchMode[]>(["opening"]);
  readonly selected = signal<number | null>(null);
  readonly hovered = signal<number | null>(null);
  readonly log = signal<GameEvent[]>([]);
  /** Index of the match's first rival sighting (first contact), which the log never folds away. */
  readonly firstSighting = signal<number | null>(null);
  readonly celebration = signal<Celebration | null>(null);
  readonly announcement = signal<Announcement | null>(null);
  readonly toast = signal<Toast | null>(null);
  readonly saves = signal<Saves>({ opening: null, skirmish: null, full: null });
  readonly savedFlash = signal(0);
  /** Ask the map to bring a body into view. */
  readonly focusRequest = signal<{ id: number; at: number } | null>(null);
  /** Ask the world panel to draw attention to an infrastructure row. */
  readonly highlight = signal<{ body: number; infra: InfraKind | null; at: number } | null>(null);
  readonly recentreRequest = signal(0);
  /** The mind drawer, open on a tab, or closed. */
  readonly mind = signal<MindTab | null>(null);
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

  private readonly stores: Record<MatchMode, SaveStore>;

  constructor(
    readonly sim: SimClient,
    stores?: Partial<Record<MatchMode, SaveStore>>,
  ) {
    this.stores = {
      opening: stores?.opening ?? localSaveStore(undefined, saveKey(sim.kind, "opening")),
      skirmish: stores?.skirmish ?? localSaveStore(undefined, saveKey(sim.kind, "skirmish")),
      full: stores?.full ?? localSaveStore(undefined, saveKey(sim.kind, "full")),
    };
    this.modes.value = probeModes(sim);
    this.mode.value = this.initialMode();
    this.readSaves();
  }

  /** The record for the mode on the start screen. */
  get save(): SaveRecord | null {
    return this.saves.value[this.mode.value];
  }

  /** True once the match has a result: the sim no longer advances and nothing can be ordered. */
  get over(): boolean {
    return !!this.frame.value?.match.outcome;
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

  /** Choose a mode on the start screen; it is remembered for next time. */
  chooseMode(mode: MatchMode): void {
    if (!this.modes.peek().includes(mode)) return;
    this.mode.value = mode;
    try {
      localStorage.setItem(MODE_KEY, mode);
    } catch {
      /* storage unavailable: remembering is a convenience */
    }
  }

  /** Show a system on the start screen without starting play. */
  preview(seed: number, mode: MatchMode = this.mode.peek()): void {
    this.guard(() => {
      this.sim.newGame(seed, mode);
      this.resetSession();
      this.phase.value = "start";
      this.refresh(false);
    });
  }

  newGame(seed: number, mode: MatchMode = this.mode.peek()): void {
    this.guard(() => {
      this.sim.newGame(seed, mode);
      this.resetSession();
      batch(() => {
        this.mode.value = mode;
        this.phase.value = "playing";
        this.speed.value = 1;
      });
      this.refresh(false);
      this.selected.value = this.homeId();
      this.autosave(true);
    });
  }

  continueGame(mode: MatchMode = this.mode.peek()): boolean {
    const rec = this.saves.peek()[mode];
    if (!rec) return false;
    let ok = false;
    this.guard(() => {
      this.sim.load(rec.snapshot);
      this.resetSession();
      this.celebrated = rec.finished;
      this.mode.value = mode;
      this.phase.value = "playing";
      this.speed.value = 1;
      this.refresh(false);
      this.selected.value = this.homeId();
      ok = true;
    });
    return ok;
  }

  /** Jump into an already-prepared sim state (dev presets). */
  adoptCurrent(select: number | null, opts: { showEndCard?: boolean; announce?: boolean; mind?: MindTab } = {}): void {
    this.resetSession();
    this.phase.value = "playing";
    this.speed.value = 1;
    this.refresh(false);
    const f = this.frame.value;
    if (f) this.mode.value = f.match.mode;
    this.selected.value = select ?? this.homeId();
    if (f?.opening?.finished) {
      this.celebrated = true;
      if (opts.showEndCard) {
        this.speed.value = 0;
        this.celebration.value = { stage: "card", tier: f.model.tier, tierName: f.model.tier_name, opening: true, outcome: null, added: f.model.benefits };
      }
    }
    if (f?.match.outcome) {
      this.celebrated = true;
      this.speed.value = 0;
      if (opts.showEndCard) this.celebration.value = { stage: "card", tier: f.model.tier, tierName: f.model.tier_name, opening: false, outcome: f.match.outcome, added: [] };
    }
    if (f && opts.announce) {
      const asc = f.rival?.training?.kind === "ascension" ? "rival" : f.training?.kind === "ascension" ? "you" : null;
      if (asc) this.announceAscension(f, asc, null);
      else this.announceRivalRun(f);
    }
    this.mind.value = opts.mind ?? null;
  }

  toMenu(): void {
    this.autosave(true);
    this.readSaves();
    batch(() => {
      this.celebration.value = null;
      this.announcement.value = null;
      this.phase.value = "start";
    });
  }

  // ------------------------------------------------------------------ play

  setSpeed(s: Speed): void {
    if (this.celebration.value || this.over) return;
    if (s !== 0) this.resumeSpeed = s;
    this.speed.value = s;
  }

  togglePause(): void {
    this.setSpeed(this.speed.value === 0 ? this.resumeSpeed : 0);
  }

  command(cmd: Command): boolean {
    if (this.over) {
      this.notify("The match has ended.", "info");
      return false;
    }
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

  /** Open the mind drawer on a tab; the same tab again closes it. */
  openMind(tab: MindTab | null, toggle = false): void {
    this.mind.value = toggle && this.mind.peek() === tab ? null : tab;
  }

  /** Close the card. After a skirmish result the system stays on screen, stopped. */
  keepPlaying(): void {
    this.celebration.value = null;
    this.speed.value = this.over ? 0 : this.resumeSpeed || 1;
  }

  /** Reopen the result card of a decided match. */
  showResult(): void {
    const f = this.frame.value;
    if (!f?.match.outcome) return;
    this.celebration.value = { stage: "card", tier: f.model.tier, tierName: f.model.tier_name, opening: false, outcome: f.match.outcome, added: [] };
  }

  /** Called by the overlay when the tier beat has played. */
  finishBeat(): void {
    const c = this.celebration.value;
    if (!c) return;
    if (c.opening || c.outcome) this.celebration.value = { ...c, stage: "card" };
    else this.keepPlaying();
  }

  dismissAnnouncement(): void {
    this.announcement.value = null;
  }

  /** Dev tools: advance immediately, processing events as live. */
  stepNow(ticks: number): void {
    if (this.over) return;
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
      if (this.phase.value === "playing" && f.match.outcome) {
        // decided: the sim no longer advances, so neither does the clock
        this.acc = 0;
        this.clock.value = f.tick;
      } else if (this.phase.value === "playing" && !this.celebration.value && !this.error.value) {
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
        this.clock.value = cur.match.outcome ? cur.tick : cur.tick + this.acc;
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
      this.firstSighting.value = null;
      this.celebration.value = null;
      this.announcement.value = null;
      this.selected.value = null;
      this.hovered.value = null;
      this.error.value = null;
      this.mind.value = null;
      this.stats.value = { peakThroughput: 0, probes: 0, colonies: 0 };
    });
  }

  /** Read the frame. `live` events trigger saves and celebrations; history does not. */
  private refresh(live: boolean): void {
    const prev = this.frame.value;
    const f = normalizeFrame(this.sim.frame(this.nextEvent));
    this.nextEvent = f.next_event_index;
    const fresh = f.events;
    batch(() => {
      this.frame.value = f;
      if (fresh.length) {
        if (this.firstSighting.value === null) {
          const first = fresh.find((e) => e.kind === "rival_sighted");
          if (first) this.firstSighting.value = first.index;
        }
        const merged = this.log.value.concat(fresh);
        this.log.value = merged.length > LOG_LIMIT ? merged.slice(merged.length - LOG_LIMIT) : merged;
      }
      const st = this.stats.value;
      if (f.compute.throughput > st.peakThroughput) this.stats.value = { ...st, peakThroughput: f.compute.throughput };
      if (!live) this.clock.value = f.tick + this.acc;
    });
    if (!live) {
      if (f.opening?.finished || f.match.outcome) this.celebrated = true;
      return;
    }
    if (fresh.some((e) => SAVE_ON.has(e.kind))) this.autosave(true);
    const theirs = f.rival?.training ?? null;
    const was = prev?.rival?.training ?? null;
    const startedEvent = (kind: GameEvent["kind"]) => fresh.find((e) => e.kind === kind)?.text ?? null;
    if (prev && theirs?.kind === "ascension" && was?.kind !== "ascension") {
      this.announceAscension(f, "rival", startedEvent("rival_ascension_started"));
    } else if (prev && f.training?.kind === "ascension" && prev.training?.kind !== "ascension") {
      this.announceAscension(f, "you", startedEvent("ascension_started"));
    } else if (prev && theirs && (!was || was.target_tier !== theirs.target_tier)) {
      this.announceRivalRun(f);
    } else {
      // the run it announced has ended (finished, abandoned, lost): the plate goes with it
      const a = this.announcement.peek();
      const run = a?.side === "you" ? f.training : theirs;
      if (a && (!run || run.target_tier !== a.targetTier || run.kind !== a.kind)) this.announcement.value = null;
    }
    const advanced = fresh.find((e) => e.kind === "training_completed");
    const tierUp = !!advanced && !!prev && f.model.tier > prev.model.tier;
    // what the new tier made possible: the grants the previous frame said it would add
    const added = tierUp ? (prev!.model.next_benefits.length ? prev!.model.next_benefits : f.model.benefits) : [];
    const decided = !!prev && !prev.match.outcome && !!f.match.outcome;
    const justFinished = !!prev && !prev.opening?.finished && !!f.opening?.finished;
    if (decided && !this.celebrated) {
      this.celebrated = true;
      this.announcement.value = null;
      const outcome = f.match.outcome!;
      // winning by the model earns the tier beat first; every other result goes straight to the card
      this.beginCelebration(f, { opening: false, outcome, stage: tierUp && outcome.winner === "you" ? "beat" : "card", added });
    } else if (justFinished && !this.celebrated) {
      this.celebrated = true;
      this.beginCelebration(f, { opening: true, outcome: null, stage: "beat", added });
    } else if (tierUp && !f.match.outcome) {
      this.beginCelebration(f, { opening: false, outcome: null, stage: "beat", added });
    }
  }

  private announceRivalRun(f: Frame): void {
    const run = f.rival?.training;
    if (!run) return;
    this.announcement.value = {
      id: (this.announcement.peek()?.id ?? 0) + 1,
      side: "rival",
      kind: run.kind,
      targetTier: run.target_tier,
      targetName: run.target_name,
      wins: run.target_tier >= f.match.winning_tier,
      home: f.rival?.home ?? null,
      site: run.site,
      line: null,
      at: performance.now(),
    };
  }

  /**
   * Either side began an ascension: the heaviest beat in the game. The site
   * is revealed, so the map turns to it (the rival's) and the drawer closes
   * so the plate has the stage.
   */
  private announceAscension(f: Frame, side: Owner, line: string | null): void {
    const run = side === "you" ? f.training : f.rival?.training;
    if (!run) return;
    this.announcement.value = {
      id: (this.announcement.peek()?.id ?? 0) + 1,
      side,
      kind: "ascension",
      targetTier: run.target_tier,
      targetName: run.target_name,
      wins: run.target_tier >= f.match.winning_tier,
      home: side === "rival" ? f.rival?.home ?? null : null,
      site: run.site,
      line,
      at: performance.now(),
    };
    this.mind.value = null;
    if (side === "rival" && run.site !== null) this.focus(run.site);
  }

  private beginCelebration(f: Frame, c: Pick<Celebration, "opening" | "outcome" | "stage" | "added">): void {
    if (this.speed.value !== 0) this.resumeSpeed = this.speed.value;
    this.celebration.value = { ...c, tier: f.model.tier, tierName: f.model.tier_name };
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
      const mode = f.match.mode;
      const snapshot = this.sim.save();
      const rec: SaveRecord = {
        v: 1,
        sim: this.sim.kind,
        mode,
        seed: f.seed,
        tick: f.tick,
        tierName: f.model.tier_name,
        worlds: f.bodies.filter((b) => b.intel === "owned").length,
        finished: isMatch(mode) ? !!f.match.outcome : !!f.opening?.finished,
        savedAt: Date.now(),
        snapshot,
      };
      if (f.rival) {
        rec.rivalTierName = f.rival.model.tier_name;
        rec.rivalWorlds = f.rival.worlds;
      }
      if (f.match.outcome) rec.winner = f.match.outcome.winner;
      if (this.stores[mode].write(rec)) {
        this.lastSavedTick = f.tick;
        this.saves.value = { ...this.saves.value, [mode]: rec };
        this.savedFlash.value = performance.now();
      }
    } catch (err) {
      console.warn("[starforge] autosave failed", err);
    }
  }

  private readSaves(): void {
    const read = (mode: MatchMode): SaveRecord | null => {
      const rec = this.stores[mode].read();
      if (!rec || rec.sim !== this.sim.kind || (rec.mode ?? "opening") !== mode) return null;
      return rec;
    };
    this.saves.value = { opening: read("opening"), skirmish: read("skirmish"), full: read("full") };
  }

  discardSave(mode: MatchMode = this.mode.peek()): void {
    this.stores[mode].clear();
    this.saves.value = { ...this.saves.value, [mode]: null };
  }

  private initialMode(): MatchMode {
    let want: string | null = null;
    try {
      want = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("mode");
      want ??= typeof localStorage === "undefined" ? null : localStorage.getItem(MODE_KEY);
    } catch {
      want = null;
    }
    const modes = this.modes.peek();
    return modes.find((m) => m === want) ?? "opening";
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

/**
 * Which match modes a sim can play. A build that predates a mode accepts
 * the request but plays something else, which shows in `match.mode`. Probing
 * starts a throwaway session; callers start the real one afterwards.
 */
export function probeModes(sim: SimClient): readonly MatchMode[] {
  const modes: MatchMode[] = ["opening"];
  for (const mode of ["skirmish", "full"] as const) {
    try {
      sim.newGame(1, mode);
      if (normalizeFrame(sim.frame(0)).match.mode === mode) modes.push(mode);
    } catch {
      /* this build cannot play it */
    }
  }
  return modes;
}
