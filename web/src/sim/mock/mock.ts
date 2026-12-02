/**
 * MockSim: a believable TypeScript stand-in for the Rust simulation. It
 * conforms to contract.ts exactly and follows the same shape of rules
 * (orbits, travel, costs, per-family projects, the energy/capacity coupling,
 * training with stalls, the opening tracker and events) so the UI can be
 * built, tuned and screenshotted before the wasm module exists.
 *
 * A skirmish (`newGame(seed, "skirmish")`) adds a scripted rival, world
 * roles, sensors, launch windows, singular sites, remnants, relay cuts and
 * the two win paths. The rival is a timeline, not an AI: good enough to see
 * every state the UI has to draw.
 *
 * Skirmish and full matches also have the mind (mind.ts): agents, research,
 * training costs and the engine's allocation of free throughput. A full match
 * (`"full"`) climbs to Transcendent and ends in the ascension sequence.
 */
import type {
  Agent,
  AgentKind,
  AssaultOption,
  Body,
  BodyKind,
  Command,
  Compute,
  Condition,
  ExpeditionOption,
  EventKind,
  EventTone,
  Frame,
  GameEvent,
  Infra,
  InfraEffect,
  InfraKind,
  Intel,
  LaunchWindow,
  MatchMode,
  Model,
  Opening,
  OpeningStep,
  Orbit,
  Outcome,
  Owner,
  ProjectOption,
  Research,
  Resources,
  Rival,
  SiteKind,
  TrackKind,
  TrainingOption,
  TrainingRun,
  Traits,
  Transit,
} from "../contract";
import { SimError, type CommandResult, type SimClient } from "../client";
import { absolutePosition, indexBodies, type Vec } from "../../lib/orbit";
import { generateSystem } from "./system";
import * as R from "./rules";
import { SK, FULL, ROLES, furnacePct, generateSkirmish, maxLevel, minePerLevel, rivalPlan, scaled, travelTicks, type ExpeditionKind } from "./skirmish";
import * as M from "./mind";

interface MInfra {
  kind: InfraKind;
  level: number;
  max_level: number;
  condition: Condition | null;
  wear: number;
  project: { kind: "upgrade" | "repair"; remaining: number; total: number } | null;
}

interface MBody {
  id: number;
  name: string;
  kind: BodyKind;
  orbit: Orbit;
  traits: Traits;
  is_home: boolean;
  intel: Intel;
  connected: boolean;
  infra: MInfra[];
  // --- skirmish only
  /** Who really holds it (the player sees this only through sensors or a survey). */
  owner?: Owner | null;
  site?: SiteKind | null;
  garrison?: number;
  /** Tick at which a cut relay restores itself. */
  relay_restore?: number | null;
  rival_home?: boolean;
}

interface MTraining {
  target_tier: number;
  progress: number;
  stalled: boolean;
  /** Absent in saves from before the ascension: an ordinary run. */
  kind?: "training" | "ascension";
  site?: number | null;
}

interface MProject {
  track: TrackKind;
  target_level: number;
  progress: number;
  required: number;
  throughput: number;
  paused: boolean;
  /** Research Director bonus, in hundredths of a tick. */
  carry: number;
}

/** Skirmish and full: agents and research. */
interface MindState {
  /** Deployed agents, in deployment order (the order they are served). */
  agents: { kind: AgentKind; suspended: boolean }[];
  levels: Partial<Record<TrackKind, number>>;
  project: MProject | null;
}

interface MTransit extends Transit {
  /** Rival transits: the player has been told it is coming. */
  announced?: boolean;
}

interface SkState {
  rival: {
    tier: number;
    training: MTraining | null;
    plan: number[];
    next_move: number;
    /** The tick the rival may next start a run. */
    next_run: number;
    raided_run: boolean;
  };
  outcome: Outcome | null;
  /** Rival worlds the player has had in sight at least once. */
  sighted: number[];
}

export interface MockState {
  version: 1;
  /** Absent in saves from before skirmishes existed. */
  mode?: MatchMode;
  seed: number;
  tick: number;
  tier: number;
  stockpiles: Resources;
  bodies: MBody[];
  transits: MTransit[];
  next_transit: number;
  events: GameEvent[];
  next_event: number;
  training: MTraining | null;
  opening_completed: OpeningStep[];
  sk?: SkState;
  mind?: MindState;
}

const STEPS: readonly OpeningStep[] = [
  "survey_a_world",
  "claim_a_world",
  "raise_throughput",
  "start_training",
  "complete_training",
];

const MAX_EVENTS = 240;
const ENDED = "The match has ended.";

const zero = (): Resources => ({ common: 0, volatiles: 0, rare: 0 });

const MATERIAL_WORD: Record<keyof Resources, string> = {
  common: "common materials",
  volatiles: "volatiles",
  rare: "rare materials",
};

function shortfall(have: Resources, cost: Resources): string | null {
  for (const k of ["common", "volatiles", "rare"] as const) {
    if (have[k] < cost[k]) return `Not enough ${MATERIAL_WORD[k]}: ${Math.floor(have[k])} of ${cost[k]}.`;
  }
  return null;
}

function tierName(tier: number): string {
  return R.TIER_NAMES[tier] ?? (tier >= 5 ? "Superintelligence" : `Tier ${tier}`);
}

/** A full match offers the ascension complex on every world the player holds (level 0 until built). */
function complexInfra(): MInfra {
  return { kind: "ascension_complex", level: 0, max_level: 1, condition: null, wear: 0, project: null };
}

function infra(kind: InfraKind, level: number, body?: BodyKind): MInfra {
  const buildable = R.BUILDABLE.includes(kind);
  return {
    kind,
    level,
    max_level: body && buildable ? maxLevel(body, kind) : buildable ? R.MAX_LEVEL : 3,
    condition: level > 0 ? "operational" : null,
    wear: 0,
    project: null,
  };
}

const INFRA_NAMES: Record<InfraKind, string> = {
  command_nexus: "Command nexus",
  mining_site: "Mining site",
  energy_producer: "Energy producer",
  datacenter: "Datacenter",
  relay_uplink: "Relay uplink",
  shipyard_ring: "Shipyard ring",
  military_works: "Military works",
  ground_defense_site: "Ground defences",
  ascension_complex: "Ascension complex",
};

const TRANSIT_WORD: Record<ExpeditionKind, string> = {
  survey: "Probe",
  claim: "Colony package",
  pacify: "Pacification force",
  raid: "Raid",
  assault: "Assault force",
};

export class MockSim implements SimClient {
  readonly kind = "mock" as const;
  private s: MockState;
  /**
   * Presets only: launch windows pinned to an absolute tick. The mock's own
   * window search (like the engine's) almost never finds one in a skirmish
   * system, whose worlds move slowly against a 180-tick horizon, so the
   * window state has to be staged to be seen at all. Not saved.
   */
  private pinnedWindows = new Map<string, { best_ticks: number; at: number }>();

  constructor(seed = 1, mode: MatchMode = "opening") {
    this.s = MockSim.initialState(seed, mode);
  }

  static initialState(seed: number, mode: MatchMode = "opening"): MockState {
    if (mode === "skirmish" || mode === "full") return MockSim.skirmishState(seed, mode);
    const gen = generateSystem(seed);
    const bodies: MBody[] = gen.map((g) => ({
      ...g,
      intel: g.is_home ? "owned" : "obscured",
      connected: g.is_home,
      infra: g.is_home
        ? [
            infra("command_nexus", 1),
            infra("mining_site", 1),
            infra("energy_producer", 1),
            infra("datacenter", 1),
            infra("relay_uplink", 1),
            infra("ground_defense_site", 1),
          ]
        : [],
    }));
    return {
      version: 1,
      seed,
      tick: 0,
      tier: 1,
      stockpiles: { ...R.START_STOCKPILES },
      bodies,
      transits: [],
      next_transit: 1,
      events: [],
      next_event: 0,
      training: null,
      opening_completed: [],
    };
  }

  private static homeInfra(kind: BodyKind, full: boolean): MInfra[] {
    const list = [
      infra("command_nexus", 1),
      infra("mining_site", 1, kind),
      infra("energy_producer", 1, kind),
      infra("datacenter", 1, kind),
      infra("relay_uplink", 1),
      infra("ground_defense_site", 2),
    ];
    if (full) list.push(complexInfra());
    return list;
  }

  private static skirmishState(seed: number, mode: "skirmish" | "full" = "skirmish"): MockState {
    const full = mode === "full";
    const gen = generateSkirmish(seed);
    const bodies: MBody[] = gen.map((g) => {
      const mine = g.owner === "you";
      return {
        id: g.id,
        name: g.name,
        kind: g.kind,
        orbit: g.orbit,
        traits: g.traits,
        is_home: g.is_home,
        intel: mine ? "owned" : "obscured",
        connected: g.owner !== null,
        infra: g.owner ? MockSim.homeInfra(g.kind, full) : [],
        owner: g.owner,
        site: g.site,
        garrison: g.garrison,
        relay_restore: null,
        rival_home: g.owner === "rival",
      };
    });
    return {
      version: 1,
      mode,
      seed,
      tick: 0,
      tier: 1,
      stockpiles: { ...SK.startStockpiles },
      bodies,
      transits: [],
      next_transit: 1,
      events: [],
      next_event: 0,
      training: null,
      opening_completed: [],
      sk: {
        rival: { tier: 1, training: null, plan: rivalPlan(gen), next_move: 24, next_run: 150, raided_run: false },
        outcome: null,
        sighted: [],
      },
      mind: { agents: [], levels: {}, project: null },
    };
  }

  // ---------------------------------------------------------------- SimClient

  newGame(seed: number, mode: MatchMode = "opening"): void {
    this.s = MockSim.initialState(seed, mode);
    this.pinnedWindows.clear();
  }

  load(snapshot: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(snapshot);
    } catch {
      throw new SimError("bad_snapshot", "Snapshot is not valid JSON.");
    }
    const st = parsed as Partial<MockState>;
    if (!st || st.version !== 1 || !Array.isArray(st.bodies)) {
      throw new SimError("bad_snapshot", "Snapshot is not a mock save.");
    }
    this.s = st as MockState;
    this.pinnedWindows.clear();
  }

  save(): string {
    return JSON.stringify(this.s);
  }

  step(ticks: number): number {
    const n = Math.max(1, Math.floor(ticks));
    for (let i = 0; i < n; i++) this.tick();
    return this.s.tick;
  }

  frame(eventsFrom: number): Frame {
    const s = this.s;
    const compute = this.compute();
    const training = this.trainingRun(compute);
    const option = this.trainingOption(compute);
    const sk = s.sk;
    return {
      tick: s.tick,
      seed: s.seed,
      model: this.model(s.tier),
      stockpiles: { ...s.stockpiles },
      income: this.income(),
      compute,
      training,
      training_option: option,
      bodies: s.bodies.map((b) => this.bodyView(b)),
      transits: s.transits.filter((t) => this.transitVisible(t)).map(({ announced: _a, ...t }) => ({ ...t })),
      events: s.events.filter((e) => e.index >= eventsFrom).map((e) => ({ ...e })),
      next_event_index: s.next_event,
      opening: sk ? null : this.opening(),
      match: sk
        ? { mode: this.full ? "full" : "skirmish", winning_tier: this.finalTier, outcome: sk.outcome ? { ...sk.outcome } : null }
        : { mode: "opening", winning_tier: 2, outcome: null },
      rival: sk ? this.rivalView() : null,
      agents: this.agentsView(compute),
      research: this.researchView(compute),
    };
  }

  command(command: Command): CommandResult {
    const fail = (code: string, message: string): CommandResult => ({ ok: false, code, message });
    const s = this.s;
    if (s.sk?.outcome) return fail("match_over", ENDED);
    switch (command.type) {
      case "survey":
      case "claim":
      case "pacify":
      case "raid":
      case "assault": {
        const kind = command.type;
        const b = this.body(command.target);
        if (!b) return fail("unknown_body", "No such body.");
        const opt = this.expeditionOption(b, kind);
        if (!opt) return fail("not_available", `${b.name} cannot be targeted that way.`);
        if (!opt.enabled) return fail("not_available", opt.reason ?? "Not available.");
        this.pay(opt.cost);
        this.launch(kind, opt.origin, b.id, opt.ticks, "you");
        const ev: Record<ExpeditionKind, EventKind> = {
          survey: "survey_launched",
          claim: "claim_launched",
          pacify: "pacify_launched",
          raid: "raid_launched",
          assault: "assault_launched",
        };
        const hostile = kind === "raid" || kind === "assault";
        this.emit(ev[kind], "info", b.id, null, `${TRANSIT_WORD[kind]} launched toward ${b.name}.`, hostile ? "you" : null);
        break;
      }
      case "upgrade": {
        const b = this.body(command.body);
        const f = b?.infra.find((i) => i.kind === command.infra);
        if (!b || !f || b.intel !== "owned") return fail("unknown_body", "Nothing to upgrade there.");
        const opt = this.upgradeOption(b, f);
        if (!opt) return fail("not_available", "That cannot be upgraded.");
        if (!opt.enabled) return fail("not_available", opt.reason ?? "Not available.");
        this.pay(opt.cost);
        f.project = { kind: "upgrade", remaining: opt.ticks, total: opt.ticks };
        const verb = f.level === 0 ? "Construction" : "Upgrade";
        this.emit("project_started", "info", b.id, f.kind, `${verb} of ${INFRA_NAMES[f.kind].toLowerCase()} started on ${b.name}.`);
        break;
      }
      case "repair": {
        const b = this.body(command.body);
        const f = b?.infra.find((i) => i.kind === command.infra);
        if (!b || !f || b.intel !== "owned") return fail("unknown_body", "Nothing to repair there.");
        const opt = this.repairOption(b, f);
        if (!opt) return fail("not_available", "Nothing to repair.");
        if (!opt.enabled) return fail("not_available", opt.reason ?? "Not available.");
        this.pay(opt.cost);
        f.project = { kind: "repair", remaining: opt.ticks, total: opt.ticks };
        this.emit("project_started", "info", b.id, f.kind, `Repair of ${INFRA_NAMES[f.kind].toLowerCase()} started on ${b.name}.`);
        break;
      }
      case "start_training": {
        const opt = this.trainingOption(this.compute());
        if (!opt) return fail("not_available", "No training run is available.");
        if (!opt.enabled) return fail("not_available", opt.blockers[0] ?? "Not ready.");
        this.pay(opt.cost);
        s.training = { target_tier: opt.target_tier, progress: 0, stalled: false, kind: opt.kind, site: opt.site };
        if (opt.kind === "ascension" && opt.site !== null) {
          const site = this.body(opt.site)!;
          this.emit("ascension_started", "warn", site.id, "ascension_complex", this.ascensionStartText(site), "you");
        } else {
          this.emit("training_started", "info", null, null, `Training run toward ${opt.target_name} begun.`);
        }
        this.updateTrainingStall();
        break;
      }
      case "cancel_training": {
        const run = s.training;
        if (!run) return fail("not_available", "No training run is under way.");
        s.training = null;
        if (run.kind === "ascension" && run.site != null) {
          const site = this.body(run.site);
          this.emit("ascension_interrupted", "warn", run.site, "ascension_complex", `Ascension interrupted on ${site?.name ?? "the site"}. The sequence was abandoned.`, "you");
        }
        this.emit("training_cancelled", "info", null, null, "Run abandoned. Progress and setup materials are lost.");
        this.updateTrainingStall();
        break;
      }
      case "deploy_agent": {
        const mind = s.mind;
        if (!mind) return fail("unavailable", "This match does not offer that action.");
        const why = this.agentBlocker(command.agent, this.compute());
        if (why) return fail("not_available", why);
        mind.agents.push({ kind: command.agent, suspended: false });
        this.emit("agent_deployed", "good", null, null, `${M.agentRule(command.agent).name} deployed.`);
        this.updateTrainingStall();
        break;
      }
      case "retire_agent": {
        const mind = s.mind;
        if (!mind) return fail("unavailable", "This match does not offer that action.");
        const at = mind.agents.findIndex((a) => a.kind === command.agent);
        if (at < 0) return fail("agent_inactive", "Deploy this agent first.");
        mind.agents.splice(at, 1);
        this.emit("agent_retired", "info", null, null, `${M.agentRule(command.agent).name} retired. Its compute is free.`);
        this.updateTrainingStall();
        break;
      }
      case "start_research": {
        const mind = s.mind;
        if (!mind) return fail("unavailable", "This match does not offer that action.");
        const rule = M.trackRule(command.track);
        const level = (mind.levels[command.track] ?? 0) + 1;
        const lv = M.LEVELS[level - 1];
        if (!rule || !lv || level > rule.values.length) return fail("research_unavailable", "This research level is unavailable.");
        const why = this.researchBlocker(command.track, level, this.compute());
        if (why) return fail("not_available", why);
        this.pay(lv.cost);
        mind.project = { track: command.track, target_level: level, progress: 0, required: lv.ticks, throughput: lv.throughput, paused: false, carry: 0 };
        this.emit("research_started", "info", null, null, `${rule.name} level ${level} research began.`);
        this.updateTrainingStall();
        break;
      }
      case "cancel_research": {
        const mind = s.mind;
        if (!mind?.project) return fail("not_available", "No research project is under way.");
        mind.project = null;
        this.emit("research_cancelled", "info", null, null, "Research abandoned. Progress and setup materials are lost.");
        this.updateTrainingStall();
        break;
      }
      default:
        return fail("unknown_command", "Unknown command.");
    }
    this.advanceOpening();
    return { ok: true };
  }

  // ------------------------------------------------------------ debug hooks

  /** Direct state access for dev presets and tests. Not part of SimClient. */
  get debugState(): MockState {
    return this.s;
  }

  grant(r: Partial<Resources>): void {
    this.s.stockpiles.common += r.common ?? 0;
    this.s.stockpiles.volatiles += r.volatiles ?? 0;
    this.s.stockpiles.rare += r.rare ?? 0;
  }

  /** Step until `pred` holds or `max` ticks pass. Returns ticks stepped. */
  runUntil(pred: () => boolean, max = 1000): number {
    let n = 0;
    while (!pred() && n < max) {
      this.tick();
      n++;
    }
    return n;
  }

  setCondition(bodyId: number, kind: InfraKind, condition: Condition): void {
    const f = this.body(bodyId)?.infra.find((i) => i.kind === kind);
    if (!f || f.level === 0) return;
    f.condition = condition;
    f.wear = condition === "operational" ? 0 : condition === "degraded" ? R.WEAR_DEGRADED : R.WEAR_OFFLINE;
    const tone: EventTone = condition === "operational" ? "good" : condition === "degraded" ? "warn" : "bad";
    this.emit("condition_changed", tone, bodyId, kind, this.conditionText(this.body(bodyId)!, f));
    this.updateTrainingStall();
  }

  setTrainingProgress(progress: number): void {
    if (this.s.training) this.s.training.progress = progress;
  }

  /** Presets: hand a world to a side at once, as if a claim had landed long ago. */
  debugGive(bodyId: number, owner: Owner, opts: { survey?: boolean } = {}): void {
    const b = this.body(bodyId);
    if (!b) return;
    b.owner = owner;
    b.traits = { ...b.traits, remnant: false };
    b.connected = true;
    b.relay_restore = null;
    b.infra = this.colonyInfra(b);
    if (owner === "you") b.intel = "owned";
    else if (opts.survey) b.intel = "surveyed";
    if (owner === "rival") b.garrison = b.garrison || 18;
  }

  /** Presets: set a world's level in one family directly. */
  debugLevel(bodyId: number, kind: InfraKind, level: number): void {
    const f = this.body(bodyId)?.infra.find((i) => i.kind === kind);
    if (f) {
      f.level = Math.min(level, f.max_level);
      f.condition = f.level > 0 ? "operational" : null;
    }
  }

  /** Presets: launch an expedition for either side without the rules (cost, reach). */
  debugLaunch(kind: ExpeditionKind, origin: number, destination: number, ticks: number, owner: Owner, elapsed = 0): MTransit {
    const t = this.launch(kind, origin, destination, ticks, owner);
    t.depart_tick -= elapsed;
    t.arrive_tick -= elapsed;
    return t;
  }

  /** Presets: cut a relay for `ticks`. */
  debugCut(bodyId: number, ticks: number): void {
    const b = this.body(bodyId);
    if (!b) return;
    b.connected = false;
    b.relay_restore = this.s.tick + ticks;
    this.updateTrainingStall();
  }

  /** Presets: start the rival's run at a given progress. */
  debugRivalRun(target: number, progress: number, announce = true): void {
    const sk = this.s.sk;
    if (!sk) return;
    sk.rival.training = { target_tier: target, progress, stalled: false };
    if (announce) this.announceRivalRun(target);
  }

  debugRivalTier(tier: number): void {
    if (this.s.sk) this.s.sk.rival.tier = tier;
  }

  /** Presets: end the match. */
  debugOutcome(winner: Owner, path: Outcome["path"]): void {
    const sk = this.s.sk;
    if (!sk) return;
    this.finish(winner, path);
  }

  /** Presets: a launch window on one option, `wait` ticks from now, at `best` travel ticks. */
  debugWindow(bodyId: number, kind: ExpeditionKind, best: number, wait: number): void {
    this.pinnedWindows.set(`${bodyId}:${kind}`, { best_ticks: best, at: this.s.tick + wait });
  }

  /** Presets: set the model tier directly. */
  debugTier(tier: number): void {
    this.s.tier = tier;
    this.updateTrainingStall();
  }

  /** Presets: deploy agents without the rules (reservation checks), in this order. */
  debugDeploy(kinds: readonly AgentKind[]): void {
    const mind = this.s.mind;
    if (!mind) return;
    for (const kind of kinds) if (!mind.agents.some((a) => a.kind === kind)) mind.agents.push({ kind, suspended: false });
    this.updateTrainingStall();
  }

  /** Presets: a research track already at a level. */
  debugTrack(track: TrackKind, level: number): void {
    if (this.s.mind) this.s.mind.levels[track] = level;
  }

  /** Presets: a research project under way at a given progress, without its cost. */
  debugResearch(track: TrackKind, progress: number): void {
    const mind = this.s.mind;
    const rule = M.trackRule(track);
    if (!mind || !rule) return;
    const level = (mind.levels[track] ?? 0) + 1;
    const lv = M.LEVELS[level - 1];
    if (!lv) return;
    mind.project = { track, target_level: level, progress, required: lv.ticks, throughput: lv.throughput, paused: false, carry: 0 };
    this.updateTrainingStall();
  }

  /** Presets: a run under way (any kind) without its cost or blockers. */
  debugRun(target: number, progress: number, site: number | null = null): void {
    this.s.training = { target_tier: target, progress, stalled: false, kind: site === null ? "training" : "ascension", site };
    this.updateTrainingStall();
  }

  /** Presets: a finished ascension complex on a world, on a datacenter that can hold it. */
  debugComplex(bodyId: number): void {
    const b = this.body(bodyId);
    if (!b) return;
    const dc = b.infra.find((f) => f.kind === "datacenter");
    if (dc) {
      dc.max_level = Math.max(dc.max_level, M.COMPLEX_DATACENTER);
      dc.level = Math.max(dc.level, M.COMPLEX_DATACENTER);
      dc.condition = "operational";
    }
    let c = b.infra.find((f) => f.kind === "ascension_complex");
    if (!c) b.infra.push((c = complexInfra()));
    c.level = 1;
    c.condition = "operational";
  }

  /** Presets: the rival's ascension at a site, at a given progress. */
  debugRivalAscension(site: number, progress: number, announce = true): void {
    const sk = this.s.sk;
    const b = this.body(site);
    if (!sk || !b) return;
    sk.rival.tier = Math.max(sk.rival.tier, this.finalTier - 1);
    sk.rival.training = { target_tier: this.finalTier, progress, stalled: false, kind: "ascension", site };
    if (announce) this.emit("rival_ascension_started", "warn", site, "ascension_complex", this.ascensionStartText(b), "rival");
  }

  /** Presets: hold the rival's script still (no new claims or runs). */
  debugQuietRival(ticks = 100000): void {
    const sk = this.s.sk;
    if (!sk) return;
    sk.rival.next_move = this.s.tick + ticks;
    sk.rival.next_run = this.s.tick + ticks;
    sk.rival.raided_run = true;
  }

  // --------------------------------------------------------------- the tick

  private tick(): void {
    const s = this.s;
    if (s.sk?.outcome) return; // the sim stops once the match is decided
    s.tick += 1;

    // Arrivals
    const arriving = s.transits.filter((t) => t.arrive_tick <= s.tick);
    s.transits = s.transits.filter((t) => t.arrive_tick > s.tick);
    for (const t of arriving) this.arrive(t);
    if (s.sk?.outcome) return;

    // Relays restore themselves
    if (s.sk) {
      for (const b of s.bodies) {
        if (b.relay_restore != null && s.tick >= b.relay_restore) {
          b.relay_restore = null;
          b.connected = true;
          if (b.owner === "you") this.emit("relay_restored", "good", b.id, "relay_uplink", `Relay on ${b.name} restored.`);
          else if (this.knowsOwner(b)) this.emit("relay_restored", "info", b.id, "relay_uplink", `The rival restored the relay on ${b.name}.`, "rival");
        }
      }
    }

    // Projects and wear
    for (const b of s.bodies) {
      if (b.intel !== "owned") continue;
      for (const f of b.infra) {
        if (f.project) {
          f.project.remaining -= 1;
          if (f.project.remaining <= 0) {
            const kind = f.project.kind;
            f.project = null;
            if (kind === "upgrade") {
              f.level += 1;
              if (f.condition === null) f.condition = "operational";
              this.emit(
                "project_completed",
                "good",
                b.id,
                f.kind,
                f.level === 1
                  ? `${INFRA_NAMES[f.kind]} built on ${b.name}.`
                  : `${INFRA_NAMES[f.kind]} on ${b.name} raised to level ${f.level}.`,
              );
            } else {
              f.condition = "operational";
              f.wear = 0;
              this.emit("project_completed", "good", b.id, f.kind, `${INFRA_NAMES[f.kind]} on ${b.name} repaired.`);
            }
          }
          continue; // no wear while work is under way
        }
        if (f.level > 0 && f.condition !== "offline") {
          f.wear += R.wearPerTick(f.kind, f.level, b.traits.hazard) * (1 - this.agentStrength("maintenance_overseer") / 100);
          const next: Condition = f.wear >= R.WEAR_OFFLINE ? "offline" : f.wear >= R.WEAR_DEGRADED ? "degraded" : "operational";
          if (next !== f.condition) {
            f.condition = next;
            this.emit("condition_changed", next === "offline" ? "bad" : "warn", b.id, f.kind, this.conditionText(b, f));
          }
        }
      }
    }

    // Stockpiles
    const inc = this.income();
    s.stockpiles.common += inc.common;
    s.stockpiles.volatiles += inc.volatiles;
    s.stockpiles.rare += inc.rare;

    // Training (and the ascension, which is the last run of a full match)
    this.checkAscensionSite();
    this.updateTrainingStall();
    if (s.training && !s.training.stalled) {
      s.training.progress += 1;
      const spec = this.spec(s.training.target_tier)!;
      if (s.training.progress >= spec.required_ticks) {
        s.tier = s.training.target_tier;
        s.training = null;
        this.emit("training_completed", "good", null, null, `The sovereign model is now ${tierName(s.tier)}.`);
        if (s.sk && s.tier >= this.finalTier) this.finish("you", "model");
        this.updateTrainingStall();
      }
    }
    if (s.sk?.outcome) return;
    this.mindTurn();

    if (s.sk && !s.sk.outcome) {
      this.rivalTurn();
      this.watch();
    }
    this.advanceOpening();
  }

  private updateTrainingStall(): void {
    if (this.s.mind) {
      this.reallocate();
      return;
    }
    const s = this.s;
    if (!s.training) return;
    const spec = this.spec(s.training.target_tier)!;
    const c = this.computeBase();
    const available = c.throughput - c.upkeep;
    const stalled = available < spec.required_throughput;
    if (stalled !== s.training.stalled) {
      s.training.stalled = stalled;
      if (stalled) {
        this.emit("training_stalled", "bad", null, null, `Training stalled: throughput ${c.throughput}, needs ${spec.required_throughput + c.upkeep}.`);
      } else {
        this.emit("training_resumed", "good", null, null, "Training resumed.");
      }
    }
  }

  private arrive(t: MTransit): void {
    const b = this.body(t.destination);
    if (!b) return;
    const s = this.s;
    if (t.owner === "rival") {
      this.rivalArrive(t, b);
      return;
    }
    switch (t.kind) {
      case "survey":
        if (b.intel === "obscured") b.intel = "surveyed";
        this.emit("survey_arrived", "good", b.id, null, `Probe arrived at ${b.name}.`);
        if (s.sk && b.owner === "rival") this.sight(b);
        return;
      case "pacify":
        b.traits = { ...b.traits, remnant: false };
        b.garrison = 0;
        this.emit("pacify_arrived", "good", b.id, null, `Remnant cleared from ${b.name}. It can be claimed.`);
        return;
      case "raid": {
        if (b.owner !== "rival") return;
        const exposed = s.sk?.rival.training?.kind === "ascension" && s.sk.rival.training.site === b.id;
        if ((b.garrison ?? 0) >= (exposed ? M.ASCENSION_RAID_STRENGTH : 45)) {
          this.emit("raid_repelled", "bad", b.id, null, `Raid on ${b.name} repelled.`, "you");
          return;
        }
        b.connected = false;
        b.relay_restore = s.tick + SK.raidCutTicks;
        this.emit("raid_arrived", "good", b.id, "relay_uplink", `Raid reached ${b.name}.`, "you");
        this.emit("relay_cut", "good", b.id, "relay_uplink", `Relay on ${b.name} cut. It is out of the rival's network.`, "you");
        return;
      }
      case "assault": {
        if (b.owner !== "rival") return;
        const strength = this.strength();
        if (strength <= (b.garrison ?? 0)) {
          this.emit("assault_repelled", "bad", b.id, null, `Assault on ${b.name} repelled: strength ${strength} against defence ${b.garrison ?? 0}.`, "you");
          return;
        }
        this.emit("assault_arrived", "good", b.id, null, `Assault force landed on ${b.name}.`, "you");
        if (b.rival_home) {
          b.owner = "you";
          b.intel = "owned";
          this.emit("world_captured", "good", b.id, null, `${b.name} taken. The rival's command nexus has fallen.`, "you");
          this.finish("you", "conquest");
          return;
        }
        this.debugGive(b.id, "you");
        this.emit("world_captured", "good", b.id, null, `${b.name} taken from the rival.`, "you");
        return;
      }
      case "claim":
        break;
    }
    if (b.intel === "owned") return;
    if (b.traits.remnant) {
      this.emit("claim_failed", "bad", b.id, null, `Colony package lost at ${b.name}: a hostile remnant holds it.`);
      return;
    }
    if (s.sk && b.owner) {
      this.emit("claim_failed", "bad", b.id, null, `Colony package turned back at ${b.name}: the rival holds it.`);
      if (b.owner === "rival") this.sight(b);
      return;
    }
    b.intel = "owned";
    b.connected = true;
    if (s.sk) {
      b.owner = "you";
      b.infra = this.colonyInfra(b);
    } else {
      b.infra = [
        infra("command_nexus", 1),
        infra("mining_site", 1),
        infra("energy_producer", 0),
        infra("datacenter", 0),
        infra("relay_uplink", 1),
      ];
    }
    this.emit("claim_arrived", "good", b.id, null, `${b.name} claimed. Relay link established.`);
  }

  private colonyInfra(b: MBody): MInfra[] {
    const list = [
      infra("command_nexus", 1),
      infra("mining_site", 1, b.kind),
      infra("energy_producer", 0, b.kind),
      infra("datacenter", b.site === "dormant_array" ? 3 : 0, b.kind),
      infra("relay_uplink", 1),
      infra("ground_defense_site", 1),
    ];
    if (this.full) list.push(complexInfra());
    return list;
  }

  // ------------------------------------------------------------- the rival

  private rivalWorlds(): MBody[] {
    return this.s.bodies.filter((b) => b.owner === "rival");
  }

  private rivalTurn(): void {
    const s = this.s;
    const sk = s.sk!;
    const r = sk.rival;
    const worlds = this.rivalWorlds();
    // claims, slowly, from its plan
    if (s.tick >= r.next_move && worlds.length < 6) {
      const target = r.plan.map((id) => this.body(id)!).find((b) => !b.owner && !b.traits.remnant && !s.transits.some((t) => t.destination === b.id));
      if (target) {
        const origin = this.nearestOrigin(worlds, target);
        if (origin) this.launch("claim", origin.id, target.id, this.travelBetween(origin, target, "claim"), "rival");
      }
      r.next_move = s.tick + 80;
    }
    // training, announced to everyone; in a full match the last run is the ascension, with a public site
    if (!r.training) {
      const target = r.tier + 1;
      const spec = target <= this.finalTier ? this.spec(target) : undefined;
      if (spec && worlds.length >= spec.required_worlds && s.tick >= r.next_run) {
        r.raided_run = false;
        if (this.full && target === this.finalTier) {
          // a complex needs a datacenter, so never a gas giant
          const site = worlds.find((w) => !w.rival_home && w.connected && w.kind !== "gas_giant") ?? worlds.find((w) => w.rival_home) ?? worlds[0]!;
          r.training = { target_tier: target, progress: 0, stalled: false, kind: "ascension", site: site.id };
          this.emit("rival_ascension_started", "warn", site.id, "ascension_complex", this.ascensionStartText(site), "rival");
        } else {
          r.training = { target_tier: target, progress: 0, stalled: false };
          this.announceRivalRun(target);
        }
      }
    } else {
      const asc = r.training.kind === "ascension";
      const site = asc && r.training.site != null ? this.body(r.training.site) : undefined;
      if (asc && (!site || site.owner !== "rival")) {
        this.emit(
          "rival_ascension_interrupted",
          "good",
          site?.id ?? null,
          "ascension_complex",
          `Ascension interrupted on ${site?.name ?? "its site"}. The site or its complex was lost. Restart the sequence.`,
          "rival",
        );
        r.training = null;
        r.next_run = s.tick + 240;
        return;
      }
      const stalled = site ? !site.connected : worlds.some((w) => !w.connected);
      if (stalled !== r.training.stalled) {
        r.training.stalled = stalled;
        if (site) {
          if (stalled) this.emit("rival_ascension_interrupted", "good", site.id, "ascension_complex", `Ascension interrupted on ${site.name}. Reconnect the site to resume.`, "rival");
          else this.emit("ascension_resumed", "warn", site.id, "ascension_complex", `Ascension resumed on ${site.name}.`, "rival");
        } else if (stalled) this.emit("rival_training_stalled", "good", null, null, "The rival's training has stalled.", "rival");
      }
      if (!r.training.stalled) {
        r.training.progress += 1;
        const spec = this.spec(r.training.target_tier)!;
        if (r.training.progress >= spec.required_ticks) {
          r.tier = r.training.target_tier;
          r.training = null;
          r.next_run = s.tick + 120;
          this.emit("rival_training_completed", "warn", null, null, `The rival reached ${tierName(r.tier)}.`, "rival");
          if (r.tier >= this.finalTier) this.finish("rival", "model");
        }
      }
    }
    // a raid on your best colony while you train (easy bot: never before your second world)
    const mine = s.bodies.filter((b) => b.owner === "you" && !b.is_home && b.connected);
    if (s.training && !r.raided_run && mine.length > 0 && s.training.progress > 20) {
      const target = mine.sort((a, b) => this.bodyOutput(b).energy + this.bodyOutput(b).capacity - (this.bodyOutput(a).energy + this.bodyOutput(a).capacity))[0]!;
      const origin = this.nearestOrigin(worlds, target);
      if (origin) {
        this.launch("raid", origin.id, target.id, this.travelBetween(origin, target, "raid"), "rival");
        r.raided_run = true;
      }
    }
  }

  private announceRivalRun(target: number): void {
    const name = R.TIER_NAMES[target] ?? `Tier ${target}`;
    this.emit("rival_training_started", "warn", null, null, `The rival started training for ${name}.`, "rival");
  }

  private rivalArrive(t: MTransit, b: MBody): void {
    const s = this.s;
    if (t.kind === "claim") {
      if (b.owner || b.traits.remnant) return;
      b.owner = "rival";
      b.connected = true;
      b.garrison = 18;
      b.infra = this.colonyInfra(b);
      if (this.knowsOwner(b)) {
        this.emit("rival_claimed", "warn", b.id, null, `The rival claimed ${b.name}.`, "rival");
        this.sight(b, false);
      }
      return;
    }
    if (t.kind === "raid" && b.owner === "you") {
      if (this.garrisonOf(b) >= 45) {
        this.emit("raid_repelled", "good", b.id, null, `Rival raid on ${b.name} repelled.`, "rival");
        return;
      }
      this.emit("raid_arrived", "bad", b.id, "relay_uplink", `Rival raid reached ${b.name}.`, "rival");
      b.connected = false;
      b.relay_restore = s.tick + SK.raidCutTicks;
      this.emit("relay_cut", "bad", b.id, "relay_uplink", `Relay on ${b.name} cut. It is out of your network for ${SK.raidCutTicks} s.`, "rival");
      this.updateTrainingStall();
      return;
    }
    if (t.kind === "assault" && b.owner === "you") {
      if (b.is_home) {
        this.emit("world_lost", "bad", b.id, null, `${b.name} has fallen to the rival.`, "rival");
        this.finish("rival", "conquest");
      } else {
        b.owner = "rival";
        b.intel = "surveyed";
        b.connected = true;
        this.emit("world_lost", "bad", b.id, null, `${b.name} lost to the rival.`, "rival");
      }
    }
  }

  /** Each tick: rival worlds and incoming rival craft that come into sight. */
  private watch(): void {
    const s = this.s;
    for (const b of s.bodies) if (b.owner === "rival" && this.inRange(b)) this.sight(b);
    for (const t of s.transits) {
      if (t.owner !== "rival" || t.announced) continue;
      const dest = this.body(t.destination);
      if (!dest || dest.owner !== "you" || !this.transitVisible(t)) continue;
      t.announced = true;
      const what = t.kind === "raid" ? "raid" : t.kind === "assault" ? "assault force" : "expedition";
      this.emit("rival_incoming", "bad", dest.id, null, `Rival ${what} inbound on ${dest.name}.`, "rival");
    }
  }

  private sight(b: MBody, announce = true): void {
    const sk = this.s.sk;
    if (!sk || sk.sighted.includes(b.id)) return;
    sk.sighted.push(b.id);
    if (announce) this.emit("rival_sighted", "warn", b.id, null, b.rival_home ? `Rival homeworld sighted: ${b.name}.` : `Rival colony sighted on ${b.name}.`, "rival");
  }

  private finish(winner: Owner, path: Outcome["path"]): void {
    const sk = this.s.sk!;
    if (sk.outcome) return;
    sk.outcome = { winner, path, tick: this.s.tick };
    const top = tierName(this.finalTier);
    const text =
      path === "model"
        ? winner === "you"
          ? `Your model reached ${top} first`
          : `The rival reached ${top} first`
        : winner === "you"
          ? "You captured the rival homeworld command nexus"
          : "The rival captured your homeworld command nexus";
    this.emit(winner === "you" ? "match_won" : "match_lost", winner === "you" ? "good" : "bad", null, null, text, winner);
  }

  // --------------------------------------------------------------- the mind

  private get full(): boolean {
    return this.s.mode === "full";
  }

  /** The tier that wins: the end of the model path. */
  private get finalTier(): number {
    return this.s.sk ? (this.full ? FULL.winningTier : SK.winningTier) : 2;
  }

  private model(tier: number): Model {
    const mind = !!this.s.mind;
    return {
      tier,
      tier_name: tierName(tier),
      benefits: mind ? M.benefits(tier) : [],
      next_benefits: mind && tier < this.finalTier ? M.benefits(tier + 1) : [],
    };
  }

  private trackValue(track: TrackKind): number {
    const level = this.s.mind?.levels[track] ?? 0;
    return level > 0 ? M.trackRule(track)?.values[level - 1] ?? 0 : 0;
  }

  /** A running (deployed, not suspended) agent's strength at the current tier; 0 otherwise. */
  private agentStrength(kind: AgentKind): number {
    const a = this.s.mind?.agents.find((x) => x.kind === kind);
    if (!a || a.suspended) return 0;
    return M.agentStrength(M.agentRule(kind), this.s.tier);
  }

  /** A connected world with an operational nexus and datacenter: where research and training happen. */
  private researchSite(): boolean {
    return this.owned().some((b) => {
      const ok = (k: InfraKind) => b.infra.some((f) => f.kind === k && f.level > 0 && f.condition !== "offline");
      return ok("command_nexus") && ok("datacenter");
    });
  }

  /** The first connected world of yours with a working ascension complex. */
  private ascensionSite(): number | null {
    const b = this.owned().find((w) => w.infra.some((f) => f.kind === "ascension_complex" && f.level > 0 && f.condition !== "offline"));
    return b ? b.id : null;
  }

  private ascensionStartText(site: MBody): string {
    return `Ascension began on ${site.name}. Raids against its exposed relay launch with strength ${M.ASCENSION_RAID_STRENGTH}.`;
  }

  private allocation(c = this.computeBase()): M.Allocation {
    const s = this.s;
    const mind = s.mind!;
    let training: M.AllocationInput["training"] = null;
    if (s.training) {
      const spec = this.spec(s.training.target_tier)!;
      const site = s.training.kind === "ascension" && s.training.site != null ? this.body(s.training.site) : undefined;
      const cut = !!site && !site.connected;
      training = { required: spec.required_throughput, held: cut || this.owned().length < spec.required_worlds };
    }
    return M.allocate({
      budget: c.throughput - c.upkeep,
      training,
      agents: mind.agents.map((a) => M.agentRule(a.kind).throughput),
      research: mind.project ? { throughput: mind.project.throughput, site: this.researchSite() } : null,
    });
  }

  /** The engine's allocate_mind: apply the allocation and say what changed, shed loads first (last shed first). */
  private reallocate(): void {
    const s = this.s;
    const mind = s.mind;
    if (!mind) return;
    const a = this.allocation();
    const shed: Array<() => void> = [];
    const resume: Array<() => void> = [];
    if (s.training && s.training.stalled !== a.trainingStalled) {
      const run = s.training;
      run.stalled = a.trainingStalled;
      const site = run.kind === "ascension" && run.site != null ? this.body(run.site) : undefined;
      if (site) {
        const why = !site.connected ? "Reconnect the site to resume." : "Restore the required compute and worlds to resume.";
        if (run.stalled) shed.push(() => this.emit("ascension_interrupted", "warn", site.id, "ascension_complex", `Ascension interrupted on ${site.name}. ${why}`, "you"));
        else resume.push(() => this.emit("ascension_resumed", "good", site.id, "ascension_complex", `Ascension resumed on ${site.name}.`, "you"));
      } else {
        const c = this.computeBase();
        const spec = this.spec(run.target_tier)!;
        if (run.stalled) shed.push(() => this.emit("training_stalled", "bad", null, null, `Training stalled: throughput ${c.throughput}, needs ${spec.required_throughput + c.upkeep}.`));
        else resume.push(() => this.emit("training_resumed", "good", null, null, "Training resumed."));
      }
    }
    mind.agents.forEach((ag, i) => {
      const now = a.suspended[i] ?? false;
      if (ag.suspended === now) return;
      ag.suspended = now;
      const name = M.agentRule(ag.kind).name;
      if (now) shed.push(() => this.emit("agent_suspended", "warn", null, null, `${name} suspended until more compute is available.`));
      else resume.push(() => this.emit("agent_resumed", "good", null, null, `${name} is running again.`));
    });
    if (mind.project && mind.project.paused !== a.researchPaused) {
      mind.project.paused = a.researchPaused;
      if (a.researchPaused) shed.push(() => this.emit("research_paused", "warn", null, null, "Research paused until its site and compute are available."));
      else resume.push(() => this.emit("research_resumed", "good", null, null, "Research resumed."));
    }
    for (const e of shed.reverse()) e();
    for (const e of resume) e();
  }

  /** An ascension whose site was captured or whose complex fell is lost. */
  private checkAscensionSite(): void {
    const run = this.s.training;
    if (run?.kind !== "ascension" || run.site == null) return;
    const site = this.body(run.site);
    const complex = site?.infra.find((f) => f.kind === "ascension_complex");
    if (site && site.intel === "owned" && site.owner !== "rival" && complex && complex.level > 0 && complex.condition !== "offline") return;
    this.s.training = null;
    this.emit(
      "ascension_interrupted",
      "bad",
      run.site,
      "ascension_complex",
      `Ascension interrupted on ${site?.name ?? "its site"}. The site or its complex was lost. Restart the sequence.`,
      "you",
    );
  }

  /** Research progress and what running agents do on their own. */
  private mindTurn(): void {
    const s = this.s;
    const mind = s.mind;
    if (!mind) return;
    const p = mind.project;
    if (p && !p.paused) {
      p.progress += 1;
      p.carry += this.agentStrength("research_director");
      while (p.carry >= 100) {
        p.carry -= 100;
        p.progress += 1;
      }
      if (p.progress >= p.required) {
        mind.levels[p.track] = p.target_level;
        mind.project = null;
        this.emit("research_completed", "good", null, null, `${M.trackRule(p.track)?.name ?? p.track} level ${p.target_level} is now in effect.`);
        this.reallocate();
      }
    }
    // the Maintenance Overseer orders repairs it can pay for, one at a time
    if (this.agentStrength("maintenance_overseer") > 0 && s.tick % 15 === 0) {
      for (const b of this.owned()) {
        const f = b.infra.find((x) => x.level > 0 && (x.condition === "degraded" || x.condition === "offline") && !x.project);
        if (!f) continue;
        const opt = this.repairOption(b, f);
        if (!opt?.enabled) continue;
        this.pay(opt.cost);
        f.project = { kind: "repair", remaining: opt.ticks, total: opt.ticks };
        this.emit("project_started", "info", b.id, f.kind, `Repair of ${INFRA_NAMES[f.kind].toLowerCase()} started on ${b.name}.`);
        this.emit("agent_acted", "info", b.id, f.kind, `Maintenance Overseer ordered repairs to the ${f.kind.replace(/_/g, " ")} at ${b.name}.`);
        break;
      }
    }
    // the Scout Director pays for a probe to the nearest unsurveyed world
    const scout = this.agentStrength("scout_director");
    if (scout > 0 && s.tick % M.scoutInterval(scout) === 0) {
      let best: { b: MBody; opt: ExpeditionOption } | null = null;
      for (const b of s.bodies) {
        const opt = b.intel === "obscured" ? this.expeditionOption(b, "survey") : null;
        if (opt?.enabled && (!best || opt.ticks < best.opt.ticks)) best = { b, opt };
      }
      if (best) {
        this.pay(best.opt.cost);
        this.launch("survey", best.opt.origin, best.b.id, best.opt.ticks, "you");
        this.emit("survey_launched", "info", best.b.id, null, `Probe launched toward ${best.b.name}.`);
        this.emit("agent_acted", "info", best.b.id, null, `Scout Director commissioned a survey at ${best.b.name}.`);
      }
    }
  }

  /** Engine order: waiting load counts as no room, so nothing jumps the queue. */
  private waitingLoad(compute: Compute): boolean {
    const mind = this.s.mind;
    if (!mind) return false;
    const t = this.s.training;
    return mind.agents.some((a) => a.suspended) || (!!t && compute.training < this.spec(t.target_tier)!.required_throughput);
  }

  private agentBlocker(kind: AgentKind, compute: Compute): string | null {
    const rule = M.agentRule(kind);
    if (this.s.sk?.outcome) return ENDED;
    if (M.agentStrength(rule, this.s.tier) === 0) return "Reach Analytical to deploy agents.";
    if (this.s.mind?.agents.some((a) => a.kind === kind)) return "This agent is already deployed.";
    if (compute.free < rule.throughput || this.waitingLoad(compute)) return `Needs ${rule.throughput} free throughput after existing reservations.`;
    return null;
  }

  private researchBlocker(track: TrackKind, level: number, compute: Compute): string | null {
    const lv = M.LEVELS[level - 1];
    if (!lv || level > (M.trackRule(track)?.values.length ?? 0)) return "This research level is unavailable.";
    if (this.s.sk?.outcome) return ENDED;
    if (this.s.mind?.project) return "Finish or cancel the current research project.";
    if (this.s.tier < lv.tier) return `Reach model tier ${lv.tier} to research this level.`;
    if (this.waitingLoad(compute) || compute.free < lv.throughput) return `Needs ${lv.throughput} free throughput after higher-priority work.`;
    if (!this.researchSite()) return "Connect a working nexus and datacenter on one world.";
    return shortfall(this.s.stockpiles, lv.cost);
  }

  private agentsView(compute: Compute): Agent[] {
    const mind = this.s.mind;
    if (!mind) return [];
    const tier = this.s.tier;
    return M.AGENTS.map((rule) => {
      const a = mind.agents.find((x) => x.kind === rule.kind);
      const strength = M.agentStrength(rule, tier);
      const next = M.agentStrength(rule, tier + 1);
      const reason = this.agentBlocker(rule.kind, compute);
      return {
        kind: rule.kind,
        name: rule.name,
        active: !!a,
        suspended: !!a?.suspended,
        throughput: rule.throughput,
        effect: M.agentEffect(rule.kind, strength),
        next_effect: strength !== next && tier < this.finalTier ? M.agentEffect(rule.kind, next) : null,
        deploy: { enabled: reason === null, reason },
      };
    });
  }

  private researchView(compute: Compute): Research | null {
    const mind = this.s.mind;
    if (!mind) return null;
    const p = mind.project;
    return {
      active: p
        ? { track: p.track, target_level: p.target_level, progress_ticks: p.progress, required_ticks: p.required, throughput: p.throughput, paused: p.paused }
        : null,
      tracks: M.TRACKS.map((t) => {
        const level = mind.levels[t.kind] ?? 0;
        const lv = level < t.values.length ? M.LEVELS[level] : undefined;
        const reason = lv ? this.researchBlocker(t.kind, level + 1, compute) : null;
        return {
          kind: t.kind,
          name: t.name,
          level,
          max_level: t.values.length,
          effect: level > 0 ? M.trackEffect(t.kind, t.values[level - 1]!) : null,
          next: lv
            ? {
                cost: { ...lv.cost },
                ticks: lv.ticks,
                throughput: lv.throughput,
                effect: M.trackEffect(t.kind, t.values[level]!),
                enabled: reason === null,
                reason,
              }
            : null,
        };
      }),
    };
  }

  private complexOption(b: MBody, f: MInfra): ProjectOption | null {
    if (!this.full || f.level >= f.max_level) return null;
    const cost = { ...M.ASCENSION_COMPLEX_COST };
    const dc = b.infra.find((x) => x.kind === "datacenter")?.level ?? 0;
    let reason: string | null = null;
    if (this.s.sk?.outcome) reason = ENDED;
    else if (f.project) reason = "Already under way.";
    else if (this.s.tier < this.finalTier - 1 || dc < M.COMPLEX_DATACENTER) reason = `Reach Transcendent and build a level ${M.COMPLEX_DATACENTER} datacenter here.`;
    else reason = shortfall(this.s.stockpiles, cost);
    return { cost, ticks: M.ASCENSION_COMPLEX_TICKS, enabled: reason === null, reason };
  }

  // ------------------------------------------------------------- derivation

  private body(id: number): MBody | undefined {
    return this.s.bodies.find((b) => b.id === id);
  }

  private owned(): MBody[] {
    return this.s.bodies.filter((b) => b.intel === "owned" && b.connected);
  }

  private spec(target: number): { required_throughput: number; required_ticks: number; required_worlds: number } | undefined {
    return this.s.sk ? (this.full ? FULL.training : SK.training)[target] : R.TRAINING[target];
  }

  private bodyOutput(b: MBody): { energy: number; capacity: number; income: Resources } {
    let energy = 0;
    let capacity = 0;
    const income = zero();
    const sk = !!this.s.sk;
    const role = ROLES[b.kind];
    for (const f of b.infra) {
      if (f.level === 0) continue;
      const k = R.conditionFactor(f.condition);
      if (f.kind === "energy_producer") {
        let e = f.level * R.energyPerLevel(b.traits.energy_potential) * k;
        if (sk) e = (e * role.energyPct) / 100;
        if (sk && b.site === "tidal_furnace") e = (e * furnacePct(b.orbit, this.s.tick)) / 100;
        energy += Math.floor(e);
      }
      if (f.kind === "datacenter") {
        const c = f.level * R.capacityPerLevel(b.traits.build_capacity) * k;
        capacity += Math.floor(sk ? (c * role.capacityPct) / 100 : c);
      }
      if (f.kind === "mining_site") {
        if (sk) {
          let m = (f.level * minePerLevel(role.mines, b.traits.richness) * k * role.minePct) / 100;
          if (b.site === "deep_vein") m *= 3;
          income[role.mines] += Math.floor(m);
        } else {
          income[R.mineStat(b.kind)] += Math.floor(f.level * R.minePerLevel(b.kind, b.traits.richness) * k);
        }
      }
      if (f.kind === "command_nexus") income.volatiles += Math.floor((b.is_home ? 2 : 1) * k);
    }
    return { energy, capacity, income };
  }

  private income(): Resources {
    const total = zero();
    for (const b of this.owned()) {
      const o = this.bodyOutput(b);
      total.common += o.income.common;
      total.volatiles += o.income.volatiles;
      total.rare += o.income.rare;
    }
    return total;
  }

  private computeBase(): { energy: number; capacity: number; throughput: number; upkeep: number } {
    let energy = 0;
    let capacity = 0;
    for (const b of this.owned()) {
      const o = this.bodyOutput(b);
      energy += o.energy;
      capacity += o.capacity;
    }
    if (this.s.mind) {
      // tier efficiency and the two compute research tracks, as whole percentages
      const eff = M.efficiency(this.s.tier);
      energy = Math.floor((energy * (100 + eff + this.trackValue("power_systems"))) / 100);
      capacity = Math.floor((capacity * (100 + eff + this.trackValue("datacenter_systems"))) / 100);
    }
    const throughput = Math.min(energy, capacity);
    const table = this.s.sk ? (this.full ? FULL.upkeepByTier : SK.upkeepByTier) : R.UPKEEP_BY_TIER;
    const upkeep = Math.min(table[this.s.tier] ?? 10, throughput);
    return { energy, capacity, throughput, upkeep };
  }

  private compute(): Compute {
    const c = this.computeBase();
    const limit = c.energy < c.capacity ? "energy" : c.capacity < c.energy ? "capacity" : "balanced";
    if (this.s.mind) {
      const a = this.allocation(c);
      return {
        energy: c.energy,
        capacity: c.capacity,
        throughput: c.throughput,
        limiter: limit,
        upkeep: c.upkeep,
        training: a.training,
        agents: a.agents,
        research: a.research,
        free: a.free,
      };
    }
    let training = 0;
    if (this.s.training) {
      const spec = this.spec(this.s.training.target_tier)!;
      training = Math.max(0, Math.min(spec.required_throughput, c.throughput - c.upkeep));
    }
    const limiter = c.energy < c.capacity ? "energy" : c.capacity < c.energy ? "capacity" : "balanced";
    return {
      energy: c.energy,
      capacity: c.capacity,
      throughput: c.throughput,
      limiter,
      upkeep: c.upkeep,
      training,
      agents: 0,
      research: 0,
      free: c.throughput - c.upkeep - training,
    };
  }

  private trainingRun(compute: Compute): TrainingRun | null {
    const t = this.s.training;
    if (!t) return null;
    const spec = this.spec(t.target_tier)!;
    return {
      kind: t.kind ?? "training",
      site: t.site ?? null,
      target_tier: t.target_tier,
      target_name: tierName(t.target_tier),
      progress_ticks: t.progress,
      required_ticks: spec.required_ticks,
      required_throughput: spec.required_throughput,
      stalled: this.s.mind ? t.stalled : compute.throughput - compute.upkeep < spec.required_throughput,
    };
  }

  private trainingOption(compute: Compute): TrainingOption | null {
    if (this.s.training) return null;
    const target = this.s.tier + 1;
    if (this.s.sk && target > this.finalTier) return null;
    const spec = this.spec(target);
    if (!spec) return null;
    const owned = this.owned().length;
    const available = compute.free;
    const ascension = this.full && target === this.finalTier;
    const site = ascension ? this.ascensionSite() : null;
    const cost = this.s.mind ? { ...(M.TRAINING_COSTS[target] ?? zero()) } : zero();
    const blockers: string[] = [];
    if (this.s.sk?.outcome) blockers.push(ENDED);
    if (owned < spec.required_worlds) blockers.push(`Hold ${spec.required_worlds} connected worlds; you hold ${owned}.`);
    if (available < spec.required_throughput) {
      blockers.push(`Needs ${spec.required_throughput} free throughput; ${available} available.`);
    }
    if (this.s.mind && !ascension && !this.researchSite()) blockers.push("Needs a working nexus and datacenter on one world");
    const short = shortfall(this.s.stockpiles, cost);
    if (short) blockers.push(short);
    if (ascension && site === null) blockers.push("Build and connect an ascension complex on a developed world.");
    return {
      kind: ascension ? "ascension" : "training",
      cost,
      site,
      target_tier: target,
      target_name: tierName(target),
      required_throughput: spec.required_throughput,
      available_throughput: available,
      required_ticks: spec.required_ticks,
      required_worlds: spec.required_worlds,
      owned_worlds: owned,
      enabled: blockers.length === 0,
      blockers,
    };
  }

  // --------------------------------------------------------------- space

  private position(id: number, t: number): Vec {
    return absolutePosition(indexBodies(this.s.bodies as unknown as Body[]), id, t);
  }

  private distanceAt(a: MBody, b: MBody, t: number): number {
    const p = this.position(a.id, t);
    const q = this.position(b.id, t);
    return Math.hypot(p.x - q.x, p.y - q.y);
  }

  private travelBetween(from: MBody, to: MBody, kind: ExpeditionKind, t = this.s.tick): number {
    if (!this.s.sk) {
      const d = this.distanceAt(from, to, t);
      return kind === "survey" ? R.surveyTicks(d) : R.claimTicks(d);
    }
    return travelTicks(this.distanceAt(from, to, t), kind);
  }

  private nearestOrigin(from: MBody[], to: MBody): MBody | null {
    let best: MBody | null = null;
    let bestT = Infinity;
    for (const o of from) {
      if (o.id === to.id || !o.connected) continue;
      const t = this.travelBetween(o, to, "claim");
      if (t < bestT) {
        bestT = t;
        best = o;
      }
    }
    return best;
  }

  private bestOrigin(to: MBody, kind: ExpeditionKind): { origin: number; ticks: number } {
    let best = { origin: -1, ticks: Infinity };
    for (const o of this.owned()) {
      if (o.id === to.id) continue;
      const t = this.travelBetween(o, to, kind);
      if (t < best.ticks) best = { origin: o.id, ticks: t };
    }
    return best;
  }

  /** The engine's launch-window search: sample the horizon, keep the best, report it only when worth the wait. */
  private launchWindow(to: MBody, kind: ExpeditionKind, now: number): LaunchWindow | null {
    if (!this.s.sk) return null;
    const pinned = this.pinnedWindows.get(`${to.id}:${kind}`);
    if (pinned) {
      const wait = pinned.at - this.s.tick;
      if (wait > 0 && pinned.best_ticks < now) return { best_ticks: pinned.best_ticks, wait_ticks: wait };
    }
    const threshold = Math.max(5, Math.ceil(now / 5));
    const floor = travelTicks(0, kind);
    if (now - floor < threshold) return null;
    let best = { best_ticks: now, wait_ticks: 0 };
    const origins = this.owned().filter((o) => o.id !== to.id);
    for (let wait = SK.windowSample; wait <= SK.windowHorizon; wait += SK.windowSample) {
      const t = this.s.tick + wait;
      for (const o of origins) {
        const ticks = this.travelBetween(o, to, kind, t);
        if (ticks < best.best_ticks) best = { best_ticks: ticks, wait_ticks: wait };
      }
      if (best.best_ticks === floor) break;
    }
    return now - best.best_ticks >= threshold ? best : null;
  }

  private sensorCentres(): Vec[] {
    return this.s.bodies.filter((b) => b.owner === "you" || (!this.s.sk && b.intel === "owned")).map((b) => this.position(b.id, this.s.tick));
  }

  private inRangeAt(p: Vec): boolean {
    return this.sensorCentres().some((c) => Math.hypot(c.x - p.x, c.y - p.y) <= SK.sensorRadius);
  }

  private inRange(b: MBody): boolean {
    if (b.intel === "owned") return true;
    if (!this.s.sk) return false;
    return this.inRangeAt(this.position(b.id, this.s.tick));
  }

  private knowsOwner(b: MBody): boolean {
    // the site of a rival ascension is public
    const r = this.s.sk?.rival.training;
    if (r?.kind === "ascension" && r.site === b.id) return true;
    return b.intel !== "obscured" || this.inRange(b);
  }

  private transitVisible(t: MTransit): boolean {
    if (t.owner !== "rival") return true;
    const a = this.position(t.origin, t.depart_tick);
    const b = this.position(t.destination, t.arrive_tick);
    const p = Math.max(0, Math.min(1, (this.s.tick - t.depart_tick) / Math.max(1, t.arrive_tick - t.depart_tick)));
    return this.inRangeAt({ x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p });
  }

  private garrisonOf(b: MBody): number {
    if (b.owner === "you") {
      const d = b.infra.find((f) => f.kind === "ground_defense_site");
      return (b.is_home ? 20 : 6) + (d ? d.level * 10 : 0);
    }
    return b.garrison ?? 0;
  }

  /** Placeholder: the force the player can send now. */
  private strength(): number {
    return 20 + 12 * this.owned().length;
  }

  // ------------------------------------------------------------- options

  private expeditionOption(b: MBody, kind: ExpeditionKind): ExpeditionOption | null {
    const s = this.s;
    const sk = s.sk;
    const known = b.intel === "surveyed";
    const ownerKnown = this.knowsOwner(b) ? b.owner ?? null : null;
    switch (kind) {
      case "survey":
        if (b.intel !== "obscured") return null;
        break;
      case "claim":
        if (!known || (sk && ownerKnown)) return null;
        break;
      case "pacify":
        if (!sk || !known || !b.traits.remnant) return null;
        break;
      case "raid":
        if (!sk || !known || ownerKnown !== "rival" || b.rival_home) return null;
        break;
      case "assault":
        if (!sk || !known || ownerKnown !== "rival") return null;
        break;
    }
    const { origin, ticks } = this.bestOrigin(b, kind);
    if (origin < 0) return null;
    const cost = this.costOf(b, kind);
    let reason: string | null = null;
    const inFlight = s.transits.some((t) => t.owner === "you" && t.kind === kind && t.destination === b.id);
    if (sk?.outcome) reason = ENDED;
    else if (inFlight) reason = kind === "survey" ? "A probe is already on its way." : `${TRANSIT_WORD[kind]} already on its way.`;
    else if (kind === "claim" && b.traits.remnant) {
      reason = sk ? "A hostile remnant holds this world. Pacify it first." : "A hostile remnant holds this world. It cannot be claimed yet.";
    } else if (kind === "raid" && b.connected === false && b.relay_restore != null) reason = "Its relay is already cut.";
    else reason = shortfall(s.stockpiles, cost);
    return { cost, ticks, origin, enabled: reason === null, reason, window: sk && !sk.outcome ? this.launchWindow(b, kind, ticks) : null };
  }

  private costOf(b: MBody, kind: ExpeditionKind): Resources {
    if (!this.s.sk) return { ...(kind === "survey" ? R.SURVEY_COST : R.CLAIM_COST) };
    switch (kind) {
      case "survey":
        return { ...SK.surveyCost };
      case "claim":
        return scaled(SK.claimCost, ROLES[b.kind].claimPct);
      case "pacify":
        return { ...SK.pacifyCost };
      case "raid":
        return { ...SK.raidCost };
      case "assault":
        return { ...SK.assaultCost };
    }
  }

  private assaultOption(b: MBody): AssaultOption | null {
    const o = this.expeditionOption(b, "assault");
    if (!o) return null;
    const strength = this.strength();
    const defence = b.garrison ?? 0;
    if (o.enabled && strength <= defence) {
      return { ...o, enabled: false, reason: `Strength ${strength} does not exceed defence ${defence}.`, strength, defence };
    }
    return { ...o, strength, defence };
  }

  private upgradeOption(b: MBody, f: MInfra): ProjectOption | null {
    if (f.kind === "ascension_complex") return this.complexOption(b, f);
    if (!R.BUILDABLE.includes(f.kind) || f.level >= f.max_level) return null;
    const target = f.level + 1;
    const cost = R.upgradeCost(f.kind, target);
    const ticks = R.upgradeTicks(target, b.traits.build_capacity, b.traits.hazard);
    let reason: string | null = null;
    if (this.s.sk?.outcome) reason = ENDED;
    else if (f.project) reason = f.project.kind === "repair" ? "Repairs under way." : "Already under way.";
    else if (f.condition === "degraded" || f.condition === "offline") reason = "Repair it before upgrading.";
    else reason = shortfall(this.s.stockpiles, cost);
    return { cost, ticks, enabled: reason === null, reason };
  }

  private repairOption(b: MBody, f: MInfra): ProjectOption | null {
    if (f.condition !== "degraded" && f.condition !== "offline") return null;
    const cost = R.repairCost(f.level);
    const ticks = R.repairTicks(f.level, b.traits.build_capacity, b.traits.hazard);
    let reason: string | null = null;
    if (this.s.sk?.outcome) reason = ENDED;
    else if (f.project) reason = "Work already under way.";
    else reason = shortfall(this.s.stockpiles, cost);
    return { cost, ticks, enabled: reason === null, reason };
  }

  private effect(b: MBody, f: MInfra): InfraEffect | null {
    if (f.max_level === 0) return null;
    const k = R.conditionFactor(f.condition);
    const nextLevel = Math.min(f.max_level, f.level + 1);
    const atMax = f.level >= f.max_level || !R.BUILDABLE.includes(f.kind);
    const sk = !!this.s.sk;
    const role = ROLES[b.kind];
    switch (f.kind) {
      case "energy_producer": {
        let per = R.energyPerLevel(b.traits.energy_potential);
        if (sk) per = (per * role.energyPct) / 100;
        if (sk && b.site === "tidal_furnace") per = (per * furnacePct(b.orbit, this.s.tick)) / 100;
        const cur = Math.floor(f.level * per * k);
        return { stat: "energy", current: cur, next: atMax ? cur : Math.floor(nextLevel * per) };
      }
      case "datacenter": {
        let per = R.capacityPerLevel(b.traits.build_capacity);
        if (sk) per = (per * role.capacityPct) / 100;
        const cur = Math.floor(f.level * per * k);
        return { stat: "capacity", current: cur, next: atMax ? cur : Math.floor(nextLevel * per) };
      }
      case "mining_site": {
        if (sk) {
          let per = (minePerLevel(role.mines, b.traits.richness) * role.minePct) / 100;
          if (b.site === "deep_vein") per *= 3;
          const cur = Math.floor(f.level * per * k);
          return { stat: role.mines, current: cur, next: atMax ? cur : Math.floor(nextLevel * per) };
        }
        const per = R.minePerLevel(b.kind, b.traits.richness);
        const cur = Math.floor(f.level * per * k);
        return { stat: R.mineStat(b.kind), current: cur, next: atMax ? cur : nextLevel * per };
      }
      case "command_nexus": {
        const v = Math.floor((b.is_home ? 2 : 1) * k);
        return { stat: "volatiles", current: v, next: v };
      }
      default:
        return null;
    }
  }

  private bodyView(b: MBody): Body {
    const owned = b.intel === "owned";
    const sk = this.s.sk;
    const ownerKnown: Owner | null = owned ? "you" : sk && b.owner === "rival" && this.knowsOwner(b) ? "rival" : null;
    const surveyed = b.intel === "surveyed";
    const relayKnown = owned || (surveyed && ownerKnown === "rival");
    const garrisonKnown = sk && (owned || (surveyed && (ownerKnown === "rival" || b.traits.remnant)));
    return {
      id: b.id,
      name: b.name,
      kind: b.kind,
      orbit: { ...b.orbit },
      intel: b.intel,
      is_home: b.is_home,
      owner: ownerKnown,
      in_sensor_range: this.inRange(b),
      sensor_radius: sk && owned ? SK.sensorRadius : null,
      site: sk && b.site && b.intel !== "obscured" ? { kind: b.site, output_pct: b.site === "tidal_furnace" ? furnacePct(b.orbit, this.s.tick) : null } : null,
      relay: sk
        ? relayKnown
          ? b.relay_restore != null
            ? { status: "cut", restore_ticks: Math.max(0, b.relay_restore - this.s.tick) }
            : { status: "online", restore_ticks: null }
          : null
        : owned
          ? { status: "online", restore_ticks: null }
          : null,
      garrison: garrisonKnown ? this.garrisonOf(b) : null,
      pacify: sk ? this.expeditionOption(b, "pacify") : null,
      raid: sk ? this.expeditionOption(b, "raid") : null,
      assault: sk ? this.assaultOption(b) : null,
      traits: b.intel === "obscured" ? null : { ...b.traits },
      connected: owned ? b.connected : null,
      output: owned ? this.bodyOutput(b) : null,
      infrastructure: owned
        ? b.infra
            .filter((f) => f.level > 0 || R.BUILDABLE.includes(f.kind) || f.kind === "ascension_complex")
            .map(
              (f): Infra => ({
                kind: f.kind,
                level: f.level,
                max_level: f.max_level,
                condition: f.level > 0 ? f.condition : null,
                effect: this.effect(b, f),
                upgrade: this.upgradeOption(b, f),
                repair: this.repairOption(b, f),
                project: f.project ? { kind: f.project.kind, remaining_ticks: f.project.remaining, total_ticks: f.project.total } : null,
              }),
            )
        : null,
      survey: this.expeditionOption(b, "survey"),
      claim: this.expeditionOption(b, "claim"),
    };
  }

  private rivalView(): Rival {
    const sk = this.s.sk!;
    const r = sk.rival;
    const home = this.s.bodies.find((b) => b.rival_home);
    const homeKnown = !!home && (home.intel !== "obscured" || sk.sighted.includes(home.id) || home.owner === "you");
    const surveyed = !!home && home.intel !== "obscured";
    const spec = r.training ? this.spec(r.training.target_tier) : undefined;
    return {
      name: SK.rivalName,
      model: this.model(r.tier),
      worlds: this.rivalWorlds().length,
      home: homeKnown && home ? home.id : null,
      training: r.training
        ? {
            kind: r.training.kind ?? "training",
            site: r.training.kind === "ascension" ? r.training.site ?? null : null,
            target_tier: r.training.target_tier,
            target_name: tierName(r.training.target_tier),
            progress_ticks: surveyed ? r.training.progress : null,
            required_ticks: surveyed && spec ? spec.required_ticks : null,
            stalled: surveyed ? r.training.stalled : null,
          }
        : null,
    };
  }

  private opening(): Opening {
    const done = this.s.opening_completed;
    const current = STEPS.find((st) => !done.includes(st)) ?? null;
    return { current, completed: [...done], finished: this.s.tier >= 2 };
  }

  private stepSatisfied(step: OpeningStep): boolean {
    const s = this.s;
    switch (step) {
      case "survey_a_world":
        return s.bodies.some((b) => !b.is_home && b.intel !== "obscured");
      case "claim_a_world":
        return s.bodies.filter((b) => b.intel === "owned").length >= 2;
      case "raise_throughput": {
        if (s.training || s.tier >= 2) return true;
        const opt = this.trainingOption(this.compute());
        return !!opt && opt.available_throughput >= opt.required_throughput;
      }
      case "start_training":
        return !!s.training || s.tier >= 2;
      case "complete_training":
        return s.tier >= 2;
    }
  }

  private advanceOpening(): void {
    if (this.s.sk) return;
    const done = this.s.opening_completed;
    for (const step of STEPS) {
      if (done.includes(step)) continue;
      if (!this.stepSatisfied(step)) break;
      done.push(step);
    }
  }

  // ---------------------------------------------------------------- effects

  private pay(cost: Resources): void {
    this.s.stockpiles.common -= cost.common;
    this.s.stockpiles.volatiles -= cost.volatiles;
    this.s.stockpiles.rare -= cost.rare;
  }

  private launch(kind: ExpeditionKind, origin: number, destination: number, ticks: number, owner: Owner): MTransit {
    const t: MTransit = {
      id: this.s.next_transit++,
      kind,
      owner,
      origin,
      destination,
      depart_tick: this.s.tick,
      arrive_tick: this.s.tick + ticks,
    };
    this.s.transits.push(t);
    return t;
  }

  private conditionText(b: MBody, f: MInfra): string {
    const name = INFRA_NAMES[f.kind];
    if (f.condition === "offline") return `${name} on ${b.name} is offline.`;
    if (f.condition === "degraded") return `${name} on ${b.name} is degraded: output halved.`;
    return `${name} on ${b.name} is operational.`;
  }

  private emit(kind: EventKind, tone: EventTone, body: number | null, infraKind: InfraKind | null, text: string, actor: Owner | null = null): void {
    const s = this.s;
    s.events.push({ index: s.next_event++, tick: s.tick, kind, tone, body, infra: infraKind, actor, text });
    if (s.events.length > MAX_EVENTS) s.events.splice(0, s.events.length - MAX_EVENTS);
  }
}
