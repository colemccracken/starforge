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
  BattleForecast,
  Body,
  BodyKind,
  Command,
  Compute,
  CommandPreview,
  Condition,
  Contest,
  ExpeditionOption,
  EventKind,
  EventTone,
  Forces,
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
  Personality,
  ProjectOption,
  RaidOption,
  Research,
  Resources,
  Rival,
  SiteKind,
  TierStep,
  TrackKind,
  TrainingOption,
  TrainingRun,
  Traits,
  Transit,
  UnitKind,
  UnitOption,
} from "../contract";
import { SimError, type CommandResult, type PreviewResult, type SimClient } from "../client";
import { absolutePosition, indexBodies, type Vec } from "../../lib/orbit";
import { generateSystem } from "./system";
import * as R from "./rules";
import { SK, FULL, ROLES, furnacePct, generateSkirmish, maxLevel, minePerLevel, rivalPlan, scaled, travelTicks, type ExpeditionKind } from "./skirmish";
import * as M from "./mind";
import * as W from "./war";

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
  // --- war (absent in saves from before it: see war())
  /** Seats its owner's sovereign nexus. */
  capital?: boolean;
  /** The holder's stationed forces. */
  forces?: Forces;
  /** One mixed production queue; the head is in progress. */
  queue?: Array<{ unit: UnitKind; progress: number }>;
  /** A blockade or occupation here. */
  contest?: MContest | null;
  /** Tick the pacification after a capture ends. */
  pacify_until?: number | null;
  /** Rival worlds: what the player last saw of the defence, and when. */
  seen?: { tick: number; ships: number; troops: number; lattice: number; fixed: number } | null;
}

interface MContest {
  attacker: Owner;
  stage: "blockade" | "hold";
  ships: number;
  troops: number;
  /** Ticks left in the hold; null during a blockade. Frozen while the attacker has lost orbit. */
  left: number | null;
}

interface WarState {
  personality: Personality;
  /** Tick each side's collapse expires; null when it holds a capital. */
  collapse: { you: number | null; rival: number | null };
  /** Where each side's fallen capital is, so retaking it restores the seat. */
  lost_capital: { you: number | null; rival: number | null };
  /** The player's capital relocation under way. */
  relocating: { body: number; left: number; total: number } | null;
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
  /** Rival craft: the player has been told it exists (one sighting per craft). */
  sighted?: boolean;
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
  war?: WarState;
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

/** The engine's wording. */
function shortfall(have: Resources, cost: Resources): string | null {
  for (const k of ["common", "volatiles", "rare"] as const) {
    if (have[k] < cost[k]) return `Not enough ${MATERIAL_WORD[k]} (have ${Math.floor(have[k])}, need ${cost[k]})`;
  }
  return null;
}

function add(a: Resources, b: Resources, k = 1): Resources {
  return { common: a.common + b.common * k, volatiles: a.volatiles + b.volatiles * k, rare: a.rare + b.rare * k };
}

const DESCRIPTION: Partial<Record<InfraKind, string>> = {
  relay_uplink: "Connects this world to the empire. Higher levels shorten raid cuts.",
  shipyard_ring: "Builds warships. Each working level supports 4 warships.",
  military_works: "Trains ground forces. Each working level supports 6 ground forces.",
  ground_defense_site: "Adds 12 fixed landing defence per working level.",
  defense_lattice: "Adds 22 fixed orbital defence per working level.",
  sensor_array: "Extends sensor range by 95 per working level.",
  compute_platform: "Adds 38 datacenter capacity per level in orbit.",
  harvest_platform: "Adds 2 common and 2 volatiles per level. Gas giants yield twice the volatiles.",
};

/** The scripted rival's war, by personality: what it builds at its capital, and when it starts to move. */
const PERSONA: Record<Personality, { ships: number; troops: number; shipEvery: number; troopEvery: number; lattice: number; from: number }> = {
  easy: { ships: 1, troops: 1, shipEvery: 160, troopEvery: 120, lattice: 1, from: 420 },
  standard: { ships: 4, troops: 6, shipEvery: 60, troopEvery: 40, lattice: 1, from: 420 },
  aggressor: { ships: 5, troops: 7, shipEvery: 40, troopEvery: 30, lattice: 1, from: 380 },
};

const UNIT_KINDS: readonly UnitKind[] = ["warship", "ground_force"];
const FACTORY: Record<UnitKind, InfraKind> = { warship: "shipyard_ring", ground_force: "military_works" };

function tierName(tier: number): string {
  return R.TIER_NAMES[tier] ?? (tier >= 5 ? "Superintelligence" : `Tier ${tier}`);
}

/** A full match offers the ascension complex on every world the player holds (level 0 until built). */
function complexInfra(): MInfra {
  return { kind: "ascension_complex", level: 0, max_level: 1, condition: null, wear: 0, project: null };
}

function infra(kind: InfraKind, level: number, body?: BodyKind): MInfra {
  const buildable = R.BUILDABLE.includes(kind);
  const war = W.WAR_FAMILIES.includes(kind) || kind === "relay_uplink";
  return {
    kind,
    level,
    max_level: body && buildable ? maxLevel(body, kind) : body && war ? W.warCap(body) : buildable ? R.MAX_LEVEL : 3,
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
  defense_lattice: "Defence lattice",
  sensor_array: "Sensor array",
  compute_platform: "Compute platform",
  harvest_platform: "Harvest platform",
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

  constructor(seed = 1, mode: MatchMode = "opening", rival: Personality = "easy") {
    this.s = MockSim.initialState(seed, mode, rival);
  }

  static initialState(seed: number, mode: MatchMode = "opening", rival: Personality = "easy"): MockState {
    if (mode === "skirmish" || mode === "full") return MockSim.skirmishState(seed, mode, rival);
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
      infra("relay_uplink", 1, kind),
    ];
    MockSim.addWarFamilies(list, kind);
    if (full) list.push(complexInfra());
    return list;
  }

  /** Competitive worlds list every war family, level 0 until built. */
  private static addWarFamilies(list: MInfra[], kind: BodyKind): void {
    for (const k of W.WAR_FAMILIES) if (!list.some((f) => f.kind === k)) list.push(infra(k, 0, kind));
  }

  private static skirmishState(seed: number, mode: "skirmish" | "full" = "skirmish", rival: Personality = "easy"): MockState {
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
        capital: g.owner !== null,
        forces: { ships: 0, troops: 0 },
        queue: [],
        contest: null,
        pacify_until: null,
        seen: null,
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
      war: { personality: rival, collapse: { you: null, rival: null }, lost_capital: { you: null, rival: null }, relocating: null },
    };
  }

  // ---------------------------------------------------------------- SimClient

  newGame(seed: number, mode: MatchMode = "opening", rival: Personality = "easy"): void {
    this.s = MockSim.initialState(seed, mode, rival);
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
      transits: s.transits
        .filter((t) => this.transitVisible(t))
        .map(({ announced: _a, sighted: _s, ...t }) => ({ ...t, forces: t.forces ? { ...t.forces } : null })),
      events: s.events.filter((e) => e.index >= eventsFrom).map((e) => ({ ...e, transit: e.transit ?? null })),
      next_event_index: s.next_event,
      opening: sk ? null : this.opening(),
      match: sk
        ? { mode: this.full ? "full" : "skirmish", winning_tier: this.finalTier, outcome: sk.outcome ? { ...sk.outcome } : null }
        : { mode: "opening", winning_tier: 2, outcome: null },
      rival: sk ? this.rivalView() : null,
      agents: this.agentsView(compute),
      research: this.researchView(compute),
      collapse: this.collapseOf("you"),
      path: this.path(),
    };
  }

  command(command: Command): CommandResult {
    const fail = (code: string, message: string): CommandResult => ({ ok: false, code, message });
    const s = this.s;
    if (s.sk?.outcome) return fail("match_over", ENDED);
    switch (command.type) {
      case "assault": {
        const b = this.body(command.target);
        if (!b) return fail("unknown_body", "No such body.");
        const opt = this.assaultOption(b);
        if (!opt) return fail("not_available", `${b.name} cannot be targeted that way.`);
        if (!opt.enabled) return fail("not_available", opt.reason ?? "Not available.");
        return this.command({ type: "send_fleet", origin: opt.origin, target: b.id, ships: opt.forces.ships, troops: opt.forces.troops });
      }
      case "send_fleet": {
        const plan = this.fleetPlan(command.origin, command.target, { ships: command.ships, troops: command.troops });
        if (!plan.enabled) return fail("not_available", plan.reason ?? "Not available.");
        this.dispatch(command.origin, command.target, { ships: command.ships, troops: command.troops }, plan.ticks ?? 1, "you");
        break;
      }
      case "build_unit": {
        const b = this.body(command.body);
        if (!b || b.intel !== "owned") return fail("unknown_body", "Units are built on your own worlds.");
        const why = this.unitBlocker(b, command.unit, Math.max(1, Math.floor(command.count)));
        if (why) return fail("not_available", why);
        const n = Math.max(1, Math.floor(command.count));
        this.pay(add(zero(), W.WAR.unit[command.unit].cost, n));
        const q = this.queueOf(b);
        for (let i = 0; i < n; i++) q.push({ unit: command.unit, progress: 0 });
        break;
      }
      case "cancel_units": {
        const b = this.body(command.body);
        if (!b || b.intel !== "owned") return fail("unknown_body", "Units are built on your own worlds.");
        const q = this.queueOf(b);
        const waiting = q.slice(1).filter((u) => u.unit === command.unit).length;
        if (waiting === 0) return fail("not_available", "Nothing of that kind is waiting in the queue.");
        b.queue = q.filter((u, i) => i === 0 || u.unit !== command.unit);
        this.grant(add(zero(), W.WAR.unit[command.unit].cost, waiting));
        break;
      }
      case "relocate_capital": {
        const b = this.body(command.body);
        if (!b) return fail("unknown_body", "No such body.");
        const opt = this.relocateOption(b);
        if (!opt) return fail("not_available", "The capital cannot move there.");
        if (!opt.enabled) return fail("not_available", opt.reason ?? "Not available.");
        this.pay(opt.cost);
        this.war()!.relocating = { body: b.id, left: opt.ticks, total: opt.ticks };
        break;
      }
      case "survey":
      case "claim":
      case "pacify":
      case "raid": {
        const kind = command.type;
        const b = this.body(command.target);
        if (!b) return fail("unknown_body", "No such body.");
        const opt = this.expeditionOption(b, kind);
        if (!opt) return fail("not_available", `${b.name} cannot be targeted that way.`);
        if (!opt.enabled) return fail("not_available", opt.reason ?? "Not available.");
        this.pay(opt.cost);
        this.launch(kind, opt.origin, b.id, opt.ticks, "you");
        const ev: Record<Exclude<ExpeditionKind, "assault">, EventKind> = {
          survey: "survey_launched",
          claim: "claim_launched",
          pacify: "pacify_launched",
          raid: "raid_launched",
        };
        const hostile = kind === "raid";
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

  // ------------------------------------------------------------ war presets

  /** Presets: forces stationed at a world, as if built long ago. */
  debugForces(bodyId: number, f: Forces): void {
    const b = this.body(bodyId);
    if (!b || !this.war()) return;
    b.forces = { ...f };
  }

  /** Presets: units queued at a world; the head `progress` ticks in. */
  debugQueue(bodyId: number, unit: UnitKind, count: number, progress = 0): void {
    const b = this.body(bodyId);
    if (!b || !this.war()) return;
    b.queue = [...(b.queue ?? []), ...Array.from({ length: count }, (_, i) => ({ unit, progress: i === 0 ? progress : 0 }))];
  }

  /** Presets: a siege under way at a world, as if the fleet had landed `ago` ticks back. Orbit is held, so the relay is cut. */
  debugContest(bodyId: number, attacker: Owner, stage: "blockade" | "hold", f: Forces, left: number | null = null): void {
    const b = this.body(bodyId);
    if (!b || !this.war()) return;
    b.contest = { attacker, stage, ships: f.ships, troops: f.troops, left: stage === "hold" ? left ?? this.holdTicks(b) : null };
    b.connected = false;
    b.relay_restore = null;
    if (attacker === "you" && b.owner === "rival") this.see(b);
    this.updateTrainingStall();
  }

  /** Presets: a fleet in flight for either side, `elapsed` ticks after launch. */
  debugFleet(origin: number, destination: number, f: Forces, ticks: number, owner: Owner, elapsed = 0): MTransit {
    this.war();
    const t = this.launch("fleet", origin, destination, ticks, owner, { ...f });
    t.depart_tick -= elapsed;
    t.arrive_tick -= elapsed;
    return t;
  }

  /** Presets: a side's capital fallen at `fallen`, its collapse with `left` ticks to run. */
  debugCollapse(side: Owner, fallen: number, left: number): void {
    const w = this.war();
    const b = this.body(fallen);
    if (!w || !b) return;
    b.capital = false;
    w.lost_capital[side] = fallen;
    w.collapse[side] = this.s.tick + left;
  }

  /** Presets: the player's capital relocation to `bodyId`, `left` of `total` ticks to go. */
  debugRelocate(bodyId: number, left: number, total = W.WAR.relocateTicks): void {
    const w = this.war();
    if (w) w.relocating = { body: bodyId, left, total };
  }

  /** Presets: a world settling after capture, `left` ticks to go. */
  debugPacify(bodyId: number, left: number): void {
    const b = this.body(bodyId);
    if (b) b.pacify_until = this.s.tick + left;
  }

  /** Presets: the player sees a rival world's defence as it is now (as if surveyed this tick). */
  debugSee(bodyId: number): void {
    const b = this.body(bodyId);
    if (b && this.war()) this.see(b);
  }

  /** Presets: the rival's personality. */
  debugPersonality(p: Personality): void {
    const w = this.war();
    if (w) w.personality = p;
  }

  /** Presets: what the player last saw of a rival world's defence, `ago` ticks back. */
  debugSeen(bodyId: number, seen: { ships: number; troops: number; lattice: number; fixed: number }, ago: number): void {
    const b = this.body(bodyId);
    if (b) b.seen = { tick: this.s.tick - ago, ...seen };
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
      this.warTick();
      if (s.sk.outcome) return;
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
    if (t.kind === "fleet" || t.kind === "assault") {
      this.fleetArrive(t, b);
      return;
    }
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
        const strength = this.raidStrengthAt(b);
        const defence = this.orbitalDefence(b);
        if (strength <= defence) {
          this.emit("raid_repelled", "bad", b.id, null, `${b.name}. Raid strength ${strength} did not beat orbital defence ${defence}.`, "you", t.id);
          return;
        }
        const cut = this.cutTicks(b);
        b.connected = false;
        b.relay_restore = s.tick + cut;
        this.emit("raid_arrived", "good", b.id, "relay_uplink", `Raid reached ${b.name}.`, "you", t.id);
        this.emit("relay_cut", "good", b.id, "relay_uplink", `Relay on ${b.name} cut for ${cut} ticks. It is out of the rival's network.`, "you");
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
      infra("relay_uplink", 1, b.kind),
    ];
    MockSim.addWarFamilies(list, b.kind);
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
    this.rivalWar();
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
      const defence = this.orbitalDefence(b);
      if (W.WAR.raidStrength <= defence) {
        this.emit("raid_repelled", "good", b.id, null, `${b.name}. Rival raid strength ${W.WAR.raidStrength} did not beat orbital defence ${defence}.`, "rival", t.id);
        return;
      }
      const cut = this.cutTicks(b);
      this.emit("raid_arrived", "bad", b.id, "relay_uplink", `Rival raid reached ${b.name}.`, "rival", t.id);
      b.connected = false;
      b.relay_restore = s.tick + cut;
      this.emit("relay_cut", "bad", b.id, "relay_uplink", `Relay on ${b.name} cut. It is out of your network for ${cut} ticks.`, "rival");
      this.updateTrainingStall();
      return;
    }
  }

  /** Each tick: rival worlds and incoming rival craft that come into sight. */
  private watch(): void {
    const s = this.s;
    for (const b of s.bodies) if (b.owner === "rival" && this.inRange(b)) this.sight(b);
    for (const b of s.bodies) if (b.owner === "rival" && this.inRange(b)) this.see(b);
    for (const t of s.transits) {
      if (t.owner !== "rival" || t.announced) continue;
      const dest = this.body(t.destination);
      if (!dest || !this.transitVisible(t)) continue;
      const hostile = dest.owner === "you" && t.kind !== "survey" && t.kind !== "claim";
      if (!hostile) {
        // one sighting per craft; fleets elsewhere are worth a line
        if (!t.sighted && t.kind === "fleet") this.emit("rival_fleet_sighted", "warn", null, null, "Rival fleet sighted.", "rival", t.id);
        t.sighted = true;
        continue;
      }
      t.announced = true;
      t.sighted = true;
      const what = t.kind === "raid" ? "raid" : t.kind === "fleet" || t.kind === "assault" ? "fleet" : "expedition";
      this.emit("rival_incoming", "warn", dest.id, null, `Rival ${what} approaching ${dest.name}.`, "rival", t.id);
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
        : "Sovereign command fell. The match ended by conquest.";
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
    // pacification halves a captured world's output; a blockade stops what is in orbit
    const settle = this.pacifying(b) ? 0.5 : 1;
    for (const f of b.infra) {
      if (f.level === 0) continue;
      if (b.contest && W.ORBITAL.has(f.kind)) continue;
      const k = R.conditionFactor(f.condition) * settle;
      if (f.kind === "compute_platform") capacity += Math.floor(f.level * W.WAR.computePerLevel * k);
      if (f.kind === "harvest_platform") {
        income.common += Math.floor(f.level * W.WAR.harvestPerLevel * k);
        income.volatiles += Math.floor(f.level * W.WAR.harvestPerLevel * (b.kind === "gas_giant" ? 2 : 1) * k);
      }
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
    if (this.collapseOf("you")) {
      // a collapse costs a quarter of energy and capacity
      energy = Math.floor((energy * W.WAR.collapsePct) / 100);
      capacity = Math.floor((capacity * W.WAR.collapsePct) / 100);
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

  private sensorRadius(b: MBody): number {
    return SK.sensorRadius + (b.contest ? 0 : this.level(b, "sensor_array")) * W.WAR.sensorPerLevel;
  }

  private sensorCentres(): Array<{ p: Vec; r: number }> {
    return this.s.bodies
      .filter((b) => b.owner === "you" || (!this.s.sk && b.intel === "owned"))
      .map((b) => ({ p: this.position(b.id, this.s.tick), r: this.sensorRadius(b) }));
  }

  private inRangeAt(p: Vec): boolean {
    return this.sensorCentres().some((c) => Math.hypot(c.p.x - p.x, c.p.y - p.y) <= c.r);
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

  /** Landing defence: fixed defences plus stationed ground forces (a remnant's own garrison on an unheld world). */
  private garrisonOf(b: MBody): number {
    if (!b.owner) return b.garrison ?? 0;
    return this.fixedDefence(b) + this.forcesOf(b).troops * this.strengths(b.owner).troop;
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
        return { ...W.WAR.raidCost };
      case "assault":
        return { ...SK.assaultCost };
    }
  }

  private raidOption(b: MBody): RaidOption | null {
    const o = this.expeditionOption(b, "raid");
    if (!o) return null;
    const { def } = this.knownDefenders(b);
    return { ...o, strength: this.raidStrengthAt(b), defence: def.lattice + def.ships * W.BASE_STRENGTH.ship, cut_ticks: this.cutTicks(b) };
  }

  /**
   * The assault shorthand: the strongest fleet at the fastest world with a
   * warship, everything stationed there. Enabled even when the forecast is a
   * defeat; the forecast says so.
   */
  private assaultOption(b: MBody): AssaultOption | null {
    const s = this.s;
    const sk = s.sk;
    if (!sk || !this.war() || b.intel !== "surveyed" || !this.knowsOwner(b) || b.owner !== "rival") return null;
    let origin: MBody | null = null;
    let ticks = Infinity;
    for (const o of this.owned()) {
      if (this.forcesOf(o).ships < 1) continue;
      const t = this.fleetTicks(o, b);
      if (t < ticks) {
        ticks = t;
        origin = o;
      }
    }
    const forces = origin ? { ...this.forcesOf(origin) } : { ships: 0, troops: 0 };
    const forecast = this.attackForecast(b, forces);
    const { def } = this.knownDefenders(b);
    const defence = def.lattice + def.ships * W.BASE_STRENGTH.ship;
    const strength = forces.ships * this.strengths("you").ship;
    if (!origin) {
      const near = this.bestOrigin(b, "assault");
      if (near.origin < 0) return null;
      const reason = sk.outcome ? ENDED : "No warships stationed on a connected world.";
      return { cost: zero(), ticks: 2 * near.ticks, origin: near.origin, enabled: false, reason, window: null, strength, defence, forces, forecast };
    }
    const inFlight = s.transits.some((t) => t.owner === "you" && t.kind === "fleet" && t.destination === b.id);
    const reason = sk.outcome ? ENDED : inFlight ? "A fleet is already on its way." : null;
    return { cost: zero(), ticks, origin: origin.id, enabled: reason === null, reason, window: this.fleetWindow(origin, b, ticks), strength, defence, forces, forecast };
  }

  /** Families the player can build or raise here: the economy, and in a match every war family and the relay. */
  private buildable(kind: InfraKind): boolean {
    return R.BUILDABLE.includes(kind) || (!!this.s.sk && (W.WAR_FAMILIES.includes(kind) || kind === "relay_uplink"));
  }

  private warUpgradeOption(b: MBody, f: MInfra): ProjectOption | null {
    if (f.level >= f.max_level) return null;
    const target = f.level + 1;
    const cost = W.warPrice(f.kind, target);
    const ticks = W.warTicks(f.kind, target);
    if (!cost || ticks === null) return null;
    let reason: string | null = null;
    const slots = this.slotsOf(b);
    if (this.s.sk?.outcome) reason = ENDED;
    else if (f.project) reason = f.project.kind === "repair" ? "Repairs under way." : "Already under way.";
    else if (f.condition === "degraded" || f.condition === "offline") reason = "Repair it before upgrading.";
    else if (W.needsMilitaryTier(f.kind) && this.s.tier < W.WAR.militaryTier) reason = "Reach Analytical to build military production.";
    else if (W.ORBITAL.has(f.kind) && f.level === 0 && slots.used >= slots.total) reason = `No free orbital slot: ${slots.used} of ${slots.total} in use.`;
    else if (b.contest && W.ORBITAL.has(f.kind)) reason = "The blockade stops work in orbit.";
    else reason = shortfall(this.s.stockpiles, cost);
    return { cost, ticks, enabled: reason === null, reason };
  }

  private upgradeOption(b: MBody, f: MInfra): ProjectOption | null {
    if (f.kind === "ascension_complex") return this.complexOption(b, f);
    if (this.s.sk && (W.WAR_FAMILIES.includes(f.kind) || f.kind === "relay_uplink")) return this.warUpgradeOption(b, f);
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
    const atMax = f.level >= f.max_level || !this.buildable(f.kind);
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
      case "compute_platform": {
        const per = W.WAR.computePerLevel;
        const cur = Math.floor(f.level * per * k);
        return { stat: "capacity", current: cur, next: atMax ? cur : nextLevel * per };
      }
      case "harvest_platform": {
        const per = W.WAR.harvestPerLevel * (b.kind === "gas_giant" ? 2 : 1);
        const cur = Math.floor(f.level * per * k);
        return { stat: "volatiles", current: cur, next: atMax ? cur : nextLevel * per };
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
    const war = this.war();
    return {
      id: b.id,
      name: b.name,
      kind: b.kind,
      orbit: { ...b.orbit },
      intel: b.intel,
      is_home: b.is_home,
      owner: ownerKnown,
      in_sensor_range: this.inRange(b),
      sensor_radius: sk && owned ? this.sensorRadius(b) : null,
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
      garrison: garrisonKnown ? (owned || this.inRange(b) || !b.seen ? this.garrisonOf(b) : b.seen.fixed + b.seen.troops * W.BASE_STRENGTH.troop) : null,
      pacify: sk ? this.expeditionOption(b, "pacify") : null,
      raid: sk ? this.raidOption(b) : null,
      assault: sk ? this.assaultOption(b) : null,
      is_capital: this.isCapital(b),
      forces: war ? this.forcesView(b, ownerKnown) : null,
      orbital_slots: war && (owned || surveyed) ? this.slotsOf(b) : null,
      units: war && owned ? this.unitOptions(b) : null,
      contest: war && b.contest && this.visibleTo(null, b) ? this.contestView(b.contest) : null,
      relocate: war && owned ? this.relocateOption(b) : null,
      pacifying_ticks: war && this.pacifying(b) && (owned || this.knowsOwner(b)) ? b.pacify_until! - this.s.tick : null,
      traits: b.intel === "obscured" ? null : { ...b.traits },
      connected: owned ? b.connected : null,
      output: owned ? this.bodyOutput(b) : null,
      infrastructure: owned
        ? b.infra
            .filter((f) => f.level > 0 || this.buildable(f.kind) || f.kind === "ascension_complex")
            .map(
              (f): Infra => ({
                kind: f.kind,
                level: f.level,
                max_level: f.max_level,
                orbital: W.ORBITAL.has(f.kind),
                ...(sk && DESCRIPTION[f.kind] ? { description: DESCRIPTION[f.kind] } : {}),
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

  private forcesView(b: MBody, ownerKnown: Owner | null): Forces | null {
    if (b.intel === "owned" || b.owner === "you") return { ...this.forcesOf(b) };
    if (this.inRange(b)) return b.owner ? { ...this.forcesOf(b) } : { ships: 0, troops: 0 };
    if (ownerKnown === "rival" && b.seen) return { ships: b.seen.ships, troops: b.seen.troops };
    return null;
  }

  private contestView(c: MContest): Contest {
    return { attacker: c.attacker, stage: c.stage, remaining_ticks: c.stage === "hold" ? c.left : null, forces: { ships: c.ships, troops: c.troops } };
  }

  private rivalView(): Rival {
    const sk = this.s.sk!;
    const r = sk.rival;
    const home = this.s.bodies.find((b) => b.rival_home);
    const homeKnown = !!home && (home.intel !== "obscured" || sk.sighted.includes(home.id) || home.owner === "you");
    const spec = r.training ? this.spec(r.training.target_tier) : undefined;
    // the winning run and the ascension are public; earlier runs once the rival home is surveyed
    const surveyed = (!!home && home.intel !== "obscured") || (!!r.training && (r.training.kind === "ascension" || r.training.target_tier >= this.finalTier));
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
      personality: this.war()?.personality ?? "easy",
      collapse: this.collapseOf("rival"),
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

  // ------------------------------------------------------------------ war

  /**
   * War state, created on first use so saves from before the war stage play
   * on: capitals are the homeworlds, nobody has forces, the rival is "easy".
   */
  private war(): WarState | null {
    const s = this.s;
    if (!s.sk) return null;
    if (!s.war) {
      s.war = { personality: "easy", collapse: { you: null, rival: null }, lost_capital: { you: null, rival: null }, relocating: null };
      for (const b of s.bodies) {
        b.capital = b.is_home || !!b.rival_home;
        b.forces ??= { ships: 0, troops: 0 };
        b.queue ??= [];
        b.contest ??= null;
        if (b.owner) MockSim.addWarFamilies(b.infra, b.kind);
      }
    }
    return s.war;
  }

  private forcesOf(b: MBody): Forces {
    return (b.forces ??= { ships: 0, troops: 0 });
  }

  private queueOf(b: MBody): Array<{ unit: UnitKind; progress: number }> {
    return (b.queue ??= []);
  }

  private level(b: MBody, kind: InfraKind, working = true): number {
    const f = b.infra.find((x) => x.kind === kind);
    if (!f || f.level <= 0) return 0;
    if (working && f.condition === "offline") return 0;
    return f.level;
  }

  private isCapital(b: MBody): boolean {
    if (!this.s.sk) return b.is_home;
    this.war();
    return !!b.capital;
  }

  private capitalOf(owner: Owner): MBody | undefined {
    return this.s.bodies.find((b) => b.owner === owner && this.isCapital(b));
  }

  /** Unit strength for a side, after research and the Battle Coordinator (the player's only; the scripted rival fights at base). */
  private strengths(owner: Owner): W.Strengths {
    if (owner !== "you") return W.BASE_STRENGTH;
    const bc = this.agentStrength("battle_coordinator");
    return {
      ship: Math.floor((W.WAR.unit.warship.strength * (100 + this.trackValue("orbital_warfare") + bc)) / 100),
      troop: Math.floor((W.WAR.unit.ground_force.strength * (100 + this.trackValue("planetary_warfare") + bc)) / 100),
    };
  }

  /** Working lattice levels, silenced while the world is pacifying. */
  private latticeDefence(b: MBody): number {
    if (this.pacifying(b)) return 0;
    return this.level(b, "defense_lattice") * W.WAR.latticePerLevel;
  }

  /** Fixed landing defence: ground defence sites, the nexus and the capital; nothing while pacifying. */
  private fixedDefence(b: MBody): number {
    if (this.pacifying(b)) return 0;
    return this.level(b, "ground_defense_site") * W.WAR.groundDefencePerLevel + this.level(b, "command_nexus") * W.WAR.nexusPerLevel + (this.isCapital(b) ? W.WAR.capitalDefence : 0);
  }

  /** Orbital defence now: lattice plus the holder's stationed warships. */
  private orbitalDefence(b: MBody): number {
    if (!this.s.sk) return 0;
    const owner = b.owner ?? "rival";
    return this.latticeDefence(b) + this.forcesOf(b).ships * this.strengths(owner).ship;
  }

  private pacifying(b: MBody): boolean {
    return b.pacify_until != null && b.pacify_until > this.s.tick;
  }

  private defenders(b: MBody): W.Defenders {
    const f = this.forcesOf(b);
    return { ships: f.ships, troops: f.troops, lattice: this.latticeDefence(b), fixed: this.fixedDefence(b) };
  }

  /** What the player knows of a rival world's defence: current under sensors, else the last sighting. */
  private knownDefenders(b: MBody): { def: W.Defenders; stale: boolean } {
    if (b.owner !== "rival") return { def: this.defenders(b), stale: false };
    if (this.inRange(b)) return { def: this.defenders(b), stale: false };
    const seen = b.seen;
    return { def: seen ? { ships: seen.ships, troops: seen.troops, lattice: seen.lattice, fixed: seen.fixed } : { ships: 0, troops: 0, lattice: 0, fixed: 0 }, stale: true };
  }

  /** Remember a rival world's defence as seen now. */
  private see(b: MBody): void {
    const d = this.defenders(b);
    b.seen = { tick: this.s.tick, ships: d.ships, troops: d.troops, lattice: d.lattice, fixed: d.fixed };
  }

  private holdTicks(b: MBody): number {
    return this.isCapital(b) ? W.WAR.capitalHoldTicks : W.WAR.holdTicks;
  }

  private raidStrengthAt(b: MBody): number {
    const r = this.s.sk?.rival.training;
    return r?.kind === "ascension" && r.site === b.id ? M.ASCENSION_RAID_STRENGTH : W.WAR.raidStrength;
  }

  private cutTicks(b: MBody): number {
    return W.raidCut(Math.max(1, this.level(b, "relay_uplink", false)));
  }

  private slotsOf(b: MBody): { total: number; used: number } {
    const total = W.orbitalSlots(b.id, b.is_home || !!b.rival_home);
    const used = b.infra.filter((f) => W.ORBITAL.has(f.kind) && (f.level > 0 || f.project !== null)).length;
    return { total, used };
  }

  private fleetTicks(from: MBody, to: MBody, t = this.s.tick): number {
    return 2 * travelTicks(this.distanceAt(from, to, t), "assault");
  }

  /** Support for one unit kind, empire-wide: what working factories allow, and what exists (stationed, besieging, flying, queued). */
  private support(owner: Owner, unit: UnitKind): { used: number; total: number } {
    const key = unit === "warship" ? "ships" : "troops";
    let used = 0;
    let total = 0;
    for (const b of this.s.bodies) {
      if (b.owner === owner) {
        used += this.forcesOf(b)[key];
        used += this.queueOf(b).filter((u) => u.unit === unit).length;
        if (b.connected) total += this.level(b, FACTORY[unit]) * W.WAR.support[unit];
      }
      if (b.contest?.attacker === owner) used += b.contest[key];
    }
    for (const t of this.s.transits) if (t.owner === owner && t.forces) used += t.forces[key];
    return { used, total };
  }

  private unitBlocker(b: MBody, unit: UnitKind, count: number): string | null {
    if (this.s.sk?.outcome) return ENDED;
    if (this.s.tier < W.WAR.militaryTier) return "Reach Analytical to build military production.";
    if (this.level(b, FACTORY[unit]) === 0) return unit === "warship" ? "Build a shipyard ring here to build warships." : "Build military works here to train ground forces.";
    if (!b.connected) return "This world is cut off from the network.";
    const sup = this.support("you", unit);
    if (sup.used + count > sup.total) return unit === "warship" ? "Build or upgrade a shipyard ring to support more units." : "Build or upgrade a military works to support more units.";
    return shortfall(this.s.stockpiles, add(zero(), W.WAR.unit[unit].cost, count));
  }

  private unitOptions(b: MBody): UnitOption[] {
    const q = this.queueOf(b);
    const head = q[0];
    return UNIT_KINDS.filter((u) => this.level(b, FACTORY[u], false) > 0 || q.some((x) => x.unit === u)).map((unit) => {
      const rule = W.WAR.unit[unit];
      const reason = this.unitBlocker(b, unit, 1);
      return {
        unit,
        name: rule.name,
        cost: { ...rule.cost },
        ticks: rule.ticks,
        strength: unit === "warship" ? this.strengths("you").ship : this.strengths("you").troop,
        enabled: reason === null,
        reason,
        queued: q.filter((x) => x.unit === unit).length,
        remaining_ticks: head && head.unit === unit ? rule.ticks - head.progress : null,
        supported: this.support("you", unit),
      };
    });
  }

  private relocateOption(b: MBody): ProjectOption | null {
    const w = this.war();
    if (!w || b.intel !== "owned" || b.owner !== "you" || this.isCapital(b)) return null;
    let reason: string | null = null;
    if (this.s.sk?.outcome) reason = ENDED;
    else if (w.relocating) reason = `Capital relocation underway. ${w.relocating.left} ticks left.`;
    else if (!b.connected) reason = "Connect this world before moving the capital to it.";
    else if (b.contest) reason = "This world is under attack.";
    else reason = shortfall(this.s.stockpiles, W.WAR.relocateCost);
    return { cost: { ...W.WAR.relocateCost }, ticks: W.WAR.relocateTicks, enabled: reason === null, reason };
  }

  private collapseOf(owner: Owner): { remaining_ticks: number } | null {
    const w = this.war();
    const at = w?.collapse[owner];
    return at != null ? { remaining_ticks: Math.max(0, at - this.s.tick) } : null;
  }

  /**
   * A direct fleet order, as the engine judges it: from one of your worlds or
   * from a world you are besieging (a withdrawal), to any surveyed or owned
   * world that is not the origin.
   */
  private fleetPlan(originId: number, targetId: number, f: Forces): CommandPreview {
    const s = this.s;
    const no = (reason: string, ticks: number | null = null, forecast: BattleForecast | null = null): CommandPreview => ({ enabled: false, reason, cost: zero(), ticks, forecast });
    const origin = this.body(originId);
    const target = this.body(targetId);
    if (!s.sk || !this.war()) return no("This match has no fleets.");
    if (s.sk.outcome) return no(ENDED);
    if (!origin || !target) return no("No such world.");
    const besieging = origin.contest?.attacker === "you";
    const mine = origin.intel === "owned" && origin.owner === "you";
    if (!mine && !besieging) return no("Choose your own world or a fleet holding a blockade.");
    const ticks = target.id === origin.id ? null : this.fleetTicks(origin, target);
    if (target.id === origin.id || target.intel === "obscured" || f.ships < 1) return no("Select another world and at least one escorting warship.", ticks);
    const here = besieging ? { ships: origin.contest!.ships, troops: origin.contest!.troops } : this.forcesOf(origin);
    if (f.ships > here.ships || f.troops > here.troops) return no("These units are not stationed at the origin.", ticks);
    if (besieging) {
      if (target.owner !== "you" || target.intel !== "owned") return no("Withdraw blockading forces to a world you own.", ticks);
      if (f.ships === here.ships && f.troops < here.troops) return no("Take the remaining troops with the last escort.", ticks);
    }
    const window = this.fleetWindow(origin, target, ticks ?? 0);
    const base = { enabled: true, reason: null, cost: zero(), ticks, window };
    if (target.intel === "owned" && target.owner === "you") {
      if (target.contest?.attacker === "rival") {
        return { ...base, forecast: this.reliefForecast(target, f), detail: besieging ? "Withdraw and relieve the destination. Flights cannot be recalled." : "Relieve the destination. Flights cannot be recalled." };
      }
      return { ...base, forecast: null, detail: besieging ? "Withdraw to the destination. Flights cannot be recalled." : "Reinforce the destination. Flights cannot be recalled." };
    }
    const held = this.knowsOwner(target) && target.owner === "rival";
    if (!held) return { ...base, forecast: null, detail: "Survey the neutral world and return to base. Flights cannot be recalled." };
    return { ...base, forecast: this.attackForecast(target, f), detail: "Fight for orbit on arrival. Flights cannot be recalled." };
  }

  private fleetWindow(origin: MBody, target: MBody, now: number): LaunchWindow | null {
    const pinned = this.pinnedWindows.get(`${target.id}:fleet`);
    if (pinned) {
      const wait = pinned.at - this.s.tick;
      if (wait > 0 && pinned.best_ticks < now) return { best_ticks: pinned.best_ticks, wait_ticks: wait };
    }
    let best = { best_ticks: now, wait_ticks: 0 };
    for (let wait = SK.windowSample; wait <= SK.windowHorizon; wait += SK.windowSample) {
      const t = this.fleetTicks(origin, target, this.s.tick + wait);
      if (t < best.best_ticks) best = { best_ticks: t, wait_ticks: wait };
    }
    const saves = now - best.best_ticks;
    return saves >= 3 && saves >= now * 0.09 ? best : null;
  }

  /** The engine's forecast for an attack on a rival world, from what the player knows now. */
  private attackForecast(target: MBody, f: Forces): BattleForecast {
    const { def, stale } = this.knownDefenders(target);
    const joining = target.contest?.attacker === "you" ? target.contest : null;
    const fleet = joining ? { ships: f.ships + joining.ships, troops: f.troops } : f;
    const known = joining ? { ...def, ships: 0, lattice: 0 } : def;
    const core = W.battle(fleet, known, this.holdTicks(target), this.strengths("you"));
    return { ...core, summary: W.summary(core, fleet, this.strengths("you")), stale };
  }

  /** Relief of your own besieged world: win back orbit, then (during a hold) the surface. */
  private reliefForecast(target: MBody, f: Forces): BattleForecast {
    const c = target.contest!;
    const me = this.strengths("you");
    const them = this.strengths("rival");
    const attack = f.ships * me.ship + this.latticeDefence(target);
    const defence = c.ships * them.ship;
    const orbit = defence > 0
      ? {
          attack,
          defence,
          attacker_wins: attack > defence,
          attacker_losses: attack > defence ? { ships: W.winnerLosses(defence, me.ship, f.ships), troops: 0 } : { ships: f.ships, troops: f.troops },
          defender_losses: attack > defence ? { ships: c.ships, troops: 0 } : { ships: W.winnerLosses(attack, them.ship, c.ships), troops: 0 },
        }
      : null;
    if (orbit && !orbit.attacker_wins) {
      return { orbit, surface: null, result: "repelled_in_orbit", hold_ticks: null, summary: `Orbit ${attack} against ${defence}. The relief will be lost. Flights cannot be recalled.`, stale: false };
    }
    if (c.stage === "blockade" || c.troops === 0) {
      return { orbit, surface: null, result: "occupation", hold_ticks: null, summary: `Orbit ${attack} against ${defence}. The blockade lifts at once. Flights cannot be recalled.`, stale: false };
    }
    const landing = f.troops * me.troop;
    const held = c.troops * them.troop;
    const wins = landing > held;
    const surface = {
      attack: landing,
      defence: held,
      attacker_wins: wins,
      attacker_losses: wins ? { ships: 0, troops: W.winnerLosses(held, me.troop, f.troops) } : { ships: 0, troops: f.troops },
      defender_losses: wins ? { ships: 0, troops: c.troops } : { ships: 0, troops: W.winnerLosses(landing, them.troop, c.troops) },
    };
    return wins
      ? { orbit, surface, result: "occupation", hold_ticks: null, summary: `Orbit ${attack} against ${defence}. Landing ${landing} against ${held}. The world is relieved at once. Flights cannot be recalled.`, stale: false }
      : { orbit, surface, result: "repelled_on_surface", hold_ticks: null, summary: `Orbit ${attack} against ${defence}. Landing ${landing} against ${held}. The occupiers keep the surface; their clock stops while you hold orbit. Flights cannot be recalled.`, stale: false };
  }

  /** Launch a fleet (either side) from a world or from a siege it is leaving. */
  private dispatch(originId: number, targetId: number, f: Forces, ticks: number, owner: Owner): MTransit {
    const origin = this.body(originId)!;
    const target = this.body(targetId)!;
    if (origin.contest?.attacker === owner) {
      const c = origin.contest;
      c.ships -= f.ships;
      c.troops -= f.troops;
      if (c.ships <= 0 && c.troops <= 0) this.endContest(origin, owner === "you" ? "Your forces withdrew." : "The rival withdrew.");
      else if (c.ships <= 0) this.liftBlockade(origin);
    } else {
      const here = this.forcesOf(origin);
      here.ships -= f.ships;
      here.troops -= f.troops;
    }
    const t = this.launch("fleet", originId, targetId, ticks, owner, { ...f });
    if (owner === "you") {
      this.emit("fleet_launched", "info", target.id, null, `${target.name}. Fleet launched with ${this.manifest(f)}. Arrival in ${ticks} ticks. Flights cannot be recalled.`, "you", t.id);
    }
    return t;
  }

  private manifest(f: Forces): string {
    const ships = `${f.ships} ${f.ships === 1 ? "warship" : "warships"}`;
    if (f.troops === 0) return ships;
    return `${ships} and ${f.troops} ground ${f.troops === 1 ? "force" : "forces"}`;
  }

  private visibleTo(owner: Owner | null, b: MBody): boolean {
    // the player sees fights on its own worlds and its own attacks
    return owner === "you" || b.owner === "you" || b.contest?.attacker === "you";
  }

  private fleetArrive(t: MTransit, b: MBody): void {
    const owner = t.owner;
    const f = t.forces ?? (t.kind === "assault" ? { ships: 3, troops: 4 } : { ships: 0, troops: 0 });
    const seen = this.visibleTo(owner, b);
    if (seen) this.emit("fleet_arrived", "info", b.id, null, `${b.name}. Fleet arrived with ${this.manifest(f)}.`, owner, t.id);
    if (b.owner === owner) {
      if (b.contest && b.contest.attacker !== owner) {
        this.relieve(b, owner, f);
        return;
      }
      const here = this.forcesOf(b);
      here.ships += f.ships;
      here.troops += f.troops;
      return;
    }
    if (!b.owner) {
      // a flyby: survey and come home
      if (owner === "you" && b.intel === "obscured") b.intel = "surveyed";
      const home = this.body(t.origin);
      if (home && home.owner === owner) this.launch("fleet", b.id, home.id, this.fleetTicks(b, home), owner, { ...f });
      return;
    }
    this.assault(b, owner, f, t.id);
  }

  /** An attack arriving at a world its owner holds. */
  private assault(b: MBody, attacker: Owner, f: Forces, transit: number | null): void {
    const holder = b.owner!;
    const att = this.strengths(attacker);
    const dfs = this.strengths(holder);
    if (holder === "rival" && attacker === "you") this.see(b);
    const c = b.contest;
    if (c && c.attacker === attacker) {
      // joining a siege already under way: more ships hold orbit; troops try the landing
      c.ships += f.ships;
      if (f.troops === 0) return;
      if (c.stage === "hold") {
        c.troops += f.troops;
        return;
      }
      this.land(b, attacker, f.troops, att, dfs);
      return;
    }
    const core = W.battle(f, this.defenders(b), this.holdTicks(b), att, dfs);
    const here = this.forcesOf(b);
    const tag = (kind: EventKind, text: string) => this.emit(kind, "info", b.id, null, `${b.name}. ${text}`, attacker, transit);
    if (core.orbit) {
      const o = core.orbit;
      here.ships = Math.max(0, here.ships - o.defender_losses.ships);
      if (!o.attacker_wins) {
        tag("orbit_lost", `Fleet repelled. Orbital strength ${o.attack} against ${o.defence}. Warships lost on attack ${o.attacker_losses.ships}, on defence ${o.defender_losses.ships}.`);
        return;
      }
      tag("orbit_won", `Orbit secured. Orbital strength ${o.attack} against ${o.defence}. Warships lost on attack ${o.attacker_losses.ships}, on defence ${o.defender_losses.ships}.`);
    } else {
      tag("orbit_won", `Orbit secured. Orbital strength ${f.ships * att.ship} against 0. Warships lost on attack 0, on defence 0.`);
    }
    const ships = f.ships - (core.orbit?.attacker_losses.ships ?? 0);
    b.contest = { attacker, stage: "blockade", ships, troops: 0, left: null };
    b.connected = false;
    tag("blockade_started", "The blockade shuts down the relay and orbital installations.");
    if (holder === "you") this.updateTrainingStall();
    if (f.troops > 0) this.land(b, attacker, f.troops, att, dfs);
  }

  private land(b: MBody, attacker: Owner, troops: number, att: W.Strengths, dfs: W.Strengths): void {
    const c = b.contest!;
    const here = this.forcesOf(b);
    const attack = troops * att.troop;
    const defence = here.troops * dfs.troop + this.fixedDefence(b);
    const wins = attack > defence;
    const lostA = wins ? W.winnerLosses(defence, att.troop, troops) : troops;
    const lostD = wins ? here.troops : W.winnerLosses(attack, dfs.troop, here.troops);
    here.troops -= lostD;
    const tag = (kind: EventKind, text: string) => this.emit(kind, "info", b.id, null, `${b.name}. ${text}`, attacker);
    if (!wins) {
      tag("landing_lost", `Landing strength ${attack} against ${defence}. Ground forces lost on attack ${lostA}, on defence ${lostD}.`);
      return;
    }
    tag("landing_won", `Landing strength ${attack} against ${defence}. Ground forces lost on attack ${lostA}, on defence ${lostD}.`);
    c.stage = "hold";
    c.troops = troops - lostA;
    c.left = this.holdTicks(b);
    tag("occupation_started", `Occupation began. Hold orbit and surface for ${c.left} ticks.`);
  }

  /** The holder's fleet arriving at its own besieged world. */
  private relieve(b: MBody, holder: Owner, f: Forces): void {
    const c = b.contest!;
    const me = this.strengths(holder);
    const them = this.strengths(c.attacker);
    const here = this.forcesOf(b);
    const tag = (kind: EventKind, text: string) => this.emit(kind, "info", b.id, null, `${b.name}. ${text}`, holder);
    let ships = f.ships;
    if (c.ships > 0) {
      const attack = f.ships * me.ship + this.latticeDefence(b);
      const defence = c.ships * them.ship;
      if (attack <= defence) {
        c.ships -= W.winnerLosses(attack, them.ship, c.ships);
        tag("orbit_lost", `Relief repelled in orbit. Orbital strength ${attack} against ${defence}.`);
        return;
      }
      ships -= W.winnerLosses(defence, me.ship, f.ships);
      tag("orbit_won", `Orbit retaken. Orbital strength ${attack} against ${defence}.`);
      c.ships = 0;
    }
    here.ships += ships;
    this.liftBlockade(b);
    if (c.stage !== "hold" || c.troops === 0) {
      this.endContest(b, "The blockade is over.");
      here.troops += f.troops;
      return;
    }
    if (f.troops === 0) return;
    const attack = f.troops * me.troop;
    const defence = c.troops * them.troop;
    if (attack <= defence) {
      const lostD = W.winnerLosses(attack, them.troop, c.troops);
      c.troops -= lostD;
      tag("landing_lost", `Landing strength ${attack} against ${defence}. Ground forces lost on attack ${f.troops}, on defence ${lostD}.`);
      return;
    }
    here.troops += f.troops - W.winnerLosses(defence, me.troop, f.troops);
    this.emit("occupation_broken", "good", b.id, null, `${b.name}. The relief force drove out the occupiers.`, holder);
    b.contest = null;
  }

  /** The attacker lost orbit: the relay comes back unless a raid cut it. */
  private liftBlockade(b: MBody): void {
    if (b.contest && b.contest.ships > 0) return;
    if (b.relay_restore == null && !b.connected) {
      b.connected = true;
      this.emit("blockade_lifted", "good", b.id, "relay_uplink", `${b.name}. The blockade is lifted. The relay is back.`, b.owner ?? null);
      if (b.owner === "you") this.updateTrainingStall();
    }
  }

  private endContest(b: MBody, why: string): void {
    const was = b.contest;
    b.contest = null;
    if (!was) return;
    if (was.stage === "hold") this.emit("occupation_broken", "info", b.id, null, `${b.name}. ${why}`, b.owner ?? null);
    this.liftBlockade(b);
  }

  /** The hold ran out: the world changes hands, damaged. */
  private capture(b: MBody): void {
    const w = this.war()!;
    const c = b.contest!;
    const loser = b.owner!;
    const winner = c.attacker;
    const wasCapital = this.isCapital(b);
    b.contest = null;
    b.owner = winner;
    b.intel = winner === "you" ? "owned" : "surveyed";
    b.connected = true;
    b.relay_restore = null;
    b.forces = { ships: c.ships, troops: c.troops };
    b.queue = [];
    b.capital = false;
    b.pacify_until = this.s.tick + W.WAR.pacifyTicks;
    if (winner === "rival") b.garrison = 0;
    MockSim.addWarFamilies(b.infra, b.kind);
    for (const f of b.infra) {
      f.project = null;
      if (f.level <= 0) continue;
      if (f.kind === "defense_lattice" || f.kind === "ground_defense_site") f.condition = "offline";
      else if (f.condition !== "offline") f.condition = "degraded";
      f.wear = f.condition === "offline" ? R.WEAR_OFFLINE : R.WEAR_DEGRADED;
    }
    if (w.relocating?.body === b.id) w.relocating = null;
    this.emit(winner === "you" ? "world_captured" : "world_lost", winner === "you" ? "good" : "bad", b.id, null, winner === "you" ? `You captured ${b.name}` : `The rival captured ${b.name}`, winner);
    // taking back your own fallen seat restores it
    if (w.lost_capital[winner] === b.id) {
      b.capital = true;
      w.lost_capital[winner] = null;
      w.collapse[winner] = null;
      this.emit(winner === "you" ? "collapse_averted" : "rival_collapse_averted", winner === "you" ? "good" : "warn", b.id, null, "Sovereign command restored.", winner);
    }
    if (wasCapital) {
      this.emit("capital_lost", loser === "you" ? "bad" : "good", b.id, null, `${b.name}. The sovereign capital fell.`, loser);
      if (!this.s.bodies.some((x) => x.owner === loser)) {
        this.finish(winner, "conquest");
        return;
      }
      w.lost_capital[loser] = b.id;
      w.collapse[loser] = this.s.tick + W.WAR.collapseTicks;
      if (loser === "you") {
        this.emit("collapse_started", "bad", null, null, `Your capital fell. Retake it or relocate within ${W.WAR.collapseTicks} ticks. Your energy and capacity fall by 25%.`, "you");
      } else {
        this.emit("rival_collapse_started", "good", null, null, `The rival has ${W.WAR.collapseTicks} ticks to recover its capital or relocate. Its energy and capacity fall by 25%.`, "rival");
      }
    }
    if (!this.s.bodies.some((x) => x.owner === loser)) this.finish(winner, "conquest");
    this.updateTrainingStall();
  }

  /** Each tick: production queues, holds, pacification, collapse and relocation. */
  private warTick(): void {
    const w = this.war();
    if (!w) return;
    const s = this.s;
    for (const b of s.bodies) {
      // one mixed queue per world; production pauses while its factory or connection is down
      const q = b.queue;
      if (q && q.length > 0 && b.owner) {
        const head = q[0]!;
        if (b.connected && this.level(b, FACTORY[head.unit]) > 0) {
          head.progress += 1;
          if (head.progress >= W.WAR.unit[head.unit].ticks) {
            q.shift();
            const here = this.forcesOf(b);
            if (head.unit === "warship") here.ships += 1;
            else here.troops += 1;
            if (b.owner === "you") this.emit("unit_built", "info", b.id, null, `${b.name}. ${W.WAR.unit[head.unit].name} ready for orders.`, "you");
          }
        }
      }
      const c = b.contest;
      if (c && c.stage === "hold" && c.left !== null && c.ships > 0) {
        c.left -= 1;
        if (c.left <= 0) {
          this.capture(b);
          if (s.sk?.outcome) return;
        }
      }
      if (b.pacify_until != null && s.tick >= b.pacify_until) b.pacify_until = null;
    }
    const r = w.relocating;
    if (r) {
      const dest = this.body(r.body);
      if (!dest || dest.owner !== "you") w.relocating = null;
      else if (--r.left <= 0) {
        for (const b of s.bodies) if (b.owner === "you") b.capital = false;
        dest.capital = true;
        w.relocating = null;
        w.lost_capital.you = null;
        this.emit("capital_relocated", "good", dest.id, null, `${dest.name}. The sovereign nexus moved to its new capital.`, "you");
        if (w.collapse.you !== null) {
          w.collapse.you = null;
          this.emit("collapse_averted", "good", null, null, "Sovereign command restored.", "you");
        }
      }
    }
    for (const side of ["you", "rival"] as const) {
      const at = w.collapse[side];
      if (at !== null && s.tick >= at) {
        this.finish(side === "you" ? "rival" : "you", "conquest");
        return;
      }
    }
  }

  /** The scripted rival at war: builds at its capital by personality, relieves its sieges, and (unless easy) attacks when the numbers are clearly in its favour. */
  private rivalWar(): void {
    const w = this.war();
    if (!w) return;
    const s = this.s;
    const plan = PERSONA[w.personality];
    const cap = this.capitalOf("rival");
    if (!cap) return;
    if (s.tick === 300 || (s.tick > 300 && this.level(cap, "defense_lattice", false) < plan.lattice && s.tick % 60 === 0)) {
      const lat = cap.infra.find((f) => f.kind === "defense_lattice");
      if (lat && lat.level < plan.lattice) {
        lat.level = plan.lattice;
        lat.condition = "operational";
      }
    }
    const here = this.forcesOf(cap);
    if (s.tick >= plan.from && !cap.contest) {
      if (s.tick % plan.shipEvery === 0 && here.ships < plan.ships) here.ships += 1;
      if (s.tick % plan.troopEvery === 0 && here.troops < plan.troops) here.troops += 1;
    }
    if (s.tick % 15 !== 0) return;
    const flying = s.transits.some((t) => t.owner === "rival" && t.kind === "fleet");
    if (flying) return;
    // relief comes first, from the capital's reserve
    const besieged = s.bodies.find((b) => b.owner === "rival" && b.contest?.attacker === "you" && b.id !== cap.id);
    if (besieged && here.ships > 0 && (w.personality !== "easy" || besieged.id === cap.id)) {
      this.dispatch(cap.id, besieged.id, { ...here }, this.fleetTicks(cap, besieged), "rival");
      return;
    }
    if (w.personality === "easy" || s.tick < plan.from + 120) return;
    const keep = w.personality === "standard" ? 1 : 0;
    const fleet = { ships: here.ships - keep, troops: here.troops };
    if (fleet.ships < 1 || fleet.troops < 1) return;
    const mine = s.bodies.filter((b) => b.owner === "you" && !b.contest);
    const order = w.personality === "aggressor" ? mine.sort((a, b) => Number(this.isCapital(b)) - Number(this.isCapital(a))) : mine.filter((b) => !this.isCapital(b));
    for (const target of order) {
      const core = W.battle(fleet, this.defenders(target), this.holdTicks(target));
      if (core.result !== "occupation") continue;
      const margin = (core.surface?.attack ?? 0) >= 1.3 * (core.surface?.defence ?? 0);
      if (w.personality === "standard" && !margin) continue;
      this.dispatch(cap.id, target.id, fleet, this.fleetTicks(cap, target), "rival");
      return;
    }
  }

  /** Requirements for every model step ahead, in order, to the winning tier. */
  private path(): TierStep[] {
    const out: TierStep[] = [];
    if (!this.s.sk) return out;
    for (let tier = this.s.tier + 1; tier <= this.finalTier; tier++) {
      const spec = this.spec(tier);
      if (!spec) continue;
      const ascension = this.full && tier === this.finalTier;
      const requirements = ascension
        ? [`A working ascension complex on a connected world with a level ${M.COMPLEX_DATACENTER} datacenter.`]
        : ["A working nexus and datacenter on one connected world."];
      out.push({
        tier,
        name: tierName(tier),
        kind: ascension ? "ascension" : "training",
        required_throughput: spec.required_throughput,
        required_ticks: spec.required_ticks,
        required_worlds: spec.required_worlds,
        cost: this.s.mind ? { ...(M.TRAINING_COSTS[tier] ?? zero()) } : zero(),
        requirements,
      });
    }
    return out;
  }

  /** A dry run of any command: what it would cost and take now, and for an attack how it should go. Changes nothing. */
  preview(command: Command): PreviewResult {
    const s = this.s;
    const ok = (p: CommandPreview): PreviewResult => ({ ok: true, preview: p });
    const fromOption = (o: { cost: Resources; ticks: number; enabled: boolean; reason: string | null } | null, missing: string): PreviewResult =>
      ok(o ? { enabled: o.enabled, reason: o.reason, cost: { ...o.cost }, ticks: o.ticks, forecast: null } : { enabled: false, reason: missing, cost: zero(), ticks: null, forecast: null });
    switch (command.type) {
      case "send_fleet":
        return ok(this.fleetPlan(command.origin, command.target, { ships: command.ships, troops: command.troops }));
      case "assault": {
        const b = this.body(command.target);
        const o = b ? this.assaultOption(b) : null;
        if (!o) return fromOption(null, "That world cannot be attacked.");
        return ok({ enabled: o.enabled, reason: o.reason, cost: { ...o.cost }, ticks: o.ticks, forecast: o.forecast, window: o.window, detail: "Fight for orbit on arrival. Flights cannot be recalled." });
      }
      case "raid": {
        const b = this.body(command.target);
        const o = b ? this.raidOption(b) : null;
        if (!o) return fromOption(null, "That world cannot be raided.");
        const lands = o.strength > o.defence;
        const forecast: BattleForecast = {
          orbit: null,
          surface: null,
          result: lands ? "blockade" : "repelled_in_orbit",
          hold_ticks: null,
          summary: lands
            ? `Raid strength ${o.strength} beats orbital defence ${o.defence}. The relay goes dark for ${o.cut_ticks} ticks.`
            : `Raid strength ${o.strength} does not beat orbital defence ${o.defence}. The raid will be turned back.`,
          stale: !!b && !this.inRange(b),
        };
        return ok({ enabled: o.enabled, reason: o.reason, cost: { ...o.cost }, ticks: o.ticks, forecast, window: o.window });
      }
      case "build_unit": {
        const b = this.body(command.body);
        const n = Math.max(1, Math.floor(command.count));
        const rule = W.WAR.unit[command.unit];
        const reason = b && b.intel === "owned" ? this.unitBlocker(b, command.unit, n) : "Units are built on your own worlds.";
        return ok({ enabled: reason === null, reason, cost: add(zero(), rule.cost, n), ticks: rule.ticks * n, forecast: null });
      }
      case "relocate_capital": {
        const b = this.body(command.body);
        return fromOption(b ? this.relocateOption(b) : null, "The capital cannot move there.");
      }
      default: {
        // everything else: run it on a copy and put the session back
        const snap = this.save();
        const before = { ...s.stockpiles };
        const res = this.command(command);
        const after = { ...this.s.stockpiles };
        this.s = JSON.parse(snap) as MockState;
        const cost = { common: before.common - after.common, volatiles: before.volatiles - after.volatiles, rare: before.rare - after.rare };
        return ok({ enabled: res.ok, reason: res.ok ? null : res.message, cost: res.ok ? cost : zero(), ticks: null, forecast: null });
      }
    }
  }

  // ---------------------------------------------------------------- effects

  private pay(cost: Resources): void {
    this.s.stockpiles.common -= cost.common;
    this.s.stockpiles.volatiles -= cost.volatiles;
    this.s.stockpiles.rare -= cost.rare;
  }

  private launch(kind: ExpeditionKind | "fleet", origin: number, destination: number, ticks: number, owner: Owner, forces: Forces | null = null): MTransit {
    const t: MTransit = {
      id: this.s.next_transit++,
      kind,
      owner,
      origin,
      destination,
      depart_tick: this.s.tick,
      arrive_tick: this.s.tick + ticks,
      forces,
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

  private emit(kind: EventKind, tone: EventTone, body: number | null, infraKind: InfraKind | null, text: string, actor: Owner | null = null, transit: number | null = null): void {
    const s = this.s;
    s.events.push({ index: s.next_event++, tick: s.tick, kind, tone, body, infra: infraKind, actor, text, transit });
    if (s.events.length > MAX_EVENTS) s.events.splice(0, s.events.length - MAX_EVENTS);
  }
}
