/**
 * The game controller: owns the sim client, the clock and the loop, and
 * exposes everything the HUD and map need as signals. It never applies game
 * rules; it steps the sim, reads frames and forwards commands.
 *
 * What it may do with the client is the client's to say
 * (`sim.capabilities`): a local client lets the page own the clock (step,
 * speed, pause), the save and the start of a match; a hosted one owns none of
 * those, and the loop only polls its frames. Every place that would step,
 * save, load or start asks first.
 */
import { batch, computed, effect, signal } from "@preact/signals";
import type { Body, Command, EventTone, Forces, Frame, GameEvent, GuideRules, InfraKind, MatchMode, Material, Outcome, Owner, Personality, Player, StrikeYield, TrackKind } from "../sim/contract";
import { SimError, type PreviewResult, type RulesSource, type SimClient } from "../sim/client";
import { normalizeFrame } from "../sim/normalize";
import { isMatch } from "../lib/mode";
import { isSolo } from "../lib/players";
import { glossaryAlone } from "../lib/text";
import { RulesBook, rulesOnScreen } from "../lib/rules";
import { availableAt, clampFleet, defaultOrigin, incoming, purposeOf } from "../lib/war";
import { arsenals, clampWarheads, incomingSalvos, interceptCount, openingCount, optionFor } from "../lib/strike";
import { RULES, fromEarlierVersion, localSaveStore, recordMode, saveKey, type SaveRecord, type SaveStore } from "./save";
import { RemoteSim, hostName } from "../sim/remote/remote";

export type Speed = 0 | 1 | 2 | 4;
/** "lobby": a hosted match before it starts, or before this tab has a seat. */
export type Phase = "start" | "lobby" | "playing";
export type TreePage = "research" | "upgrades";
export interface TreeRoute {
  page: TreePage;
  pick: { id: string; level?: number } | null;
}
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
  /**
   * "incoming": a rival attack on one of your worlds came into sight.
   * "salvo": a rival strike was launched at one of your worlds. The heaviest plate.
   * "impact": a salvo arrived: a world destroyed, crippled, or the salvo stopped.
   * "defeat": a player lost their homeworld and is out (public news at a table).
   */
  kind: "training" | "ascension" | "incoming" | "salvo" | "impact" | "defeat";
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
  /** "incoming" and "salvo": the craft and the world it is bound for. "impact": the world it hit. */
  transit?: number;
  body?: number;
  /**
   * The opponent the plate is about, by player id: whose run, ascension,
   * fleet or salvo it is, or who was defeated. Absent for your own.
   */
  player?: number;
  /** "impact": what happened, in the sim's words and counts. */
  impact?: Impact;
  /**
   * "incoming": the fleet arrived and a battle for the world began. The plate
   * turns into the battle's (the state, the forecast, "Show the battle") and
   * stays while that player fights there.
   */
  battle?: boolean;
}

/** A salvo's arrival, read from the events that report it. */
export interface Impact {
  /** Whose salvo it was. */
  by: Owner;
  /** Whose salvo, by player id, when the sim says (an opponent's at a table). */
  player: number | null;
  result: "destroyed" | "crippled" | "stopped" | "disarmed";
  /** Warheads stopped and sent, when the sim's sentence says. */
  stopped: number | null;
  of: number | null;
  /** The sim's sentence for the result. */
  line: string;
}

/**
 * The fleet composer: an order being put together. Opened from a world you
 * send from ("send from here", then pick a target on the map) or from a
 * target ("attack" / "reinforce"); the map picks the other end.
 */
export interface Composer {
  /** A fleet order, or a strategic strike (the same drawer, the gravest order). */
  kind: "fleet" | "strike";
  origin: number | null;
  target: number | null;
  ships: number;
  troops: number;
  /** Which end the next map click sets, if either. */
  picking: "origin" | "target" | null;
  /** Strikes: the yield and how many warheads to send. */
  yield: StrikeYield;
  warheads: number;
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
/** The table the start screen sets, remembered: one personality per opponent. */
const TABLE_KEY = "starforge.table";
/** Keys from before there was one game, read once to carry a remembered table over. */
const OLD_MODE_KEY = "starforge.mode";
const OLD_RIVAL_KEY = "starforge.rival";
const OLD_RIVALS_KEY = "starforge.rivals";
const PERSONALITIES: readonly Personality[] = ["easy", "standard", "aggressor"];
/** How many opponents a match may have. */
export const MAX_RIVALS = 3;
/** The table a first visit is set with: one rival that defends, relieves its sieges and takes weak colonies. */
export const DEFAULT_TABLE: readonly Personality[] = ["standard"];
const SAVE_ORDERS: ReadonlySet<Command["type"]> = new Set([
  "start_training", "claim", "send_fleet", "recycle", "launch_strike", "queue", "cancel_queued",
]);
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
  "fleet_launched",
  "occupation_started",
  "player_defeated",
  "infra_recycled",
  "warhead_built",
  "strike_launched",
  "rival_strike_launched",
  "strike_intercepted",
  "strike_landed",
  "world_crippled",
  "world_destroyed",
  "incident_opened",
  "incident_resolved",
  "world_disconnected",
  "world_reconnected",
]);

type FrameListener = (now: number) => void;
type Saves = Record<MatchMode, SaveRecord | null>;

export class Game {
  readonly frame = signal<Frame | null>(null);
  /** Fractional sim time: frame.tick plus progress towards the next tick. */
  readonly clock = signal(0);
  readonly speed = signal<Speed>(1);
  readonly phase = signal<Phase>("start");
  /**
   * The rules a new game starts with. Always the game's own ("full"): the
   * shorter rulesets are fixtures, reached only by a dev escape (`?mode=`, the
   * dev panel). A match in play, or a save, says its own in `match.mode`.
   */
  readonly mode = signal<MatchMode>("full");
  /** Which rulesets this sim build can play. The real wasm learnt skirmishes later. */
  readonly modes = signal<readonly MatchMode[]>(["opening"]);
  readonly selected = signal<number | null>(null);
  /** Narrow windows show a single sidebar over the map. Selecting a world takes priority. */
  readonly compactPanel = signal<"model" | "system" | null>(null);
  readonly hovered = signal<number | null>(null);
  readonly log = signal<GameEvent[]>([]);
  /** Index of the match's first rival sighting (first contact), which the log never folds away. */
  readonly firstSighting = signal<number | null>(null);
  readonly celebration = signal<Celebration | null>(null);
  readonly announcement = signal<Announcement | null>(null);
  readonly toast = signal<Toast | null>(null);
  /** One slot per ruleset, so an old save is never overwritten by a new game; the start screen offers only the latest. */
  readonly saves = signal<Saves>({ opening: null, skirmish: null, full: null });
  /** The most recently saved game, whatever its rules: what Continue offers. */
  readonly latestSave = computed<SaveRecord | null>(() => latestSave(this.saves.value));
  readonly pendingStart = signal<{ seed: number | string; mode: MatchMode; save: SaveRecord } | null>(null);
  readonly savedFlash = signal(0);
  /** Ask the map to bring a body into view. */
  readonly focusRequest = signal<{ id: number; at: number } | null>(null);
  /** Ask the world panel to draw attention to an infrastructure row. */
  readonly highlight = signal<{ body: number; infra: InfraKind | null; at: number } | null>(null);
  readonly recentreRequest = signal(0);
  /** The mind drawer, open on a tab, or closed. */
  readonly mind = signal<MindTab | null>(null);
  /** The current catalog page and selection, or null on the game screen. */
  readonly techTree = signal<TreeRoute | null>(null);
  readonly techCards = signal(false);
  readonly revealTrack = signal<TrackKind | null>(null);
  readonly revealTechnology = signal<string | null>(null);
  readonly stats = signal<Stats>({ peakThroughput: 0, probes: 0, colonies: 0 });
  readonly error = signal<string | null>(null);
  /** The table set on the start screen: one personality per opponent, none to three (none where the build plays solo games). Remembered. */
  readonly rivals = signal<readonly Personality[]>(DEFAULT_TABLE);
  /** Whether this sim build plays a game with no opponents (an empty table). Older wasm builds play one rival instead. */
  readonly solo = signal(false);
  /** The fleet order being composed, or null. */
  readonly composer = signal<Composer | null>(null);
  /** The full table of players, open over the map. */
  readonly table = signal(false);
  /** The open exchange card: the pair, and the amount to start at when something asked for a figure. */
  readonly exchange = signal<{ give: Material; get: Material; amount?: number } | null>(null);
  /** The longest hold seen at each contested world, for engines that send only what remains (newer ones send `hold_ticks`). */
  readonly holds = signal<ReadonlyMap<number, number>>(new Map());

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
  private previews = new Map<string, PreviewResult>();
  private previewTick = -1;

  /** The hosted match's client, when the page plays one (the lobby, the host's controls, the link). */
  readonly hosted: RemoteSim | null;
  /** Bumped when a hosted preview answer arrives, so panels that asked re-render. */
  readonly previewEpoch = signal(0);
  /** A new hosted frame waits to be read. */
  private hostedDirty = false;
  /** The host's match state at the last animation frame. */
  private hostedState: string | null = null;

  private readonly stores: Record<MatchMode, SaveStore>;

  /** Where the rules come from: the engine in the page, or (hosted) one loaded beside the match. */
  private readonly rulesBook = signal<RulesBook | null>(null);
  /** The rules of the game on screen (or of the hosted table's mode before a frame, or of the mode the start screen would start); null until an engine gives them. */
  readonly rules = computed<GuideRules | null>(() => this.rulesBook.value?.get(this.frame.value?.match.mode ?? this.hosted?.info.value?.mode ?? this.mode.value) ?? null);

  constructor(
    readonly sim: SimClient,
    stores?: Partial<Record<MatchMode, SaveStore>>,
  ) {
    this.stores = {
      opening: stores?.opening ?? localSaveStore(undefined, saveKey(sim.kind, "opening")),
      skirmish: stores?.skirmish ?? localSaveStore(undefined, saveKey(sim.kind, "skirmish")),
      full: stores?.full ?? localSaveStore(undefined, saveKey(sim.kind, "full")),
    };
    // a client that cannot start a match (a hosted one) plays the one it has: nothing to probe
    this.modes.value = sim.capabilities.canStart ? probeModes(sim) : [];
    this.mode.value = this.initialMode();
    this.solo.value = sim.capabilities.canStart && probeSolo(sim, gameRules(this.modes.peek()));
    const table = rememberedTable(safeLocalStorage());
    // an empty table remembered from a build that plays alone, on one that cannot: the default, unremembered
    this.rivals.value = table.length || this.solo.peek() ? table : DEFAULT_TABLE;
    // glossary terms speak to the game on screen: alone, they say nothing of rivals
    effect(() => {
      const f = this.frame.value;
      glossaryAlone.value = !!f && isSolo(f);
    });
    // and they state the rules of the game on screen, read from the engine
    if (sim.rules) this.useRulesFrom(sim as RulesSource);
    effect(() => {
      rulesOnScreen.value = this.rules.value;
    });
    this.readSaves();
    this.hosted = sim instanceof RemoteSim ? sim : null;
    if (this.hosted) {
      const h = this.hosted;
      this.phase.value = "lobby";
      h.subscribe((c) => {
        if (c === "frame") this.hostedDirty = true;
        else if (c === "preview") this.previewEpoch.value++;
      });
      h.refusal = (m) => this.notify(m, "warn");
    }
  }

  /** The opponents a game under these rules starts with: the table (the opening fixture has none). */
  rivalsFor(mode: MatchMode = this.mode.peek()): readonly Personality[] | undefined {
    return mode === "opening" ? undefined : this.rivals.peek();
  }

  /** Set the table (none to three opponents; none only where the build plays alone); remembered for next time. */
  setRivals(list: readonly Personality[]): void {
    if (list.length === 0 && !this.solo.peek()) return;
    const next = list.slice(0, MAX_RIVALS);
    this.rivals.value = next;
    try {
      localStorage.setItem(TABLE_KEY, JSON.stringify(next));
    } catch {
      /* storage unavailable: remembering is a convenience */
    }
  }

  /** Choose one opponent's personality (the first by default). */
  chooseRival(p: Personality, seat = 0): void {
    const list = [...this.rivals.peek()];
    if (seat < 0 || seat >= list.length) return;
    list[seat] = p;
    this.setRivals(list);
  }

  /** The game Continue offers: the most recently saved, whatever its rules. */
  get save(): SaveRecord | null {
    return this.latestSave.value;
  }

  /** True once the match has a result: the sim no longer advances and nothing can be ordered. */
  get over(): boolean {
    return !!this.frame.value?.match.outcome;
  }

  // ------------------------------------------------------------- lifecycle

  run(): void {
    if (this.raf) return;
    if (this.hosted) {
      this.hosted.start();
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") this.hosted?.pollSoon();
      });
    }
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

  /**
   * Dev escape: start new games under a fixture ruleset (the opening, the
   * skirmish) instead of the game's own. Not remembered: a reload is the game
   * again unless the address says `?mode=`.
   */
  chooseMode(mode: MatchMode): void {
    if (!this.modes.peek().includes(mode)) return;
    this.mode.value = mode;
  }

  /** Show a system on the start screen without starting play: the table as chosen, so the system is the size it will be. */
  preview(seed: number | string, mode: MatchMode = this.mode.peek()): void {
    if (!this.sim.capabilities.canStart) return;
    this.guard(() => {
      this.sim.newGame(seed, mode, this.rivalsFor(mode));
      this.resetSession();
      this.phase.value = "start";
      this.refresh(false);
    });
  }

  /** Check the actual destination slot, including changes from another tab since setup opened. */
  requestNewGame(seed: number | string, mode = this.mode.peek(), approved?: SaveRecord): void {
    if (!this.sim.capabilities.canStart) return;
    this.readSaves();
    const save = this.saves.peek()[mode];
    if (save && !save.finished && !fromEarlierVersion(save) && save.snapshot !== approved?.snapshot) {
      this.pendingStart.value = { seed, mode, save };
      return;
    }
    this.pendingStart.value = null;
    this.newGame(seed, mode);
  }

  /**
   * Start a game. `rivals` (dev tools, `window.starforge.newGame(42,
   * "full", ["easy", "aggressor"])`) sets the table first, as the start
   * screen would, and is remembered. `mode` is the dev escape: a fixture
   * ruleset for this one game, leaving the start screen's rules as they are.
   */
  newGame(seed: number | string, mode: MatchMode = this.mode.peek(), rivals?: readonly Personality[]): void {
    if (!this.sim.capabilities.canStart) return;
    if (rivals && mode !== "opening") this.setRivals(rivals);
    this.guard(() => {
      this.sim.newGame(seed, mode, this.rivalsFor(mode));
      this.resetSession();
      batch(() => {
        this.phase.value = "playing";
        this.speed.value = 1;
      });
      this.refresh(false);
      this.selected.value = this.homeId();
      this.autosave(true);
    });
  }

  /**
   * Continue a saved game: the most recent by default, or the one kept under a
   * ruleset (dev). A save from an earlier version of the game is not tried;
   * one the engine refuses as such is marked so, and stays on the start screen
   * to be cleared, without stopping the game.
   */
  continueGame(mode?: MatchMode): boolean {
    const saves = this.saves.peek();
    const rec = mode ? saves[mode] : latestSave(saves);
    if (!rec || !this.sim.capabilities.canSave || fromEarlierVersion(rec)) return false;
    let ok = false;
    this.guard(() => {
      try {
        this.sim.load(rec.snapshot);
      } catch (err) {
        if (!(err instanceof SimError) || err.code !== "invalid_snapshot") throw err;
        this.markRefused(rec);
        return;
      }
      this.resetSession();
      this.celebrated = rec.finished;
      this.phase.value = "playing";
      this.speed.value = 1;
      this.refresh(false);
      this.selected.value = this.homeId();
      const f = this.frame.peek();
      if (f) this.resumePlates(f);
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
    const plated = !!f && this.resumePlates(f);
    if (f && opts.announce && !plated) {
      const asc = f.rival?.training?.kind === "ascension" ? "rival" : f.training?.kind === "ascension" ? "you" : null;
      if (asc) this.announceAscension(f, asc, null);
      else this.announceRivalRun(f);
    }
    this.mind.value = opts.mind ?? null;
  }

  toMenu(): void {
    if (this.hosted) {
      this.leaveHosted();
      return;
    }
    this.composer.value = null;
    this.autosave(true);
    this.readSaves();
    batch(() => {
      this.celebration.value = null;
      this.announcement.value = null;
      this.phase.value = "start";
    });
  }

  /**
   * Leave a hosted match for the ordinary start screen. The seat stays the
   * player's (the server keeps it; this browser remembers the token), so
   * coming back to the address offers to rejoin. A page the match server
   * itself served goes to `?local`, which skips the probe that would bring it
   * straight back to the lobby.
   */
  leaveHosted(): void {
    const url = new URL(location.href);
    if (url.searchParams.has("host")) url.searchParams.delete("host");
    else url.searchParams.set("local", "");
    url.searchParams.delete("state");
    location.assign(url.toString().replace(/local=(&|$)/, "local$1"));
  }

  // ------------------------------------------------------------------ play

  setSpeed(s: Speed): void {
    if (this.hosted) {
      void this.hostSpeed(s);
      return;
    }
    // the speed and the pause belong to whoever owns the clock
    if (this.celebration.value || this.over || !this.sim.capabilities.ownsClock) return;
    if (s !== 0) this.resumeSpeed = s;
    this.speed.value = s;
  }

  togglePause(): void {
    if (this.hosted) {
      const st = this.hosted.info.peek()?.state;
      void this.hostSpeed(st === "paused" ? (this.hosted.info.peek()?.speed as Speed) || 1 : 0);
      return;
    }
    this.setSpeed(this.speed.value === 0 ? this.resumeSpeed : 0);
  }

  /**
   * A hosted match's speed and pause are the host seat's, sent to the server
   * (which tells everyone). Another seat pressing them is told whose they are.
   */
  private async hostSpeed(s: Speed): Promise<void> {
    const h = this.hosted;
    if (!h) return;
    const info = h.info.peek();
    if (!info || info.state === "lobby" || info.state === "finished") return;
    if (!h.seat.peek()?.host) {
      this.notify(`${hostName(info) ?? "The host"} sets the speed and the pause.`);
      return;
    }
    let res: { ok: boolean; message?: string } = { ok: true };
    if (s === 0) {
      if (info.state === "running") res = await h.control("pause");
    } else {
      if (info.speed !== s) res = await h.control("speed", s);
      if (res.ok && info.state === "paused") res = await h.control("resume");
    }
    if (!res.ok && res.message) this.notify(res.message, "warn");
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
      if (ok && SAVE_ORDERS.has(cmd.type)) this.autosave(true);
    });
    return ok;
  }

  /**
   * A dry run: what `cmd` would cost, take and lead to, now. Answers are
   * kept for the current tick, so a panel can ask on every render.
   */
  previewCommand(cmd: Command): PreviewResult {
    // a hosted answer arrives later: reading the epoch re-renders the asker when it does
    if (this.hosted) {
      void this.previewEpoch.value;
      try {
        return this.sim.preview(cmd);
      } catch (err) {
        return { ok: false, code: "error", message: err instanceof Error ? err.message : String(err) };
      }
    }
    const tick = this.frame.peek()?.tick ?? -1;
    const key = JSON.stringify(cmd);
    if (this.previewTick !== tick) {
      this.previewTick = tick;
      this.previews.clear();
    }
    const hit = this.previews.get(key);
    if (hit) return hit;
    let res: PreviewResult = { ok: false, code: "unavailable", message: "The sim could not plan this." };
    try {
      res = this.sim.preview(cmd);
    } catch (err) {
      res = { ok: false, code: "error", message: err instanceof Error ? err.message : String(err) };
    }
    this.previews.set(key, res);
    return res;
  }

  // -------------------------------------------------------------- composer

  /** Open the composer. From an origin, the map then picks the target; from a target, the origin defaults to the shorthand's. */
  openComposer(at: { origin?: number; target?: number; forces?: Forces }): void {
    const f = this.frame.peek();
    if (!f || this.over) return;
    let origin = at.origin ?? null;
    const target = at.target ?? null;
    const t = target === null ? null : f.bodies.find((b) => b.id === target) ?? null;
    // an attack or a relief is a fight: it opens with everything the origin has; a move opens with one warship
    const fight = !!t && (t.owner === "rival" || (t.owner === "you" && !!t.contest && t.contest.attacker !== "you"));
    if (origin === null && t && fight) origin = defaultOrigin(f, t);
    const have = availableAt(f, origin);
    const want = at.forces ?? (fight || purposeOf(f, origin, target) === "withdraw" ? have : { ships: Math.min(1, have.ships), troops: 0 });
    const fleet = clampFleet(want, have);
    // one drawer at a time: the composer takes the centre stage from the mind
    this.mind.value = null;
    this.composer.value = {
      kind: "fleet",
      origin,
      target,
      ...fleet,
      picking: target === null ? "target" : origin === null ? "origin" : null,
      yield: "cripple",
      warheads: 0,
    };
  }

  /**
   * Open the strike composer: from a rival world ("strike this world"), or
   * from an arsenal (then the map picks the target). The arsenal defaults to
   * the one the sim names for the target; the count to what the sim says gets
   * through, within what the arsenal holds.
   */
  openStrike(at: { origin?: number; target?: number; yield?: StrikeYield }): void {
    const f = this.frame.peek();
    if (!f || this.over) return;
    const target = at.target === undefined ? null : f.bodies.find((b) => b.id === at.target) ?? null;
    const y: StrikeYield = at.yield ?? "cripple";
    const opt = optionFor(target, y);
    const origin = at.origin ?? opt?.origin ?? arsenals(f)[0]?.id ?? null;
    const available = f.bodies.find((b) => b.id === origin)?.arsenal?.warheads ?? 0;
    this.mind.value = null;
    this.composer.value = {
      kind: "strike",
      origin,
      target: target?.id ?? null,
      ships: 0,
      troops: 0,
      picking: target === null ? "target" : null,
      yield: y,
      warheads: openingCount(opt, available),
    };
  }

  /** Change the order being composed; the fleet stays inside what the origin has. */
  setComposer(patch: Partial<Composer>): void {
    const c = this.composer.peek();
    const f = this.frame.peek();
    if (!c || !f) return;
    const next = { ...c, ...patch };
    if (c.kind === "strike") {
      const available = f.bodies.find((b) => b.id === next.origin)?.arsenal?.warheads ?? 0;
      const target = next.target === null ? null : f.bodies.find((b) => b.id === next.target) ?? null;
      // a new target or yield: open at what the sim says gets through
      const retarget = (patch.target !== undefined && patch.target !== c.target) || (patch.yield !== undefined && patch.yield !== c.yield);
      const want = retarget && patch.warheads === undefined ? openingCount(optionFor(target, next.yield), available) : next.warheads;
      this.composer.value = { ...next, warheads: clampWarheads(want, available) };
      return;
    }
    if (patch.origin !== undefined && patch.origin !== c.origin && patch.ships === undefined) {
      // a new origin: offer what it has, the same way the composer opened
      const have = availableAt(f, next.origin);
      next.ships = Math.min(Math.max(1, c.ships), have.ships);
      next.troops = Math.min(c.troops, have.troops);
    }
    const fleet = clampFleet(next, availableAt(f, next.origin));
    this.composer.value = { ...next, ...fleet };
  }

  /** A map click while the composer is picking: set that end of the order instead of selecting. Returns true when used. */
  pick(id: number): boolean {
    const c = this.composer.peek();
    if (!c?.picking) return false;
    if (c.kind === "strike" && c.picking === "origin" && !this.frame.peek()?.bodies.find((b) => b.id === id)?.arsenal) return true;
    if (c.picking === "target") this.setComposer({ target: id === c.origin ? c.target : id, picking: null });
    else this.setComposer({ origin: id, picking: c.target === null ? "target" : null });
    return true;
  }

  closeComposer(): void {
    this.composer.value = null;
  }

  /** Issue the composed order. */
  sendComposer(): boolean {
    const c = this.composer.peek();
    if (!c || c.origin === null || c.target === null) return false;
    const ok =
      c.kind === "strike"
        ? this.command({ type: "launch_strike", origin: c.origin, target: c.target, warheads: c.warheads, yield: c.yield })
        : this.command({ type: "send_fleet", origin: c.origin, target: c.target, ships: c.ships, troops: c.troops });
    if (ok) this.composer.value = null;
    return ok;
  }

  select(id: number | null): void {
    this.compactPanel.value = null;
    this.selected.value = id;
  }

  toggleCompactPanel(panel: "model" | "system" | null): void {
    batch(() => {
      const covered = this.mind.peek() || this.exchange.peek() || this.table.peek() || this.composer.peek();
      this.selected.value = null;
      this.mind.value = null;
      this.exchange.value = null;
      this.table.value = false;
      this.composer.value = null;
      this.compactPanel.value = !covered && this.compactPanel.peek() === panel ? null : panel;
    });
  }

  /**
   * Open a world's card from a list, a log line or a "Show" link, lighting
   * one of its installations if asked. The map keeps the player's view
   * (stage 10): the card shows the world, and its "show on map" control
   * centres it on request.
   */
  focus(id: number, opts: { infra?: InfraKind | null } = {}): void {
    const now = performance.now();
    batch(() => {
      this.select(id);
      if (opts.infra !== undefined) this.highlight.value = { body: id, infra: opts.infra, at: now };
    });
  }

  /** Centre a world on the map at the current zoom: the one camera move the game makes, and only when asked. */
  showOnMap(id: number): void {
    this.focusRequest.value = { id, at: performance.now() };
  }

  recentre(): void {
    this.recentreRequest.value++;
  }

  /** Open the mind drawer on a tab; the same tab again closes it. */
  openMind(tab: MindTab | null, toggle = false): void {
    this.mind.value = toggle && this.mind.peek() === tab ? null : tab;
    if (this.mind.peek()) this.composer.value = null;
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

  openTable(): void {
    this.exchange.value = null;
    this.table.value = true;
  }

  /**
   * Open the exchange (the player's own, not a place) on an offer. Without one it opens on the offer
   * that buys what you are shortest of from what you hold most of.
   */
  openExchange(at: { give?: Material; get?: Material; amount?: number } = {}): void {
    const f = this.frame.peek();
    if (!f?.exchange) return;
    const s = f.stockpiles;
    const mats: readonly Material[] = ["common", "volatiles", "rare"];
    const get = at.get ?? [...mats].sort((a, b) => s[a] - s[b])[0]!;
    const give = at.give && at.give !== get ? at.give : [...mats].filter((m) => m !== get).sort((a, b) => s[b] - s[a])[0]!;
    this.mind.value = null;
    this.table.value = false;
    this.exchange.value = at.amount ? { give, get, amount: at.amount } : { give, get };
  }

  /** Dev tools: advance immediately, processing events as live. */
  stepNow(ticks: number): void {
    if (this.over || !this.sim.capabilities.ownsClock) return;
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
    if (this.hosted) {
      this.hostedTick(this.hosted, dt);
      for (const fn of this.listeners) fn(ts);
      return;
    }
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

  /**
   * One animation frame of a hosted match. The phase follows the server: the
   * lobby until the match runs and this seat has a frame, then play. The
   * first frame after joining or re-attaching carries the history and is
   * read as history (no plates, no beats); later ones are live. The clock is
   * interpolated from the host's rate (see sim/remote/clock.ts), and the
   * speed shown is the host's.
   */
  private hostedTick(h: RemoteSim, dt: number): void {
    const info = h.info.peek();
    const seated = !!h.seat.peek();
    const inMatch = seated && !!info && info.state !== "lobby" && h.hasFrame;
    if (!inMatch) {
      if (this.phase.peek() !== "lobby") this.enterLobby();
      // seated in the lobby: the seat's own system behind the table, drifting as the start screen's does
      if (seated && h.hasFrame && this.hostedDirty) {
        this.hostedDirty = false;
        this.guard(() => this.refresh(false));
      }
      const f = this.frame.peek();
      if (f) {
        this.acc += dt * ATTRACT_RATE;
        this.clock.value = f.tick + this.acc;
      }
    } else {
      if (this.phase.peek() !== "playing") this.enterHostedMatch(info.mode);
      else if (this.hostedDirty) {
        this.hostedDirty = false;
        this.guard(() => this.refresh(true));
      }
      const f = this.frame.peek();
      if (f) this.clock.value = info.state === "finished" ? f.tick : Math.max(f.tick, h.clock.read(performance.now()));
    }
    const sp: Speed = info?.state === "running" ? (info.speed === 2 || info.speed === 4 ? info.speed : 1) : 0;
    if (this.speed.peek() !== sp) this.speed.value = sp;
    // the table has finished while you watched (out early): the card comes back with the final result
    const state = info?.state ?? null;
    if (state === "finished" && this.hostedState && this.hostedState !== "finished" && this.phase.peek() === "playing" && this.frame.peek()?.match.outcome && !this.celebration.peek()) this.showResult();
    this.hostedState = state;
  }

  private enterLobby(): void {
    this.resetSession();
    batch(() => {
      this.frame.value = null;
      this.phase.value = "lobby";
    });
  }

  private enterHostedMatch(mode: MatchMode): void {
    this.hostedDirty = false;
    this.guard(() => {
      this.resetSession();
      batch(() => {
        this.mode.value = mode;
        this.phase.value = "playing";
        // the peak this browser saw before a reload or a rejoin (frames carry no history)
        this.stats.value = { ...this.stats.peek(), peakThroughput: this.hosted?.peak ?? 0 };
      });
      this.refresh(false);
      this.selected.value = this.homeId();
      const f = this.frame.peek();
      if (f) {
        this.resumePlates(f);
        // a decided match (or your own defeat) shows its card on arrival
        if (f.match.outcome) this.showResult();
      }
    });
  }

  private resetSession(): void {
    this.acc = 0;
    this.nextEvent = 0;
    this.celebrated = false;
    this.lastSavedTick = -1;
    this.previews.clear();
    this.previewTick = -1;
    batch(() => {
      this.composer.value = null;
      this.holds.value = new Map();
      this.log.value = [];
      this.firstSighting.value = null;
      this.celebration.value = null;
      this.announcement.value = null;
      this.select(null);
      this.hovered.value = null;
      this.error.value = null;
      this.mind.value = null;
      this.table.value = false;
      this.exchange.value = null;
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
      if (f.compute.throughput > st.peakThroughput) {
        this.stats.value = { ...st, peakThroughput: f.compute.throughput };
        if (this.phase.peek() === "playing") this.hosted?.notePeak(f.compute.throughput);
      }
      if (!live) this.clock.value = f.tick + this.acc;
      this.trackWar(f);
    });
    if (!live) {
      if (f.opening?.finished || f.match.outcome) this.celebrated = true;
      return;
    }
    if (fresh.some((e) => SAVE_ON.has(e.kind))) this.autosave(true);
    const startedEvent = (kind: GameEvent["kind"], player?: number) =>
      fresh.find((e) => e.kind === kind && (player === undefined || e.actor_id === null || e.actor_id === player))?.text ?? null;
    // what changed for each opponent since the last frame: a run, an ascension, a defeat
    const news = prev ? tableNews(prev, f) : null;
    const impact = prev ? this.impactOf(fresh) : null;
    // a rival salvo's plate, while that salvo is still in flight, gives way only to a newer salvo or its own landing
    const holding = this.holdsSalvo(f);
    if (prev && this.newSalvo(prev, f)) {
      // a rival strike at one of your worlds: the heaviest plate, announced inside newSalvo
    } else if (impact && !holding) {
      this.announceImpact(impact.body, impact.impact);
    } else if (holding) {
      // the salvo plate stays until it lands or is dismissed; what else happened is in the log
    } else if (news?.ascension) {
      this.announceAscension(f, "rival", startedEvent("rival_ascension_started", news.ascension), news.ascension);
    } else if (prev && f.training?.kind === "ascension" && prev.training?.kind !== "ascension") {
      this.announceAscension(f, "you", startedEvent("ascension_started"));
    } else if (news?.defeated) {
      this.announceDefeat(news.defeated, startedEvent("player_defeated", news.defeated));
    } else if (news?.run) {
      this.announceRivalRun(f, news.run);
    } else if (prev && this.newIncoming(prev, f)) {
      // announced inside newIncoming
    } else {
      const a = this.announcement.peek();
      const fight = prev ? newBattleAtYours(prev, f) : null;
      if (a?.kind === "incoming" && !a.battle && a.transit !== undefined && !f.transits.some((t) => t.id === a.transit) && a.body !== undefined && attackAt(f, a.body, a.player)) {
        // the fleet landed and the fight began: the plate becomes the battle's, for a fresh stay
        this.announcement.value = { ...a, id: a.id + 1, at: performance.now(), battle: true };
      } else if (!a && fight) {
        // a battle began at a world of yours with no plate up (the inbound one was dismissed, or never seen)
        this.announceBattle(f, fight.body, fight.player);
      } else if (a && !this.stillTrue(a, f)) {
        // what the plate announced is over (the run ended, the fleet landed, the battle ended): the plate goes
        this.announcement.value = null;
      }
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
    } else if (this.hosted && prev?.match.outcome && f.match.outcome && (prev.match.outcome.winner_id !== f.match.outcome.winner_id || prev.match.outcome.tick !== f.match.outcome.tick)) {
      // hosted: you were out while the others played on, and now the table has its winner
      this.announcement.value = null;
      this.showResult();
    } else if (tierUp && !f.match.outcome) {
      this.beginCelebration(f, { opening: false, outcome: null, stage: "beat", added });
    }
  }

  /** Whether a rival salvo's plate is up and its salvo still in flight. */
  private holdsSalvo(f: Frame): boolean {
    const a = this.announcement.peek();
    return !!a && a.kind === "salvo" && f.transits.some((t) => t.id === a.transit);
  }

  /** Whether an announcement still describes the frame. */
  private stillTrue(a: Announcement, f: Frame): boolean {
    if (a.kind === "incoming" && a.battle) return a.body !== undefined && !!attackAt(f, a.body, a.player);
    if (a.kind === "incoming" || a.kind === "salvo") return f.transits.some((t) => t.id === a.transit);
    if (a.kind === "impact" || a.kind === "defeat") return true; // a beat: it leaves by itself
    const them = a.side === "rival" ? opponentOf(f, a.player) : null;
    const run = a.side === "you" ? f.training : them?.training ?? null;
    return !!run && run.target_tier === a.targetTier && run.kind === a.kind;
  }

  /** A player lost their homeworld and is out of the match: public news, a plate that leaves by itself. */
  private announceDefeat(player: number, line: string | null): void {
    const a = this.announcement.peek();
    this.announcement.value = {
      id: (a?.id ?? 0) + 1,
      side: "rival",
      kind: "defeat",
      targetTier: 0,
      targetName: "",
      wins: false,
      home: null,
      site: null,
      line,
      at: performance.now(),
      player,
    };
  }

  /**
   * A rival attack on one of your worlds came into sight: announce it, unless
   * a heavier plate (a winning run, an ascension, a salvo) is up.
   */
  private newIncoming(prev: Frame, f: Frame): boolean {
    const before = new Set(incoming(prev).map((i) => i.transit.id));
    const fresh = incoming(f).find((i) => !before.has(i.transit.id));
    if (!fresh) return false;
    const a = this.announcement.peek();
    if (a && (a.kind === "ascension" || a.kind === "salvo" || (a.kind === "training" && a.wins))) return true;
    this.announceIncoming(f, fresh);
    return true;
  }

  /** A rival salvo bound for one of your worlds appeared: nothing outranks it. */
  private newSalvo(prev: Frame, f: Frame): boolean {
    const before = new Set(incomingSalvos(prev).map((s) => s.transit.id));
    const fresh = incomingSalvos(f).find((s) => !before.has(s.transit.id));
    if (!fresh) return false;
    this.announceSalvo(fresh.transit.id, fresh.transit.destination);
    return true;
  }

  private announceSalvo(transit: number, body: number): void {
    const t = this.frame.peek()?.transits.find((x) => x.id === transit);
    this.announcement.value = {
      player: t?.owner_id,
      id: (this.announcement.peek()?.id ?? 0) + 1,
      side: "rival",
      kind: "salvo",
      targetTier: 0,
      targetName: "",
      wins: true,
      home: null,
      site: null,
      line: null,
      at: performance.now(),
      transit,
      body,
    };
  }

  /** Show a salvo's plate again (from its countdown row). */
  showSalvo(transit: number): void {
    const s = incomingSalvos(this.frame.peek() ?? { bodies: [], transits: [] }).find((x) => x.transit.id === transit);
    if (s) this.announceSalvo(s.transit.id, s.transit.destination);
  }

  /**
   * A salvo arrived: what it did, from the events that report it. The
   * gravest result wins when several arrive at once.
   */
  private impactOf(fresh: GameEvent[], f: Frame | null = this.frame.peek()): { body: number; impact: Impact } | null {
    const at = (kind: GameEvent["kind"]) => fresh.find((e) => e.kind === kind && e.body !== null) ?? null;
    // the salvo's numbers as the sim states them: on the arrival event, else the world's last salvo;
    // only an engine that states neither has its sentence read
    const counts = (body: number): { stopped: number; of: number } | null => {
      const e = fresh.find((x) => (x.kind === "strike_landed" || x.kind === "strike_intercepted" || x.kind === "world_crippled" || x.kind === "world_destroyed") && x.body === body && x.strike);
      if (e?.strike && e.strike.intercepted !== null) return { stopped: e.strike.intercepted, of: e.strike.launched };
      const last = f?.bodies.find((b) => b.id === body)?.last_salvo ?? null;
      if (last) return { stopped: last.intercepted, of: last.launched };
      const said = fresh.find((x) => (x.kind === "strike_landed" || x.kind === "strike_intercepted") && x.body === body);
      return said ? interceptCount(said.text) : null;
    };
    const by = (e: GameEvent): Owner => e.actor ?? "you";
    const who = (e: GameEvent): number | null => e.actor_id ?? null;
    const strip = (text: string) => text.replace(/^[^.]+\.\s+/, "");
    const destroyed = at("world_destroyed");
    if (destroyed) {
      const c = counts(destroyed.body!);
      return { body: destroyed.body!, impact: { by: by(destroyed), player: who(destroyed), result: "destroyed", stopped: c?.stopped ?? null, of: c?.of ?? null, line: strip(destroyed.text) } };
    }
    const crippled = at("world_crippled");
    if (crippled) {
      const c = counts(crippled.body!);
      return { body: crippled.body!, impact: { by: by(crippled), player: who(crippled), result: "crippled", stopped: c?.stopped ?? null, of: c?.of ?? null, line: strip(crippled.text) } };
    }
    const stopped = at("strike_intercepted");
    if (stopped) {
      const c = counts(stopped.body!);
      return { body: stopped.body!, impact: { by: by(stopped), player: who(stopped), result: "stopped", stopped: c?.stopped ?? null, of: c?.of ?? null, line: strip(stopped.text) } };
    }
    const disarmed = at("strike_disarmed");
    if (disarmed) return { body: disarmed.body!, impact: { by: by(disarmed), player: who(disarmed), result: "disarmed", stopped: null, of: null, line: strip(disarmed.text) } };
    return null;
  }

  private announceImpact(body: number, impact: Impact): void {
    const a = this.announcement.peek();
    // a rival salvo still in the air keeps its plate unless this impact is the gravest news
    if (a && a.kind === "salvo" && impact.result !== "destroyed" && this.frame.peek()?.transits.some((t) => t.id === a.transit)) return;
    this.announcement.value = {
      id: (a?.id ?? 0) + 1,
      side: impact.by,
      kind: "impact",
      targetTier: 0,
      targetName: "",
      wins: impact.result === "destroyed",
      home: null,
      site: null,
      line: impact.line,
      at: performance.now(),
      body,
      impact,
      ...(impact.by === "rival" && impact.player !== null ? { player: impact.player } : {}),
    };
  }

  /** On loading a match mid-war the standing plates come back: a salvo first, then an attack in sight. */
  private resumePlates(f: Frame): boolean {
    if (f.match.outcome) return false;
    const salvo = incomingSalvos(f)[0];
    if (salvo) this.announceSalvo(salvo.transit.id, salvo.transit.destination);
    else {
      const first = incoming(f)[0];
      const fight = first ? null : battlesAtYours(f)[0];
      if (first) this.announceIncoming(f, first);
      else if (fight) this.announceBattle(f, fight.body, fight.player);
      else return false;
    }
    return true;
  }

  /** A battle for a world of yours, with no inbound plate to turn into it: the same plate, already fighting. */
  private announceBattle(f: Frame, body: number, player: number): void {
    const a = this.announcement.peek();
    this.announcement.value = {
      id: (a?.id ?? 0) + 1,
      side: "rival",
      kind: "incoming",
      targetTier: 0,
      targetName: "",
      wins: isHomeworld(f, body),
      home: f.rival?.home ?? null,
      site: null,
      line: null,
      at: performance.now(),
      body,
      player,
      battle: true,
    };
  }

  private announceIncoming(f: Frame, fresh: ReturnType<typeof incoming>[number]): void {
    const a = this.announcement.peek();
    this.announcement.value = {
      id: (a?.id ?? 0) + 1,
      side: "rival",
      kind: "incoming",
      targetTier: 0,
      targetName: "",
      // an attack on the homeworld you hold is the whole game
      wins: isHomeworld(f, fresh.body.id),
      home: f.rival?.home ?? null,
      site: null,
      line: null,
      at: performance.now(),
      transit: fresh.transit.id,
      body: fresh.body.id,
      player: fresh.transit.owner_id,
    };
  }

  /** War bookkeeping each frame: hold lengths, a composer whose order no longer makes sense. */
  private trackWar(f: Frame): void {
    const holds = this.holds.peek();
    let changed = false;
    const next = new Map<number, number>();
    for (const b of f.bodies) {
      const c = b.contest;
      if (c?.stage !== "hold" || c.remaining_ticks === null) continue;
      // the sim's own length when it sends one; otherwise the longest remaining seen
      const len = c.hold_ticks ?? Math.max(holds.get(b.id) ?? 0, c.remaining_ticks);
      next.set(b.id, len);
      if (holds.get(b.id) !== len) changed = true;
    }
    if (changed || next.size !== holds.size) this.holds.value = next;
    const c = this.composer.peek();
    if (c && f.match.outcome) this.composer.value = null;
  }

  private announceRivalRun(f: Frame, player: number | undefined = f.rival?.id): void {
    const them = opponentOf(f, player);
    const run = them?.training;
    if (!them || !run) return;
    this.announcement.value = {
      id: (this.announcement.peek()?.id ?? 0) + 1,
      side: "rival",
      player: them.id,
      kind: run.kind,
      targetTier: run.target_tier,
      targetName: run.target_name,
      wins: run.target_tier >= f.match.winning_tier,
      home: them.home,
      site: run.site,
      line: null,
      at: performance.now(),
    };
  }

  /**
   * Either side began an ascension: the heaviest beat in the game. The site
   * is revealed. The map turns to the rival's site only when the player has
   * nothing open (no world panel, drawer or composer); otherwise the plate's
   * "Show" does it when they are ready.
   */
  private announceAscension(f: Frame, side: Owner, line: string | null, player?: number): void {
    const them = side === "rival" ? opponentOf(f, player ?? f.rival?.id) : null;
    const run = side === "you" ? f.training : them?.training;
    if (!run) return;
    this.announcement.value = {
      id: (this.announcement.peek()?.id ?? 0) + 1,
      side,
      player: them?.id,
      kind: "ascension",
      targetTier: run.target_tier,
      targetName: run.target_name,
      wins: run.target_tier >= f.match.winning_tier,
      home: them?.home ?? null,
      site: run.site,
      line,
      at: performance.now(),
    };
    const idle = this.selected.peek() === null && this.mind.peek() === null && this.composer.peek() === null;
    if (side === "rival" && run.site !== null && idle) this.select(run.site);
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
    if (!f || this.phase.value !== "playing" || this.error.value || !this.sim.capabilities.canSave) return;
    this.lastSaveWall = performance.now();
    if (!force && f.tick === this.lastSavedTick) return;
    try {
      const mode = f.match.mode;
      const snapshot = this.sim.save();
      const rec: SaveRecord = {
        v: 1,
        sim: this.sim.kind,
        rules: RULES,
        mode,
        seed: f.seed,
        system: this.sim.system,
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
        if (f.rival.personality) rec.rival = f.rival.personality;
      }
      // a solo game saves 0: its label never invents a rival
      if (isMatch(mode)) rec.rivals = Math.max(0, Math.max(f.match.players, f.players.length) - 1);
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
    if (!this.sim.capabilities.canSave) {
      this.saves.value = { opening: null, skirmish: null, full: null };
      return;
    }
    const read = (mode: MatchMode): SaveRecord | null => {
      const rec = this.stores[mode].read();
      if (!rec || rec.sim !== this.sim.kind || (rec.mode ?? "opening") !== mode) return null;
      return rec;
    };
    this.saves.value = { opening: read("opening"), skirmish: read("skirmish"), full: read("full") };
  }

  /** The engine refused this save as from an earlier version: remember that, so it is shown as such and never tried again. */
  private markRefused(rec: SaveRecord): void {
    const mode = recordMode(rec);
    const marked: SaveRecord = { ...rec, refused: true };
    this.stores[mode].write(marked);
    this.saves.value = { ...this.saves.value, [mode]: marked };
  }

  discardSave(mode: MatchMode = this.mode.peek()): void {
    this.stores[mode].clear();
    this.saves.value = { ...this.saves.value, [mode]: null };
  }

  /** The game's own rules, unless the address asks for a fixture ruleset (`?mode=opening|skirmish`, dev). */
  /** Read the rules from this engine: a hosted match's page loads one of its own for them. */
  useRulesFrom(source: RulesSource): void {
    this.rulesBook.value = new RulesBook(source);
  }

  private initialMode(): MatchMode {
    let want: string | null = null;
    try {
      want = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("mode");
    } catch {
      want = null;
    }
    const modes = this.modes.peek();
    return modes.find((m) => m === want) ?? gameRules(modes);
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

/**
 * Whether a sim plays a game with an empty table (stage 9): one seat, no
 * opponents. An older build refuses the empty list, or ignores it and seats
 * a rival; either way its frame says more than one player. Starts a
 * throwaway session, like `probeModes`.
 */
export function probeSolo(sim: SimClient, mode: MatchMode): boolean {
  if (mode === "opening") return false;
  try {
    sim.newGame(1, mode, []);
    const f = normalizeFrame(sim.frame(0));
    return f.match.mode === mode && f.match.players === 1 && f.players.length === 1 && f.rival === null;
  } catch {
    return false;
  }
}

/** The rules a new game starts with: the game's own where the build can play them (an old wasm learnt them late). */
export function gameRules(modes: readonly MatchMode[]): MatchMode {
  return modes.includes("full") ? "full" : modes.includes("skirmish") ? "skirmish" : "opening";
}

/** The most recently saved of the slots, whatever its rules. */
export function latestSave(saves: Readonly<Record<MatchMode, SaveRecord | null>>): SaveRecord | null {
  let best: SaveRecord | null = null;
  for (const rec of Object.values(saves)) {
    if (rec && (!best || rec.savedAt > best.savedAt)) best = rec;
  }
  return best;
}

/**
 * The remembered table. Before there was one game, a table was remembered per
 * mode: the first visit after carries over the one last chosen (the mode the
 * start screen was last left on first, then the longer game's, then the
 * skirmish's). A first visit ever is set with `DEFAULT_TABLE`.
 */
export function rememberedTable(storage: Pick<Storage, "getItem"> | null): readonly Personality[] {
  if (!storage) return DEFAULT_TABLE;
  try {
    const own = parseRivals(storage.getItem(TABLE_KEY));
    if (own) return own;
    const last = storage.getItem(OLD_MODE_KEY);
    const order = last === "skirmish" ? (["skirmish", "full"] as const) : (["full", "skirmish"] as const);
    for (const mode of order) {
      const list = parseRivals(storage.getItem(`${OLD_RIVALS_KEY}.${mode}`));
      if (list) return list;
      const one = PERSONALITIES.find((p) => p === storage.getItem(`${OLD_RIVAL_KEY}.${mode}`));
      if (one) return [one];
    }
  } catch {
    /* storage unavailable */
  }
  return DEFAULT_TABLE;
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** A remembered list of opponents (empty: a table set to play alone), or null when it is not one. */
export function parseRivals(raw: string | null): Personality[] | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v) || v.length > MAX_RIVALS) return null;
    const out = v.map((x) => PERSONALITIES.find((p) => p === x));
    return out.every((p): p is Personality => !!p) ? out : null;
  } catch {
    return null;
  }
}

/** An opponent by id, from the roster (the frame's `rival` is only the one closest to winning). */
function opponentOf(f: Frame, id: number | undefined | null): Player | null {
  if (id === undefined || id === null) return f.players.find((p) => !p.you && p.id === f.rival?.id) ?? null;
  return f.players.find((p) => !p.you && p.id === id) ?? null;
}

/** Whether `body` is the homeworld you hold: losing it puts you out of the match. */
export function isHomeworld(f: Pick<Frame, "bodies">, body: number): boolean {
  return f.bodies.some((b) => b.id === body && b.is_home && b.owner === "you" && !b.destroyed);
}

/**
 * A world of yours with a battle on it that someone else started (not your
 * own relief): the world, when `player` (if given) is the one attacking.
 */
export function attackAt(f: Pick<Frame, "bodies" | "you">, body: number, player?: number): Body | null {
  const b = f.bodies.find((x) => x.id === body);
  const c = b?.contest;
  if (!b || !c?.engagement || b.owner !== "you" || c.attacker_id === f.you) return null;
  return player === undefined || c.attacker_id === player ? b : null;
}

/** Every battle being fought for a world of yours, with who attacks. */
export function battlesAtYours(f: Pick<Frame, "bodies" | "you">): { body: number; player: number }[] {
  return f.bodies.filter((b) => attackAt(f, b.id)).map((b) => ({ body: b.id, player: b.contest!.attacker_id }));
}

/** A battle for a world of yours that began since the last frame. */
export function newBattleAtYours(prev: Pick<Frame, "bodies" | "you">, f: Pick<Frame, "bodies" | "you">): { body: number; player: number } | null {
  return battlesAtYours(f).find((x) => !attackAt(prev, x.body)) ?? null;
}

/**
 * What changed for the opponents between two frames, one item of each kind
 * (the one closest to winning first): a run toward a new tier, an ascension,
 * a defeat. Pure.
 */
export function tableNews(prev: Frame, f: Frame): { run?: number; ascension?: number; defeated?: number } {
  const out: { run?: number; ascension?: number; defeated?: number } = {};
  const lead = f.rival?.id;
  const order = f.players.filter((p) => !p.you).sort((a, b) => Number(b.id === lead) - Number(a.id === lead) || a.id - b.id);
  for (const p of order) {
    const was = prev.players.find((x) => x.id === p.id);
    if (!was) continue;
    if (p.defeated && !was.defeated) out.defeated ??= p.id;
    if (p.defeated) continue;
    const run = p.training;
    const before = was.training;
    if (run?.kind === "ascension" && before?.kind !== "ascension") out.ascension ??= p.id;
    else if (run && (!before || before.target_tier !== run.target_tier)) out.run ??= p.id;
  }
  return out;
}
