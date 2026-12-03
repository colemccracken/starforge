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
 *
 * Escalation and friction (escalation.ts): in a full match, strategic
 * ordnance, arsenals, warheads and public salvos that cripple or destroy;
 * in skirmish and full, worlds cut off from the network run on their own
 * stock, overdrive, and incidents with a clock and a default answer.
 */
import type {
  Agent,
  AgentKind,
  Arsenal,
  AssaultOption,
  BattleForecast,
  Body,
  BodyKind,
  Collapse,
  Command,
  Compute,
  CommandPreview,
  Condition,
  Contest,
  ExchangeOffer,
  ExpeditionOption,
  EventKind,
  EventTone,
  Forces,
  Frame,
  GameEvent,
  Incident,
  Infra,
  InfraEffect,
  InfraKind,
  Intel,
  LaunchWindow,
  Match,
  Material,
  MatchMode,
  Model,
  Opening,
  OpeningStep,
  Orbit,
  Outcome,
  Overdrive,
  Owner,
  Personality,
  Player,
  ProjectOption,
  RaidOption,
  Relocation,
  Research,
  Resources,
  Rival,
  RivalTraining,
  SalvoResult,
  SiteKind,
  StrikeForecast,
  StrikeOptions,
  StrikeYield,
  TierStep,
  TrackKind,
  TrainingOption,
  TrainingRun,
  Traits,
  Transit,
  UnitKind,
  UnitOption,
} from "../contract";
import { LOCAL, SimError, type CommandResult, type PreviewResult, type SimCapabilities, type SimClient } from "../client";
import { absolutePosition, indexBodies, type Vec } from "../../lib/orbit";
import { generateSystem } from "./system";
import * as R from "./rules";
import { SK, FULL, ROLES, furnacePct, generateSkirmish, maxLevel, minePerLevel, rivalPlan, scaled, travelTicks, type ExpeditionKind } from "./skirmish";
import { generateTable, type TableGenBody } from "./table";
import * as M from "./mind";
import * as W from "./war";
import * as E from "./escalation";

interface MInfra {
  kind: InfraKind;
  level: number;
  max_level: number;
  condition: Condition | null;
  wear: number;
  project: { kind: "upgrade" | "repair"; remaining: number; total: number } | null;
  /** Tick an incident outage ends; absent or null when none. */
  outage_until?: number | null;
}

/** What the viewer last saw of a world's defence, and when. */
interface MSeen {
  tick: number;
  ships: number;
  troops: number;
  lattice: number;
  fixed: number;
  /** Absent in saves from before escalation. */
  intercept?: number;
  /** Warships of a third party's blockade holding orbit then (they, not the owner, meet an attack in orbit); absent when none. */
  siege?: number;
  /** Cripple damage was still unrepaired there; absent when not (and in saves from before stage 7). */
  crippled?: boolean;
}

/** A salvo's numbers as its events carry them (GameEvent.strike). */
type StrikeNumbers = NonNullable<GameEvent["strike"]>;

/** A salvo that has arrived: its craft id and its numbers, for the events it causes. */
interface SalvoHit {
  transit: number;
  strike: StrikeNumbers;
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
  /** Who really holds it, relative to the viewer (player 1); kept in step with `owner_id`. */
  owner?: Owner | null;
  /** The player who really holds it. Absent in saves from before more players: "you" is 1, "rival" 2. */
  owner_id?: number | null;
  /** The player whose homeworld this is. Absent in older saves: the viewer's home and the rival's. */
  home_of?: number | null;
  /** Three or more seats: who the viewer last knew to hold it (null: unowned). Absent while never known. */
  known_owner?: number | null;
  /** Three or more seats: whether it seated its holder's capital when the viewer last knew. */
  known_capital?: boolean;
  site?: SiteKind | null;
  garrison?: number;
  /** Tick at which a cut relay restores itself. */
  relay_restore?: number | null;
  /** An opponent's homeworld. */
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
  /** Worlds not the viewer's: what the viewer last saw of the defence, and when. */
  seen?: MSeen | null;
  // --- escalation and friction (absent in older saves)
  /** Destroyed by a strategic strike: dead for the rest of the match. */
  destroyed?: boolean;
  /** Finished warheads here, and the progress of the one being built (null when none). */
  arsenal?: { warheads: number; building: number | null };
  overdrive?: boolean;
  /** Materials banked while cut off from the network; null while connected. */
  local?: Resources | null;
  /** The cut-off has been announced (world_disconnected) and not yet ended. */
  isolated?: boolean;
  /** Tick until which recent combat damage counts toward incident risk. */
  damaged_until?: number | null;
  // --- stage 7 (absent in older saves)
  /** Families a cripple strike knocked offline that have not been repaired since (the engine's crippled_families). */
  crippled?: InfraKind[];
  /** The last salvo to arrive here, public, and the interception it met (the engine's last_impact). */
  impact?: { salvo: SalvoResult; interception: number } | null;
}

interface MContest {
  /** Relative to the viewer; kept in step with `attacker_id`. */
  attacker: Owner;
  /** The attacking player. Absent in older saves: "you" is 1, "rival" 2. */
  attacker_id?: number;
  stage: "blockade" | "hold";
  ships: number;
  troops: number;
  /** Ticks left in the hold; null during a blockade. Frozen while the attacker has lost orbit. */
  left: number | null;
  /** The full length of the hold, kept through reinforcement; absent in older saves. */
  hold?: number | null;
}

interface WarState {
  /** Legacy: the single rival's personality (bots keep their own now). */
  personality?: Personality;
  /** Tick the viewer's collapse expires; null when it holds a capital. `rival` is legacy (moved to its bot). */
  collapse: { you: number | null; rival?: number | null };
  /** Where the viewer's fallen capital is, so retaking it restores the seat. `rival` is legacy. */
  lost_capital: { you: number | null; rival?: number | null };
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
  /** An ascension whose relay has been cut once: raids on its site are ordinary again. */
  breached?: boolean;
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

interface MTransit extends Omit<Transit, "strike" | "owner_id"> {
  /** The sending player. Absent in older saves: "you" is 1, "rival" 2. */
  owner_id?: number;
  /** A salvo's yield and count; absent in saves from before escalation. */
  strike?: Transit["strike"];
  /** Opponents' transits: the player has been told it is coming. */
  announced?: boolean;
  /** Opponents' craft: the player has been told it exists (one sighting per craft). */
  sighted?: boolean;
}

/** One scripted opponent. */
interface MBot {
  id: number;
  personality: Personality;
  tier: number;
  training: MTraining | null;
  plan: number[];
  next_move: number;
  /** The tick it may next start a run. */
  next_run: number;
  raided_run: boolean;
  /** Tick its collapse expires; null while it holds a capital. */
  collapse: number | null;
  /** Its fallen capital, so retaking it restores the seat. */
  lost_capital: number | null;
  warheads: number;
  /** Progress of the warhead it is building. */
  building: number;
  /** No new launch before this tick. */
  next_launch: number;
  /** Raising a world's lattice after a launch at it: the world and the tick. */
  harden: { body: number; at: number } | null;
  defeated_tick: number | null;
  /** Worlds held just before defeat (kept in saves; outcome counts are 0 for the defeated since stage 8). */
  worlds_at_defeat: number | null;
  /** Presets: no fleet or salvo before this tick. */
  hold_until?: number;
}

/** Legacy: the single rival of saves from before more players. */
interface LegacyRival {
  tier: number;
  training: MTraining | null;
  plan: number[];
  next_move: number;
  next_run: number;
  raided_run: boolean;
}

type MOutcome = Omit<Outcome, "winner_id" | "worlds"> &
  Partial<Pick<Outcome, "winner_id" | "worlds">> & {
    /** The viewer is out while two or more others play on (the engine's elimination): the sim keeps running until one of them wins. */
    elimination?: boolean;
  };

interface SkState {
  /** Legacy: moved into `bots` on first use. */
  rival?: LegacyRival;
  /** Every opponent, by id (2 upward). Absent in older saves (see bots()). */
  bots?: MBot[];
  /** Seats at the start; absent in older saves (two). */
  seats?: number;
  outcome: MOutcome | null;
  /** Opponents' worlds the player has had in sight at least once. */
  sighted: number[];
  /** The viewer's own defeat: when, and the worlds held just before (kept in saves; the outcome counts 0 since stage 8). */
  defeated?: { tick: number; worlds: number } | null;
  /** Hosted mock: players' names by id (Player.name and sentences); absent means "Sovereign N". */
  names?: Record<number, string>;
  /** Hosted mock: ids played by people (no personality shown); the bots still play them underneath. */
  humans?: number[];
}

interface MIncident {
  id: number;
  kind: Incident["kind"];
  body: number;
  infra: InfraKind;
  title: string;
  text: string;
  opened: number;
  deadline: number;
  /** The seeded one-in-three: whether continuing ends in an outage. Decided when it opens, so it survives a save. */
  cascade: boolean;
}

/** Escalation and friction state; created on first use so older saves play on. */
interface EscState {
  incidents: MIncident[];
  next_incident: number;
  /** No new incident before this tick. */
  quiet_until: number;
  /** Legacy: the single rival's arsenal (moved to its bot). */
  rival?: { warheads: number; building: number; next_launch: number; harden: { body: number; at: number } | null };
}

/** A stored event: ids are absent in saves from before more players; a salvo's numbers only on strike events (absent in older saves). */
type MEvent = Omit<GameEvent, "actor_id" | "target_id" | "strike"> & { actor_id?: number | null; target_id?: number | null; strike?: GameEvent["strike"] };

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
  events: MEvent[];
  next_event: number;
  training: MTraining | null;
  opening_completed: OpeningStep[];
  sk?: SkState;
  mind?: MindState;
  war?: WarState;
  esc?: EscState;
}

/** The viewer's player id. */
const YOU = 1;

const MATERIALS: readonly Material[] = ["common", "volatiles", "rare"];

/** War events and whom they favour (the engine's frame_event): the actor, or the side it was done to. */
const FAVOURS_ACTOR: ReadonlySet<EventKind> = new Set<EventKind>([
  "orbit_won",
  "landing_won",
  "blockade_started",
  "occupation_started",
  "occupation_broken",
  "capital_lost",
  "foreign_capital_fell",
  "capital_relocated",
  "relay_cut",
  "strike_landed",
  "world_destroyed",
  "world_crippled",
  "collapse_averted",
  "rival_collapse_averted",
  "unit_built",
  "world_reconnected",
  "local_stock_delivered",
  "relay_restored",
  "world_captured",
  "world_lost",
]);
const DISFAVOURS_ACTOR: ReadonlySet<EventKind> = new Set<EventKind>([
  "orbit_lost",
  "landing_lost",
  "siege_withdrawn",
  "raid_repelled",
  "assault_repelled",
  "strike_intercepted",
  "collapse_started",
  "rival_collapse_started",
  "player_defeated",
  "world_disconnected",
  "incident_opened",
]);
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

/** A full match offers the strategic arsenal on every world the player holds (level 0 until built). */
function arsenalInfra(): MInfra {
  return { kind: "strategic_arsenal", level: 0, max_level: E.ESC.arsenal.maxLevel, condition: null, wear: 0, project: null };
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
  strategic_arsenal: "Strategic arsenal",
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
  readonly capabilities: SimCapabilities = LOCAL;
  private s: MockState;
  /**
   * Presets only: launch windows pinned to an absolute tick. The mock's own
   * window search (like the engine's) almost never finds one in a skirmish
   * system, whose worlds move slowly against a 180-tick horizon, so the
   * window state has to be staged to be seen at all. Not saved.
   */
  private pinnedWindows = new Map<string, { best_ticks: number; at: number }>();
  /** Orbits never change within a match, so positions are cached per (body, tick). Not saved. */
  private orbits: { bodies: MBody[]; index: Map<number, Body> } | null = null;
  private positions = new Map<number, Vec>();

  constructor(seed = 1, mode: MatchMode = "opening", rivals: readonly Personality[] = ["easy"]) {
    this.s = MockSim.initialState(seed, mode, rivals);
  }

  /**
   * A new match. `rivals` sets the opponents: one gives the two-seat
   * skirmish, two or three a free-for-all of three or four, none a solo game
   * (stage 9: one seat, the duel's system with the second home left as an
   * ordinary unclaimed world). The opening ignores it.
   */
  static initialState(seed: number, mode: MatchMode = "opening", rivals: readonly Personality[] = ["easy"]): MockState {
    if (mode === "skirmish" || mode === "full") return MockSim.skirmishState(seed, mode, rivals);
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

  private static homeInfra(kind: BodyKind, full: boolean, strikes = full): MInfra[] {
    const list = [
      infra("command_nexus", 1),
      infra("mining_site", 1, kind),
      infra("energy_producer", 1, kind),
      infra("datacenter", 1, kind),
      infra("relay_uplink", 1, kind),
    ];
    MockSim.addWarFamilies(list, kind);
    // the arsenal exists where strikes do (not in a solo game: nobody to strike)
    if (strikes) list.push(arsenalInfra());
    if (full) list.push(complexInfra());
    return list;
  }

  /** Competitive worlds list every war family, level 0 until built. */
  private static addWarFamilies(list: MInfra[], kind: BodyKind): void {
    for (const k of W.WAR_FAMILIES) if (!list.some((f) => f.kind === k)) list.push(infra(k, 0, kind));
  }

  private static newBot(id: number, personality: Personality, plan: number[]): MBot {
    return {
      id,
      personality,
      tier: 1,
      training: null,
      plan,
      next_move: 24,
      next_run: 150,
      raided_run: false,
      collapse: null,
      lost_capital: null,
      warheads: 0,
      building: 0,
      next_launch: 0,
      harden: null,
      defeated_tick: null,
      worlds_at_defeat: null,
    };
  }

  private static skirmishState(seed: number, mode: "skirmish" | "full" = "skirmish", rivals: readonly Personality[] = ["easy"]): MockState {
    const full = mode === "full";
    const list: readonly Personality[] = rivals.slice(0, 3);
    const seats = list.length + 1;
    // two seats keep the mock's own system; three and four take the engine's districts; alone, the duel's
    // system with the second home an ordinary unclaimed world (no garrison: it was nobody's)
    const gen: TableGenBody[] =
      seats > 2
        ? generateTable(seed, seats, full)
        : generateSkirmish(seed).map((g) =>
            seats === 1 && g.owner === "rival"
              ? { ...g, owner: null, garrison: 0, home_of: null }
              : { ...g, home_of: g.owner === "you" ? YOU : g.owner === "rival" ? 2 : null },
          );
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
        infra: g.owner ? MockSim.homeInfra(g.kind, full, full && seats > 1) : [],
        owner: g.owner,
        owner_id: g.home_of,
        home_of: g.home_of,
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
    const homeOf = (id: number) => gen.find((g) => g.home_of === id)!.id;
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
        bots: list.map((p, i) => MockSim.newBot(i + 2, p, rivalPlan(gen, homeOf(i + 2)))),
        seats,
        outcome: null,
        sighted: [],
        defeated: null,
      },
      mind: { agents: [], levels: {}, project: null },
      war: { collapse: { you: null }, lost_capital: { you: null }, relocating: null },
    };
  }

  // ---------------------------------------------------------------- SimClient

  newGame(seed: number, mode: MatchMode = "opening", rivals: readonly Personality[] = ["easy"]): void {
    this.s = MockSim.initialState(seed, mode, rivals);
    this.pinnedWindows.clear();
    this.positions.clear();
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
    this.positions.clear();
    this.bots(); // a save from before more players: its single rival becomes bot 2
    // a save from before stage 7 may hold an incident inside a siege: the engine answers it on load
    for (const b of this.s.bodies) if (b.contest) this.defaultBesiegedIncident(b);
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
    const match: Match = sk
      ? { mode: this.full ? "full" : "skirmish", winning_tier: this.finalTier, outcome: this.outcomeView(), players: this.seats(), strikes: this.strikes }
      : { mode: "opening", winning_tier: 2, outcome: null, players: 1, strikes: false };
    const bodies = s.bodies.map((b) => this.bodyView(b));
    const transits = s.transits
      .filter((t) => this.transitVisible(t))
      .map(({ announced: _a, sighted: _s, ...t }) => ({
        ...t,
        owner_id: this.tOwner(t),
        forces: t.forces ? { ...t.forces } : null,
        strike: t.strike ? { ...t.strike } : null,
      }));
    const collapse = this.collapseView(YOU);
    if (collapse) collapse.suggested = this.suggestedRelocation(bodies, transits, collapse.remaining_ticks);
    return {
      tick: s.tick,
      seed: s.seed,
      model: this.model(s.tier),
      stockpiles: { ...s.stockpiles },
      income: this.income(),
      compute,
      training,
      training_option: option,
      bodies,
      transits,
      events: s.events.filter((e) => e.index >= eventsFrom).map((e) => this.eventView(e)),
      next_event_index: s.next_event,
      opening: sk ? null : this.opening(),
      match,
      rival: sk ? this.rivalView() : null,
      agents: this.agentsView(compute),
      research: this.researchView(compute),
      collapse,
      path: this.path(),
      incidents: this.incidentsView(),
      you: YOU,
      players: this.playersView(),
      exchange: this.exchangeView(),
      relocation: this.relocationView(),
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
        this.dispatch(command.origin, command.target, { ships: command.ships, troops: command.troops }, plan.ticks ?? 1, YOU);
        break;
      }
      case "build_unit": {
        const b = this.body(command.body);
        if (!b || b.intel !== "owned") return fail("unknown_body", "Units are built on your own worlds.");
        const why = this.unitBlocker(b, command.unit, Math.max(1, Math.floor(command.count)));
        if (why) return fail("not_available", why);
        const n = Math.max(1, Math.floor(command.count));
        this.pay(add(zero(), W.WAR.unit[command.unit].cost, n), b);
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
        this.pay(add(zero(), W.WAR.unit[command.unit].cost, waiting), b, -1);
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
        this.emit(ev[kind], "info", b.id, null, `${TRANSIT_WORD[kind]} launched toward ${b.name}.`, hostile ? YOU : null, null, null, { target: hostile ? this.oid(b) : null });
        break;
      }
      case "upgrade": {
        const b = this.body(command.body);
        const f = b?.infra.find((i) => i.kind === command.infra);
        if (!b || !f || b.intel !== "owned") return fail("unknown_body", "Nothing to upgrade there.");
        const opt = this.upgradeOption(b, f);
        if (!opt) return fail("not_available", "That cannot be upgraded.");
        if (!opt.enabled) return fail("not_available", opt.reason ?? "Not available.");
        this.pay(opt.cost, b);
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
        this.pay(opt.cost, b);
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
        const rule = this.tracks().find((t) => t.kind === command.track);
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
      case "build_warhead": {
        const b = this.body(command.body);
        if (!this.strikes || !this.esc()) return fail("unavailable", "Strategic strikes exist only in the full match.");
        if (!b || b.intel !== "owned" || this.level(b, "strategic_arsenal", false) === 0) return fail("not_available", "Build a strategic arsenal here first.");
        const why = this.warheadBlocker(b);
        if (why) return fail("not_available", why);
        this.pay(E.ESC.warhead.cost, b);
        this.arsenalOf(b).building = 0;
        break;
      }
      case "cancel_warhead": {
        const b = this.body(command.body);
        if (!b || b.intel !== "owned" || b.arsenal?.building == null) return fail("not_available", "No warhead is under construction here.");
        b.arsenal.building = null;
        break;
      }
      case "launch_strike": {
        const plan = this.strikePlan(command);
        if (!plan.enabled) return fail("not_available", plan.reason ?? "Not available.");
        const origin = this.body(command.origin)!;
        const target = this.body(command.target)!;
        const n = Math.floor(command.warheads);
        this.arsenalOf(origin).warheads -= n;
        const t = this.launch("strike", origin.id, target.id, plan.ticks ?? E.ESC.flightBase, YOU, null, { yield: command.yield, warheads: n });
        this.emit("strike_launched", "warn", target.id, null, `${target.name}. ${n} ${n === 1 ? "warhead" : "warheads"} launched with ${command.yield} yield.`, YOU, t.id, null, {
          target: this.oid(target),
          duration: t.arrive_tick - s.tick,
          strike: { yield: command.yield, launched: n, intercepted: null, landed: null },
        });
        // the target's holder answers an announced strike by raising interception where it can
        const holder = this.bot(this.oid(target) ?? -1);
        if (holder) holder.harden = { body: target.id, at: s.tick + E.ESC.rival.hardenDelay };
        break;
      }
      case "set_overdrive": {
        const b = this.body(command.body);
        if (!b || b.intel !== "owned") return fail("unknown_body", "Overdrive applies to your own worlds.");
        const o = this.overdriveView(b);
        if (!o) return fail("unavailable", "Overdrive is unavailable in this scenario.");
        if (command.on === !!b.overdrive) break;
        if (command.on && !o.enabled) return fail("not_available", o.reason ?? "Not available.");
        b.overdrive = command.on;
        this.emit(command.on ? "overdrive_on" : "overdrive_off", command.on ? "warn" : "info", b.id, null, `${b.name}. ${command.on ? E.TEXT.overdriveOn : E.TEXT.overdriveOff}`, "you");
        this.updateTrainingStall();
        break;
      }
      case "respond_incident": {
        const inc = this.s.esc?.incidents.find((i) => i.id === command.incident);
        if (!inc) return fail("not_available", "That incident is no longer open.");
        if (command.response !== "shutdown" && command.response !== "continue") return fail("not_available", "No such response.");
        if (command.response === "shutdown") {
          const why = shortfall(this.purse(this.body(inc.body)), E.ESC.incident.shutdownCost);
          if (why) return fail("not_available", why);
        }
        this.resolveIncident(inc, command.response, null);
        break;
      }
      case "exchange": {
        const why = this.exchangeBlocker(command.give, command.get, command.amount);
        if (why) return fail("invalid_exchange", why);
        const site = this.exchangeSite()!;
        const n = Math.floor(command.amount);
        const paid = n * W.WAR.exchangeRate;
        // from and into the pool, or a cut-off site's own stores
        this.pay({ ...zero(), [command.give]: paid }, site);
        this.pay({ ...zero(), [command.get]: n }, site, -1);
        this.emit("exchange_made", "info", site.id, null, `${site.name}. Traded ${paid} ${command.give} for ${n} ${command.get}.`, YOU);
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

  /**
   * Hosted mock: the name a seat joined with, as the engine shows it in every
   * seat's frames and sentences (null puts back "Sovereign N"). Not part of
   * SimClient.
   */
  setPlayerName(id: number, name: string | null): void {
    const sk = this.s.sk;
    if (!sk) return;
    const names = { ...(sk.names ?? {}) };
    if (name === null) delete names[id];
    else names[id] = name;
    sk.names = names;
  }

  /** Hosted mock: whether a person plays seat `id` (the frame shows no personality); the bot keeps playing it underneath. */
  setHuman(id: number, human: boolean): void {
    const sk = this.s.sk;
    if (!sk) return;
    const rest = (sk.humans ?? []).filter((x) => x !== id);
    sk.humans = human ? [...rest, id] : rest;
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
    if (condition === "operational") this.mend(this.body(bodyId)!, kind);
    const tone: EventTone = condition === "operational" ? "good" : condition === "degraded" ? "warn" : "bad";
    this.emit("condition_changed", tone, bodyId, kind, this.conditionText(this.body(bodyId)!, f));
    this.updateTrainingStall();
  }

  setTrainingProgress(progress: number): void {
    if (this.s.training) this.s.training.progress = progress;
  }

  /** Presets: hand a world to a side (or a player id) at once, as if a claim had landed long ago. */
  debugGive(bodyId: number, owner: Owner | number, opts: { survey?: boolean } = {}): void {
    const b = this.body(bodyId);
    if (!b) return;
    const id = this.pid(owner);
    this.setOwner(b, id);
    b.traits = { ...b.traits, remnant: false };
    b.connected = true;
    b.relay_restore = null;
    b.infra = this.colonyInfra(b);
    if (id === YOU) b.intel = "owned";
    else if (opts.survey) {
      b.intel = "surveyed";
      this.remember(b);
    }
    if (id !== YOU) b.garrison = b.garrison || 18;
  }

  /** Presets: set a world's level in one family directly. */
  debugLevel(bodyId: number, kind: InfraKind, level: number): void {
    const b = this.body(bodyId);
    const f = b?.infra.find((i) => i.kind === kind);
    if (b && f) {
      f.level = Math.min(level, f.max_level);
      f.condition = f.level > 0 ? "operational" : null;
      this.mend(b, kind);
    }
  }

  /** Presets: launch an expedition for any side without the rules (cost, reach). */
  debugLaunch(kind: ExpeditionKind, origin: number, destination: number, ticks: number, owner: Owner | number, elapsed = 0): MTransit {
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

  /** Presets: start an opponent's run at a given progress (the first opponent unless `id` says). */
  debugRivalRun(target: number, progress: number, announce = true, id = 2): void {
    const bot = this.bot(id);
    if (!bot) return;
    bot.training = { target_tier: target, progress, stalled: false };
    if (announce) this.announceRivalRun(bot, target);
  }

  debugRivalTier(tier: number, id = 2): void {
    const bot = this.bot(id);
    if (bot) bot.tier = tier;
  }

  /** Presets: end the match (`winner` a side or a player id). */
  debugOutcome(winner: Owner | number, path: Outcome["path"]): void {
    if (!this.s.sk) return;
    this.finish(this.pid(winner), path);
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

  /** Presets: an opponent's ascension at a site, at a given progress (the site's holder, else the first opponent). */
  debugRivalAscension(site: number, progress: number, announce = true): void {
    const b = this.body(site);
    const bot = b ? (this.bot(this.oid(b) ?? -1) ?? this.bot(2)) : undefined;
    if (!bot || !b) return;
    bot.tier = Math.max(bot.tier, this.finalTier - 1);
    bot.training = { target_tier: this.finalTier, progress, stalled: false, kind: "ascension", site };
    if (announce) this.emit("rival_ascension_started", "warn", site, "ascension_complex", this.ascensionStartText(b), bot.id);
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
  debugContest(bodyId: number, attacker: Owner | number, stage: "blockade" | "hold", f: Forces, left: number | null = null): void {
    const b = this.body(bodyId);
    if (!b || !this.war()) return;
    const id = this.pid(attacker);
    const hold = stage === "hold" ? this.holdTicks(b, id) : null;
    b.contest = { attacker: this.rel(id), attacker_id: id, stage, ships: f.ships, troops: f.troops, left: stage === "hold" ? left ?? hold : null, hold };
    b.connected = false;
    b.relay_restore = null;
    if (id === YOU && this.oid(b) !== null) this.see(b);
    this.defaultBesiegedIncident(b);
    this.updateTrainingStall();
  }

  /** Presets: a fleet in flight for any side, `elapsed` ticks after launch. */
  debugFleet(origin: number, destination: number, f: Forces, ticks: number, owner: Owner | number, elapsed = 0): MTransit {
    this.war();
    const t = this.launch("fleet", origin, destination, ticks, owner, { ...f });
    t.depart_tick -= elapsed;
    t.arrive_tick -= elapsed;
    return t;
  }

  /** Presets: a side's (or player's) capital fallen at `fallen`, its collapse with `left` ticks to run. */
  debugCollapse(side: Owner | number, fallen: number, left: number): void {
    const w = this.war();
    const b = this.body(fallen);
    if (!w || !b) return;
    b.capital = false;
    const id = this.pid(side);
    if (id === YOU) {
      w.lost_capital.you = fallen;
      w.collapse.you = this.s.tick + left;
      return;
    }
    const bot = this.bot(id);
    if (!bot) return;
    bot.lost_capital = fallen;
    bot.collapse = this.s.tick + left;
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

  /** Presets: the player sees a world's defence as it is now (as if surveyed this tick). */
  debugSee(bodyId: number): void {
    const b = this.body(bodyId);
    if (b && this.war()) this.see(b);
  }

  /** Presets: an opponent's personality (the first opponent unless `id` says). */
  debugPersonality(p: Personality, id = 2): void {
    const bot = this.bot(id);
    if (bot) bot.personality = p;
  }

  /** Presets: what the player last saw of a world's defence, `ago` ticks back. */
  debugSeen(bodyId: number, seen: { ships: number; troops: number; lattice: number; fixed: number; intercept?: number }, ago: number): void {
    const b = this.body(bodyId);
    if (b) b.seen = { tick: this.s.tick - ago, ...seen };
  }

  /** Presets: hold opponents' scripts still (no new claims, runs or attacks): every opponent, or only `id`. */
  debugQuietRival(ticks = 100000, id: number | null = null): void {
    for (const bot of this.bots()) {
      if (id !== null && bot.id !== id) continue;
      bot.next_move = this.s.tick + ticks;
      bot.next_run = this.s.tick + ticks;
      bot.raided_run = true;
    }
  }

  /** Presets: opponents launch no fleet and no salvo for a while (relief included): every opponent, or only `id`. Production goes on. */
  debugHoldFire(ticks = 100000, id: number | null = null): void {
    for (const bot of this.bots()) if (id === null || bot.id === id) bot.hold_until = this.s.tick + ticks;
  }

  /** Presets: a player out of the match at once, as if its collapse had just run out. */
  debugDefeat(id: number): void {
    if (!this.s.sk || !this.war()) return;
    if (id === YOU) this.defeatYou();
    else {
      const bot = this.bot(id);
      if (bot && bot.defeated_tick === null) this.defeat(bot);
    }
  }

  /** Presets: forget what the viewer knows of a world (never surveyed, never seen). */
  debugForget(bodyId: number): void {
    const b = this.body(bodyId);
    if (!b || b.intel === "owned") return;
    b.intel = "obscured";
    b.seen = null;
    delete b.known_owner;
    delete b.known_capital;
    const sk = this.s.sk;
    if (sk) sk.sighted = sk.sighted.filter((x) => x !== b.id);
  }

  // ------------------------------------------------- escalation presets

  /** Presets: an arsenal at a world (with the research and datacenter it needs), its stock, and a warhead `building` ticks in. */
  debugArsenal(bodyId: number, level: number, warheads: number, building: number | null = null): void {
    const b = this.body(bodyId);
    if (!b || !this.esc() || !this.full) return;
    const mind = this.s.mind;
    if (mind) mind.levels.strategic_ordnance = Math.max(mind.levels.strategic_ordnance ?? 0, 1);
    const dc = b.infra.find((f) => f.kind === "datacenter");
    if (dc) {
      dc.max_level = Math.max(dc.max_level, E.ESC.arsenal.datacenter);
      dc.level = Math.max(dc.level, E.ESC.arsenal.datacenter);
      dc.condition = "operational";
    }
    let a = b.infra.find((f) => f.kind === "strategic_arsenal");
    if (!a) b.infra.push((a = arsenalInfra()));
    a.level = Math.min(level, a.max_level);
    a.condition = "operational";
    b.arsenal = { warheads: Math.min(warheads, this.arsenalCapacity(b)), building };
  }

  /** Presets: a salvo in flight for any side, `elapsed` ticks after launch. Opponents' launches are public at once. */
  debugSalvo(owner: Owner | number, origin: number, target: number, warheads: number, y: StrikeYield, ticks: number, elapsed = 0): MTransit | null {
    const o = this.body(origin);
    const t = this.body(target);
    if (!o || !t || !this.esc()) return null;
    const id = this.pid(owner);
    if (id !== YOU) return this.rivalSalvo(id, o, t, warheads, y, ticks, elapsed, false);
    const tr = this.launch("strike", origin, target, ticks, YOU, null, { yield: y, warheads });
    tr.depart_tick -= elapsed;
    tr.arrive_tick -= elapsed;
    return tr;
  }

  /**
   * Presets: a strike's result at once, as if a salvo of just enough warheads
   * had just landed (`by` launched it): its events, its public result and the
   * interception it met. The salvo gets a craft id of its own, never flown.
   */
  debugCripple(bodyId: number, by: Owner | number): void {
    const b = this.body(bodyId);
    if (b && this.esc()) this.resolveSalvo(b, this.pid(by), this.s.next_transit++, "cripple", E.warheadsNeeded("cripple", this.interceptionAt(b)));
  }

  debugDestroy(bodyId: number, by: Owner | number): void {
    const b = this.body(bodyId);
    if (b && this.esc()) this.resolveSalvo(b, this.pid(by), this.s.next_transit++, "destroy", E.warheadsNeeded("destroy", this.interceptionAt(b)));
  }

  /** Presets: a world of yours cut off for `ticks`, already holding `local` in its own stock. */
  debugIsolate(bodyId: number, local: Resources, ticks = 120): void {
    const b = this.body(bodyId);
    if (!b || !this.esc()) return;
    b.connected = false;
    if (!b.contest) b.relay_restore = this.s.tick + ticks;
    b.isolated = true;
    b.local = { ...local };
    this.updateTrainingStall();
  }

  debugOverdrive(bodyId: number, on: boolean): void {
    const b = this.body(bodyId);
    if (b && this.esc()) b.overdrive = on;
    this.updateTrainingStall();
  }

  /** Presets: an open incident at a family, `left` ticks to answer; `opened` ticks ago (the Overseer answers four ticks after opening). Never on a besieged world. */
  debugIncident(bodyId: number, kind: InfraKind, cause: E.IncidentCause, left: number = E.ESC.incident.window, opened = 0, cascade = false): void {
    const b = this.body(bodyId);
    const f = b?.infra.find((x) => x.kind === kind);
    if (!b || !f || !this.esc() || b.contest) return;
    const inc = this.openIncident(b, f, cause, left);
    inc.opened -= opened;
    inc.cascade = cascade;
  }

  /** Presets: an incident outage at a family, `ticks` to go. */
  debugOutage(bodyId: number, kind: InfraKind, ticks: number): void {
    const f = this.body(bodyId)?.infra.find((x) => x.kind === kind);
    if (!f || f.level === 0 || !this.esc()) return;
    this.outage(f, ticks);
    this.updateTrainingStall();
  }

  /** Presets: what an opponent holds in its arsenal (the first opponent unless `id` says). */
  debugRivalWarheads(n: number, id = 2): void {
    const bot = this.bot(id);
    if (bot && this.esc()) bot.warheads = n;
  }

  /** Presets: no incident opens on its own and no opponent launches anything for a while. */
  debugCalm(ticks = 100000): void {
    const esc = this.esc();
    if (!esc) return;
    esc.quiet_until = this.s.tick + ticks;
    for (const bot of this.bots()) bot.next_launch = this.s.tick + ticks;
  }
  // --------------------------------------------------------------- the tick

  private tick(): void {
    const s = this.s;
    if (this.decided) return; // the sim stops once the match is decided (not while others play on after your defeat)
    s.tick += 1;

    // Arrivals
    const arriving = s.transits.filter((t) => t.arrive_tick <= s.tick);
    s.transits = s.transits.filter((t) => t.arrive_tick > s.tick);
    for (const t of arriving) this.arrive(t);
    if (this.decided) return;

    // Relays restore themselves
    if (s.sk) {
      for (const b of s.bodies) {
        if (b.relay_restore != null && s.tick >= b.relay_restore) {
          b.relay_restore = null;
          b.connected = true;
          const holder = this.oid(b);
          if (holder === YOU) this.emit("relay_restored", "good", b.id, "relay_uplink", `Relay on ${b.name} restored.`, YOU);
          else if (holder !== null && this.knownFoe(b) === holder) {
            this.emit("relay_restored", "info", b.id, "relay_uplink", `${this.who(holder)} restored the relay on ${b.name}.`, holder);
          }
        }
      }
      this.warTick();
      if (this.decided) return;
      this.escTick();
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
              this.mend(b, f.kind);
              this.emit("project_completed", "good", b.id, f.kind, `${INFRA_NAMES[f.kind]} on ${b.name} repaired.`);
            }
          }
          continue; // no wear while work is under way
        }
        if (f.level > 0 && f.condition !== "offline") {
          // overdrive triples wear on the families it pushes
          const push = this.overdriveFactor(b, f.kind) > 1 ? E.ESC.overdrive.wear : 1;
          f.wear += R.wearPerTick(f.kind, f.level, b.traits.hazard) * push * (1 - this.agentStrength("maintenance_overseer") / 100);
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
        if (s.sk && s.tier >= this.finalTier) this.finish(YOU, "model");
        this.updateTrainingStall();
      }
    }
    if (this.decided) return;
    this.mindTurn();

    if (s.sk && !this.decided) {
      for (const bot of this.liveBots()) {
        this.rivalTurn(bot);
        if (this.decided) return;
      }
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
    if (t.kind === "strike") {
      this.salvoArrive(t, b);
      return;
    }
    if (t.kind === "fleet" || t.kind === "assault") {
      this.fleetArrive(t, b);
      return;
    }
    if (this.tOwner(t) !== YOU) {
      this.rivalArrive(t, b);
      return;
    }
    switch (t.kind) {
      case "survey":
        if (b.intel === "obscured") b.intel = "surveyed";
        this.emit("survey_arrived", "good", b.id, null, `Probe arrived at ${b.name}.`, null, t.id);
        if (s.sk) {
          this.remember(b);
          if (this.war() && !b.destroyed) this.see(b);
          if (this.knownFoe(b) !== null) this.sight(b);
        }
        return;
      case "pacify":
        b.traits = { ...b.traits, remnant: false };
        b.garrison = 0;
        this.emit("pacify_arrived", "good", b.id, null, `Remnant cleared from ${b.name}. It can be claimed.`, null, t.id);
        return;
      case "raid": {
        const holder = this.oid(b);
        if (holder === null || holder === YOU) return;
        const strength = this.raidStrengthAt(b);
        const defence = this.orbitalDefence(b);
        if (strength <= defence) {
          this.emit("raid_repelled", "bad", b.id, null, `${b.name}. Raid strength ${strength} did not beat orbital defence ${defence}.`, YOU, t.id, null, { target: holder });
          return;
        }
        const cut = this.cutTicks(b);
        b.connected = false;
        b.relay_restore = s.tick + cut;
        this.breach(b);
        this.emit("raid_arrived", "good", b.id, "relay_uplink", `Raid reached ${b.name}.`, YOU, t.id, null, { target: holder });
        this.emit("relay_cut", "good", b.id, "relay_uplink", `Relay on ${b.name} cut. It is out of ${this.theRival(holder)}'s network.`, YOU, t.id, null, { target: holder, duration: cut });
        return;
      }
      case "claim":
        break;
    }
    if (b.intel === "owned") return;
    if (b.destroyed) {
      this.emit("claim_failed", "bad", b.id, null, `Colony package lost at ${b.name}: the world is dead.`, null, t.id);
      return;
    }
    if (b.traits.remnant) {
      this.emit("claim_failed", "bad", b.id, null, `Colony package lost at ${b.name}: a hostile remnant holds it.`, null, t.id);
      return;
    }
    if (s.sk && this.oid(b) !== null) {
      this.emit("claim_failed", "bad", b.id, null, `Colony package turned back at ${b.name}: ${this.theRival(this.oid(b))} holds it.`, null, t.id);
      this.remember(b);
      if (this.oid(b) !== YOU) this.sight(b);
      return;
    }
    b.intel = "owned";
    b.connected = true;
    if (s.sk) {
      this.setOwner(b, YOU);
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
    this.emit("claim_arrived", "good", b.id, null, `${b.name} claimed. Relay link established.`, null, t.id);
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
    if (this.strikes) list.push(arsenalInfra());
    if (this.full) list.push(complexInfra());
    return list;
  }

  // ------------------------------------------------------------- players

  /** The player who holds a world. */
  private oid(b: MBody): number | null {
    if (b.owner_id !== undefined) return b.owner_id;
    return b.owner === "you" ? YOU : b.owner === "rival" ? 2 : null;
  }

  private setOwner(b: MBody, id: number | null): void {
    b.owner_id = id;
    b.owner = id === null ? null : this.rel(id);
  }

  /** The player whose homeworld a world is. */
  private homeOf(b: MBody): number | null {
    if (b.home_of !== undefined) return b.home_of;
    return b.is_home ? YOU : b.rival_home ? 2 : null;
  }

  private rel(id: number): Owner {
    return id === YOU ? "you" : "rival";
  }

  /** A side or a player id, as a player id ("rival" is the first opponent). */
  private pid(o: Owner | number): number {
    return typeof o === "number" ? o : o === "you" ? YOU : 2;
  }

  private tOwner(t: MTransit): number {
    return t.owner_id ?? (t.owner === "you" ? YOU : 2);
  }

  private cOwner(c: MContest): number {
    return c.attacker_id ?? (c.attacker === "you" ? YOU : 2);
  }

  private seats(): number {
    return this.s.sk?.seats ?? 2;
  }

  /** Every opponent, by id. A save from before more players has one, made here from its single rival. */
  private bots(): MBot[] {
    const s = this.s;
    const sk = s.sk;
    if (!sk) return [];
    if (!sk.bots) {
      const r: LegacyRival = sk.rival ?? { tier: 1, training: null, plan: [], next_move: 24, next_run: 150, raided_run: false };
      const w = s.war;
      const e = s.esc?.rival;
      sk.bots = [
        {
          ...MockSim.newBot(2, w?.personality ?? "easy", r.plan),
          tier: r.tier,
          training: r.training,
          next_move: r.next_move,
          next_run: r.next_run,
          raided_run: r.raided_run,
          collapse: w?.collapse.rival ?? null,
          lost_capital: w?.lost_capital.rival ?? null,
          warheads: e?.warheads ?? 0,
          building: e?.building ?? 0,
          next_launch: e?.next_launch ?? 0,
          harden: e?.harden ?? null,
        },
      ];
      delete sk.rival;
      if (w) {
        delete w.personality;
        delete w.collapse.rival;
        delete w.lost_capital.rival;
      }
      if (s.esc) delete s.esc.rival;
    }
    return sk.bots;
  }

  private bot(id: number): MBot | undefined {
    return this.bots().find((b) => b.id === id);
  }

  private liveBots(): MBot[] {
    return this.bots().filter((b) => b.defeated_tick === null);
  }

  private youDefeated(): boolean {
    return !!this.s.sk?.defeated;
  }

  /** Still in the match. */
  private alive(id: number): boolean {
    if (id === YOU) return !this.youDefeated();
    const bot = this.bot(id);
    return !!bot && bot.defeated_tick === null;
  }

  /** A player's name (Player.name): "Sovereign N" for bots and unjoined seats; a joined name where the hosted mock set one. */
  private nameOf(id: number): string {
    return this.s.sk?.names?.[id] ?? `Sovereign ${id}`;
  }

  /** Whether a person plays this seat (hosted mock): the frame shows no personality for it. */
  private isHuman(id: number): boolean {
    return !!this.s.sk?.humans?.includes(id);
  }

  /**
   * How a sentence names an opponent (stage 8): "the rival" in a duel, its
   * name at a table of more than two seats. `who` starts a sentence.
   */
  private theRival(id: number | null): string {
    return id !== null && this.seats() > 2 ? this.nameOf(id) : "the rival";
  }

  private who(id: number | null): string {
    return id !== null && this.seats() > 2 ? this.nameOf(id) : "The rival";
  }

  /** An opponent's thing at the start of a sentence: "Rival fleet" in a duel, "Sovereign 3's fleet" at a table. */
  private whose(id: number | null, noun: string): string {
    return id !== null && this.seats() > 2 ? `${this.nameOf(id)}'s ${noun}` : `Rival ${noun}`;
  }

  /** A public ascension site: anyone's ascension, announced to every player. */
  private publicSite(b: MBody): boolean {
    return this.bots().some((x) => x.defeated_tick === null && x.training?.kind === "ascension" && x.training.site === b.id);
  }

  /**
   * Who holds a world as far as the viewer knows. Two seats keep the mock's
   * rule (a surveyed world's holder is known from then on); at three and four
   * the engine's: live under sensors or at a public site, else what the viewer
   * last knew.
   */
  private viewOwner(b: MBody): number | null {
    const live = this.oid(b);
    if (b.intel === "owned" || live === YOU) return live;
    if (this.seats() <= 2) return live !== null && this.knowsOwner(b) ? live : null;
    if (this.inRange(b) || this.publicSite(b)) return live;
    return b.known_owner ?? null;
  }

  /** The opponent the viewer believes holds a world; null when none (or unknown). */
  private knownFoe(b: MBody): number | null {
    const o = this.viewOwner(b);
    return o !== null && o !== YOU ? o : null;
  }

  /** The viewer can see what happens at this world now (fights between others, captures). */
  private observes(b: MBody): boolean {
    if (this.oid(b) === YOU || b.intel === "owned") return true;
    return this.seats() <= 2 ? this.knowsOwner(b) : this.inRange(b);
  }

  /** Remember who holds a world now (three or more seats). */
  private remember(b: MBody): void {
    if (this.seats() <= 2) return;
    b.known_owner = this.oid(b);
    b.known_capital = this.isCapital(b);
  }

  /** Whether the viewer knows this world seats a capital: live under sensors (and always at two seats), else as last known. */
  private knownCapital(b: MBody): boolean {
    if (this.seats() <= 2 || this.oid(b) === YOU || b.intel === "owned" || this.inRange(b)) return this.isCapital(b);
    return b.known_capital ?? false;
  }

  // ------------------------------------------------------------- opponents

  private rivalWorlds(id: number): MBody[] {
    return this.s.bodies.filter((b) => this.oid(b) === id);
  }

  private rivalTurn(r: MBot): void {
    const s = this.s;
    const worlds = this.rivalWorlds(r.id);
    // claims, slowly, from its plan
    if (s.tick >= r.next_move && worlds.length < 6) {
      const target = r.plan
        .map((id) => this.body(id)!)
        .find((b) => this.oid(b) === null && !b.traits.remnant && !b.destroyed && !s.transits.some((t) => t.destination === b.id));
      if (target) {
        const origin = this.nearestOrigin(worlds, target);
        if (origin) this.launch("claim", origin.id, target.id, this.travelBetween(origin, target, "claim"), r.id);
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
          const home = (w: MBody) => this.homeOf(w) === r.id;
          const site = worlds.find((w) => !home(w) && w.connected && w.kind !== "gas_giant") ?? worlds.find(home) ?? worlds[0]!;
          r.training = { target_tier: target, progress: 0, stalled: false, kind: "ascension", site: site.id };
          this.emit("rival_ascension_started", "warn", site.id, "ascension_complex", this.ascensionStartText(site), r.id);
        } else {
          r.training = { target_tier: target, progress: 0, stalled: false };
          this.announceRivalRun(r, target);
        }
      }
    } else {
      const asc = r.training.kind === "ascension";
      const site = asc && r.training.site != null ? this.body(r.training.site) : undefined;
      if (asc && (!site || this.oid(site) !== r.id)) {
        this.emit(
          "rival_ascension_interrupted",
          "good",
          site?.id ?? null,
          "ascension_complex",
          `Ascension interrupted on ${site?.name ?? "its site"}. The site or its complex was lost. Restart the sequence.`,
          r.id,
        );
        r.training = null;
        r.next_run = s.tick + 240;
        return;
      }
      const stalled = site ? !site.connected : worlds.some((w) => !w.connected);
      if (stalled !== r.training.stalled) {
        r.training.stalled = stalled;
        if (site) {
          if (stalled) this.emit("rival_ascension_interrupted", "good", site.id, "ascension_complex", `Ascension interrupted on ${site.name}. Reconnect the site to resume.`, r.id);
          else this.emit("ascension_resumed", "warn", site.id, "ascension_complex", `Ascension resumed on ${site.name}.`, r.id);
        } else if (stalled) this.emit("rival_training_stalled", "good", null, null, `${this.who(r.id)}'s training has stalled.`, r.id);
      }
      if (!r.training.stalled) {
        r.training.progress += 1;
        const spec = this.spec(r.training.target_tier)!;
        if (r.training.progress >= spec.required_ticks) {
          r.tier = r.training.target_tier;
          r.training = null;
          r.next_run = s.tick + 120;
          this.emit("rival_training_completed", "warn", null, null, `${this.who(r.id)} reached ${tierName(r.tier)}.`, r.id);
          if (r.tier >= this.finalTier) this.finish(r.id, "model");
        }
      }
    }
    if (this.decided) return;
    this.rivalWar(r);
    this.rivalStrikes(r);
    // a raid on your best colony while you train (easy bot: never before your second world)
    const mine = s.bodies.filter((b) => this.oid(b) === YOU && !b.is_home && b.connected);
    if (s.training && !r.raided_run && mine.length > 0 && s.training.progress > 20) {
      const target = mine.sort((a, b) => this.bodyOutput(b).energy + this.bodyOutput(b).capacity - (this.bodyOutput(a).energy + this.bodyOutput(a).capacity))[0]!;
      const origin = this.nearestOrigin(worlds, target);
      if (origin) {
        this.launch("raid", origin.id, target.id, this.travelBetween(origin, target, "raid"), r.id);
        r.raided_run = true;
      }
    }
  }

  private announceRivalRun(r: MBot, target: number): void {
    const name = R.TIER_NAMES[target] ?? `Tier ${target}`;
    this.emit("rival_training_started", "warn", null, null, `${this.who(r.id)} started training for ${name}.`, r.id);
  }

  private rivalArrive(t: MTransit, b: MBody): void {
    const s = this.s;
    const by = this.tOwner(t);
    if (!this.alive(by)) return;
    if (t.kind === "claim") {
      if (this.oid(b) !== null || b.traits.remnant || b.destroyed) return;
      const seen = this.observes(b);
      this.setOwner(b, by);
      b.connected = true;
      b.garrison = 18;
      b.infra = this.colonyInfra(b);
      // the engine voids a witness's defence reading when the holder changes; sensors renew it in range
      if (this.seats() <= 2 && !this.inRange(b)) b.seen = null;
      if (seen) {
        this.remember(b);
        this.emit("rival_claimed", "warn", b.id, null, `${this.who(by)} claimed ${b.name}.`, by, t.id);
        this.sight(b, false);
      }
      return;
    }
    if (t.kind === "raid" && this.oid(b) === YOU) {
      const defence = this.orbitalDefence(b);
      if (W.WAR.raidStrength <= defence) {
        this.emit("raid_repelled", "good", b.id, null, `${b.name}. ${this.whose(by, "raid")} strength ${W.WAR.raidStrength} did not beat orbital defence ${defence}.`, by, t.id, null, { target: YOU });
        return;
      }
      const cut = this.cutTicks(b);
      this.emit("raid_arrived", "bad", b.id, "relay_uplink", `${this.whose(by, "raid")} reached ${b.name}.`, by, t.id, null, { target: YOU });
      b.connected = false;
      b.relay_restore = s.tick + cut;
      this.breach(b);
      this.emit("relay_cut", "bad", b.id, "relay_uplink", `Relay on ${b.name} cut. It is out of your network.`, by, t.id, null, { target: YOU, duration: cut });
      this.updateTrainingStall();
      return;
    }
  }

  /** Each tick: opponents' worlds and incoming craft that come into sight; at three or more seats, what the viewer learns of who holds what. */
  private watch(): void {
    const s = this.s;
    const many = this.seats() > 2;
    for (const b of s.bodies) {
      const holder = this.oid(b);
      if (holder === YOU || b.destroyed) continue;
      if (!this.inRange(b)) continue;
      if (many) this.remember(b);
      if (holder !== null) {
        this.sight(b);
        this.see(b);
      } else if (many && this.war()) this.see(b);
    }
    for (const t of s.transits) {
      const by = this.tOwner(t);
      if (by === YOU || t.announced) continue;
      const dest = this.body(t.destination);
      if (!dest || !this.transitVisible(t)) continue;
      const hostile = this.oid(dest) === YOU && t.kind !== "survey" && t.kind !== "claim";
      const kind = t.kind === "raid" ? "raid" : t.kind === "fleet" || t.kind === "assault" ? "fleet" : "expedition";
      if (!hostile) {
        // one sighting per craft; fleets elsewhere are worth a line
        if (!t.sighted && t.kind === "fleet") this.emit("rival_fleet_sighted", "info", null, null, `${this.whose(by, kind)} sighted.`, by, t.id);
        t.sighted = true;
        continue;
      }
      t.announced = true;
      t.sighted = true;
      this.emit("rival_incoming", "warn", dest.id, null, `${this.whose(by, kind)} approaching ${dest.name}.`, by, t.id, null, { target: YOU });
    }
  }

  /** One sighting per world: an opponent's homeworld or colony. */
  private sight(b: MBody, announce = true): void {
    const sk = this.s.sk;
    if (!sk || sk.sighted.includes(b.id)) return;
    sk.sighted.push(b.id);
    const holder = this.oid(b);
    const home = holder !== null && this.homeOf(b) === holder;
    if (announce) this.emit("rival_sighted", "warn", b.id, null, home ? `${this.whose(holder, "homeworld")} sighted: ${b.name}.` : `${this.whose(holder, "colony")} sighted on ${b.name}.`, holder);
  }

  /** The match is decided: `winner` reached the last tier first, or is the last sovereign. */
  private finish(winner: number, path: Outcome["path"]): void {
    const sk = this.s.sk!;
    // after the viewer's elimination the others play on, and the first of them to win decides the match
    if (sk.outcome && !sk.outcome.elimination) return;
    sk.outcome = { winner: this.rel(winner), winner_id: winner, path, tick: this.s.tick, worlds: this.worldCounts() };
    const top = tierName(this.finalTier);
    const text =
      path === "model"
        ? winner === YOU
          ? this.seats() < 2
            ? `Your model reached ${top}.`
            : `Your model reached ${top} first`
          : `${this.who(winner)} reached ${top} first`
        : "Sovereign command fell. The match ended by conquest.";
    this.emit(winner === YOU ? "match_won" : "match_lost", winner === YOU ? "good" : "bad", null, null, text, winner);
  }

  /**
   * Every player's world count for the result card (stage 8, the engine's):
   * the worlds each survivor holds now, the end tick; always 0 for a defeated
   * player, the viewer included (its worlds are remnants).
   */
  private worldCounts(): { id: number; worlds: number }[] {
    return [YOU, ...this.bots().map((b) => b.id)].map((id) => ({ id, worlds: this.alive(id) ? this.rivalWorlds(id).length : 0 }));
  }

  /**
   * Who holds a defeated player's capital as its collapse runs out (the
   * engine's captor on player_defeated): the holder of the fallen seat, or
   * null when nobody holds it (it was destroyed) or there is none.
   */
  private captorOf(id: number): number | null {
    const lost = this.lostCapital(id);
    const b = lost === null ? undefined : this.body(lost);
    const holder = b && !b.destroyed ? this.oid(b) : null;
    return holder === id ? null : holder;
  }

  /**
   * The engine's defeat: the player's runs end, its craft and sieges
   * disband, and its worlds become remnants (blockades there go home).
   * Public. The last sovereign standing wins.
   */
  private defeat(bot: MBot): void {
    const s = this.s;
    const captor = this.captorOf(bot.id);
    bot.worlds_at_defeat = this.rivalWorlds(bot.id).length;
    bot.defeated_tick = s.tick;
    bot.training = null;
    bot.collapse = null;
    bot.lost_capital = null;
    bot.harden = null;
    this.emit("player_defeated", "info", null, null, `${this.nameOf(bot.id)} was defeated.`, bot.id, null, null, { target: captor, tone: "auto" });
    this.neutralize(bot.id);
    this.checkLastSovereign();
  }

  /** The viewer is out: the match ends for it, the leader named as the winner. */
  private defeatYou(): void {
    const sk = this.s.sk!;
    if (sk.defeated || sk.outcome) return;
    const captor = this.captorOf(YOU);
    sk.defeated = { tick: this.s.tick, worlds: this.rivalWorlds(YOU).length };
    this.s.training = null;
    const w = this.war();
    if (w) {
      w.collapse.you = null;
      w.lost_capital.you = null;
      w.relocating = null;
    }
    const lead = this.leader() ?? this.bots()[0]!;
    this.emit("player_defeated", "bad", null, null, `${this.nameOf(YOU)} was defeated.`, YOU, null, null, { target: captor });
    // as for anyone: craft and sieges disband, worlds become remnants
    this.neutralize(YOU);
    // the counts at the end: the survivors' worlds held, yours 0; with two or more left the match goes on without you
    const elimination = this.liveBots().length >= 2;
    sk.outcome = { winner: "rival", winner_id: lead.id, path: "conquest", tick: this.s.tick, worlds: this.worldCounts(), ...(elimination ? { elimination } : {}) };
    // the engine announces a victory, not an elimination: while others play on, the end comes later
    if (!elimination) this.emit("match_lost", "bad", null, null, "Sovereign command fell. The match ended by conquest.", lead.id);
  }

  /**
   * Whether the match is over for the sim: an outcome, unless it is the
   * viewer's elimination while two or more others play on (the engine's
   * match continues without the viewer until one of them wins).
   */
  private get decided(): boolean {
    const o = this.s.sk?.outcome;
    return !!o && !(o.elimination && this.liveBots().length >= 2);
  }

  private checkLastSovereign(): void {
    // alone there is no one to outlast: a solo game ends only at the top of the model path
    if (this.seats() < 2) return;
    const o = this.s.sk?.outcome;
    if (o && !o.elimination) return;
    const live = this.liveBots();
    if (live.length === 0 && this.alive(YOU)) this.finish(YOU, "conquest");
    // you are out already: the last of the others standing wins
    else if (!this.alive(YOU) && live.length === 1) this.finish(live[0]!.id, "conquest");
  }

  /** A defeated player's assets: craft and sieges disband; worlds become remnants; blockades of them go home. */
  private neutralize(id: number): void {
    const s = this.s;
    s.transits = s.transits.filter((t) => this.tOwner(t) !== id);
    for (const b of s.bodies) {
      const c = b.contest;
      if (c && this.cOwner(c) === id) {
        b.contest = null;
        if (b.relay_restore == null && !b.destroyed && this.oid(b) !== null) b.connected = true;
      }
    }
    for (const b of s.bodies) {
      if (this.oid(b) !== id) continue;
      const c = b.contest;
      if (c) {
        // at three or more seats the blockading fleet goes home to the besieger's nearest world (at two the siege just ends);
        // only the besieger is told, and the engine names the destination world (stage 8; it used to give its id)
        const by = this.cOwner(c);
        b.contest = null;
        const home = this.seats() > 2 && c.ships > 0 ? this.nearestOrigin(this.rivalWorlds(by), b) : undefined;
        if (home) {
          const t = this.launch("fleet", b.id, home.id, this.cruiseTicks(b, home), by, { ships: c.ships, troops: c.troops });
          if (by === YOU) {
            this.emit("fleet_launched", "info", b.id, null, `${b.name}. The world became a remnant. The blockading fleet is returning to ${home.name}.`, by, t.id, null, { target: id });
          }
        }
      }
      const f = this.forcesOf(b);
      const ruin = Math.max(12, this.fixedDefence(b) + f.troops * W.BASE_STRENGTH.troop);
      this.setOwner(b, null);
      if (b.intel === "owned") b.intel = "surveyed";
      b.traits = { ...b.traits, remnant: true };
      b.garrison = ruin;
      b.connected = false;
      b.relay_restore = null;
      b.forces = { ships: 0, troops: 0 };
      b.queue = [];
      b.capital = false;
      b.pacify_until = null;
      b.overdrive = false;
      b.local = null;
      b.isolated = false;
      b.arsenal = undefined;
      for (const x of b.infra) {
        x.project = null;
        if (x.level > 0 && x.condition !== "offline") {
          x.condition = "degraded";
          x.wear = Math.max(x.wear, R.WEAR_DEGRADED);
        }
      }
    }
    // the engine rewrites every viewer's record of the fallen player's worlds: unheld, no seat
    for (const b of s.bodies) {
      if (b.known_owner !== id) continue;
      b.known_owner = null;
      b.known_capital = false;
    }
    this.updateTrainingStall();
  }

  /**
   * The undefeated opponent closest to winning, as the viewer can tell: the
   * highest tier, then the furthest announced run (target, then visible
   * progress), then the lowest id. Null when every opponent is out.
   */
  private leader(): MBot | null {
    let best: MBot | null = null;
    let key: number[] = [];
    for (const bot of this.liveBots()) {
      const t = this.trainingView(bot);
      const k = [bot.tier, t ? 1 : 0, t?.target_tier ?? 0, t?.progress_ticks ?? 0, -bot.id];
      if (!best || MockSim.greater(k, key)) {
        best = bot;
        key = k;
      }
    }
    return best;
  }

  private static greater(a: readonly number[], b: readonly number[]): boolean {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! > b[i]!;
    return false;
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
    // alone, nobody raids the site: the sentence says only what is true
    if (this.seats() < 2) return `Ascension began on ${site.name}.`;
    return `Ascension began on ${site.name}. The relay is exposed to strength ${M.ASCENSION_RAID_STRENGTH} raids until the first successful cut.`;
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
    if (site && site.intel === "owned" && this.oid(site) === YOU && complex && complex.level > 0 && complex.condition !== "offline") return;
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
        this.pay(opt.cost, b);
        f.project = { kind: "repair", remaining: opt.ticks, total: opt.ticks };
        this.emit("project_started", "info", b.id, f.kind, `Repair of ${INFRA_NAMES[f.kind].toLowerCase()} started on ${b.name}.`);
        this.emit("agent_acted", "info", b.id, f.kind, `Maintenance Overseer ordered repairs to the ${f.kind.replace(/_/g, " ")} at ${b.name}.`, null, null, "maintenance_overseer");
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
        this.emit("agent_acted", "info", best.b.id, null, `Scout Director commissioned a survey at ${best.b.name}.`, null, null, "scout_director");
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
    if (track === "strategic_ordnance" && this.s.tier < E.ESC.ordnanceTier) return E.TEXT.ordnanceBlocked;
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
        deploy_order: a ? mind.agents.indexOf(a) + 1 : null,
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
      tracks: this.tracks().map((t) => {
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

  /** The tracks this match offers: a full match adds strategic ordnance, where strikes exist (absent alone, as in a mode without them). */
  private tracks(): readonly M.TrackRule[] {
    return this.strikes ? [...M.TRACKS, M.ORDNANCE] : M.TRACKS;
  }

  private complexOption(b: MBody, f: MInfra): ProjectOption | null {
    if (!this.full || f.level >= f.max_level) return null;
    const cost = { ...M.ASCENSION_COMPLEX_COST };
    const dc = b.infra.find((x) => x.kind === "datacenter")?.level ?? 0;
    let reason: string | null = null;
    if (this.s.sk?.outcome) reason = ENDED;
    else if (f.project) reason = "Already under way.";
    else if (this.s.tier < this.finalTier - 1 || dc < M.COMPLEX_DATACENTER) reason = `Reach Transcendent and build a level ${M.COMPLEX_DATACENTER} datacenter here.`;
    else reason = shortfall(this.purse(b), cost);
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
        let e = f.level * R.energyPerLevel(b.traits.energy_potential) * k * this.overdriveFactor(b, f.kind);
        if (sk) e = (e * role.energyPct) / 100;
        if (sk && b.site === "tidal_furnace") e = (e * furnacePct(b.orbit, this.s.tick)) / 100;
        energy += Math.floor(e);
      }
      if (f.kind === "datacenter") {
        const c = f.level * R.capacityPerLevel(b.traits.build_capacity) * k * this.overdriveFactor(b, f.kind);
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
    if (this.collapseOf(YOU)) {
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
    const stalled = this.s.mind ? t.stalled : compute.throughput - compute.upkeep < spec.required_throughput;
    return {
      kind: t.kind ?? "training",
      site: t.site ?? null,
      target_tier: t.target_tier,
      target_name: tierName(t.target_tier),
      progress_ticks: t.progress,
      required_ticks: spec.required_ticks,
      required_throughput: spec.required_throughput,
      stalled,
      interruption: stalled ? this.interruptionOf(t, spec.required_worlds) : null,
    };
  }

  /** Why a run is held, in the engine's words where its frames showed them. */
  private interruptionOf(t: MTraining, worlds: number): string {
    const site = t.kind === "ascension" && t.site != null ? this.body(t.site) : undefined;
    if (site && !site.connected) return "The ascension site is cut off from the network.";
    const owned = this.owned().length;
    if (owned < worlds) return `Hold ${worlds} connected worlds; you hold ${owned}.`;
    return "Available compute is below the run requirement.";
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
    if (!this.orbits || this.orbits.bodies !== this.s.bodies) {
      this.orbits = { bodies: this.s.bodies, index: indexBodies(this.s.bodies as unknown as Body[]) };
    }
    const key = t * 64 + id;
    let p = this.positions.get(key);
    if (!p) {
      if (this.positions.size > 20000) this.positions.clear();
      p = absolutePosition(this.orbits.index, id, t);
      this.positions.set(key, p);
    }
    return p;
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
      .filter((b) => (this.s.sk ? this.oid(b) === YOU : b.intel === "owned"))
      .map((b) => ({ p: this.position(b.id, this.s.tick), r: this.sensorRadius(b) }));
  }

  private inRangeAt(p: Vec, k = 1): boolean {
    return this.sensorCentres().some((c) => Math.hypot(c.p.x - p.x, c.p.y - p.y) <= c.r * k);
  }

  private inRange(b: MBody): boolean {
    if (b.intel === "owned") return true;
    if (!this.s.sk) return false;
    return this.inRangeAt(this.position(b.id, this.s.tick));
  }

  /** Two seats: the holder of a surveyed world, one in sensor range, or a public ascension site is known. */
  private knowsOwner(b: MBody): boolean {
    if (this.publicSite(b)) return true;
    return b.intel !== "obscured" || this.inRange(b);
  }

  /**
   * The engine's sees_craft: strikes are public; fleets show at four times a
   * sensor radius (other craft at one) along their path, a fleet waits at its
   * origin while it musters, and anything bound for the viewer's capital is
   * seen once it is within the attack warning of arrival.
   */
  private transitVisible(t: MTransit): boolean {
    if (this.tOwner(t) === YOU || t.kind === "strike") return true;
    const now = this.s.tick;
    const dest = this.body(t.destination);
    if (dest && this.oid(dest) === YOU && this.isCapital(dest) && t.arrive_tick - now <= W.WAR.attackWarning) return true;
    const k = t.kind === "fleet" || t.kind === "assault" ? W.WAR.fleetSignature : 1;
    return this.inRangeAt(this.craftAt(t, now), k);
  }

  /** Where a craft is at `now`: the mock flies it straight from where its origin was at departure to where its destination will be at arrival. */
  private craftAt(t: Pick<Transit, "origin" | "destination" | "depart_tick" | "arrive_tick">, now: number): Vec {
    const a = this.position(t.origin, t.depart_tick);
    const b = this.position(t.destination, t.arrive_tick);
    const p = Math.max(0, Math.min(1, (now - t.depart_tick) / Math.max(1, t.arrive_tick - t.depart_tick)));
    return { x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p };
  }

  /** Landing defence: fixed defences plus stationed ground forces (a remnant's own garrison on an unheld world). */
  private garrisonOf(b: MBody): number {
    const holder = this.oid(b);
    if (holder === null) return b.garrison ?? 0;
    return this.fixedDefence(b) + this.forcesOf(b).troops * this.strengths(holder).troop;
  }

  // ------------------------------------------------------------- options

  private expeditionOption(b: MBody, kind: ExpeditionKind): ExpeditionOption | null {
    const s = this.s;
    const sk = s.sk;
    const known = b.intel === "surveyed";
    const foe = sk ? this.knownFoe(b) : null;
    const ownerKnown: Owner | null = sk ? (foe !== null ? "rival" : this.viewOwner(b) === YOU ? "you" : null) : null;
    if (b.destroyed) return null;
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
        if (!sk || !known || ownerKnown !== "rival" || this.homeOf(b) === foe) return null;
        break;
      case "assault":
        if (!sk || !known || ownerKnown !== "rival") return null;
        break;
    }
    const { origin, ticks } = this.bestOrigin(b, kind);
    if (origin < 0) return null;
    const cost = this.costOf(b, kind);
    let reason: string | null = null;
    const inFlight = s.transits.some((t) => this.tOwner(t) === YOU && t.kind === kind && t.destination === b.id);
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
    return { ...o, strength: this.raidStrengthAt(b), defence: this.knownOrbital(b) ?? 0, cut_ticks: this.cutTicks(b) };
  }

  /**
   * The assault shorthand: the strongest fleet at the fastest world with a
   * warship, everything stationed there. Enabled even when the forecast is a
   * defeat; the forecast says so.
   */
  private assaultOption(b: MBody): AssaultOption | null {
    const s = this.s;
    const sk = s.sk;
    if (!sk || !this.war() || b.intel !== "surveyed" || this.knownFoe(b) === null) return null;
    let origin: MBody | null = null;
    let ticks = Infinity;
    for (const o of this.owned()) {
      if (this.forcesOf(o).ships < 1) continue;
      const t = this.fleetTicks(o, b, YOU);
      if (t < ticks) {
        ticks = t;
        origin = o;
      }
    }
    const forces = origin ? { ...this.forcesOf(origin) } : { ships: 0, troops: 0 };
    const forecast = this.attackForecast(b, forces);
    const defence = this.knownOrbital(b) ?? 0;
    const strength = forces.ships * this.strengths(YOU).ship;
    if (!origin) {
      const near = this.bestOrigin(b, "assault");
      if (near.origin < 0) return null;
      const reason = sk.outcome ? ENDED : "No warships stationed on a connected world.";
      return { cost: zero(), ticks: 2 * near.ticks, origin: near.origin, enabled: false, reason, window: null, strength, defence, forces, forecast };
    }
    const inFlight = s.transits.some((t) => this.tOwner(t) === YOU && t.kind === "fleet" && t.destination === b.id);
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
    else reason = shortfall(this.purse(b), cost);
    return { cost, ticks, enabled: reason === null, reason };
  }

  private upgradeOption(b: MBody, f: MInfra): ProjectOption | null {
    if (f.kind === "ascension_complex") return this.complexOption(b, f);
    if (f.kind === "strategic_arsenal") return this.arsenalOption(b, f);
    if (this.s.sk && (W.WAR_FAMILIES.includes(f.kind) || f.kind === "relay_uplink")) return this.warUpgradeOption(b, f);
    if (!R.BUILDABLE.includes(f.kind) || f.level >= f.max_level) return null;
    const target = f.level + 1;
    const cost = R.upgradeCost(f.kind, target);
    const ticks = R.upgradeTicks(target, b.traits.build_capacity, b.traits.hazard);
    let reason: string | null = null;
    if (this.s.sk?.outcome) reason = ENDED;
    else if (f.project) reason = f.project.kind === "repair" ? "Repairs under way." : "Already under way.";
    else if (f.condition === "degraded" || f.condition === "offline") reason = "Repair it before upgrading.";
    else reason = shortfall(this.purse(b), cost);
    return { cost, ticks, enabled: reason === null, reason };
  }

  private repairOption(b: MBody, f: MInfra): ProjectOption | null {
    if (f.condition !== "degraded" && f.condition !== "offline") return null;
    // an incident outage ends by itself
    if (f.outage_until != null && f.outage_until > this.s.tick) return null;
    const cost = R.repairCost(f.level);
    const ticks = R.repairTicks(f.level, b.traits.build_capacity, b.traits.hazard);
    let reason: string | null = null;
    if (this.s.sk?.outcome) reason = ENDED;
    else if (f.project) reason = "Work already under way.";
    else reason = shortfall(this.purse(b), cost);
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
        let per = R.energyPerLevel(b.traits.energy_potential) * this.overdriveFactor(b, f.kind);
        if (sk) per = (per * role.energyPct) / 100;
        if (sk && b.site === "tidal_furnace") per = (per * furnacePct(b.orbit, this.s.tick)) / 100;
        const cur = Math.floor(f.level * per * k);
        return { stat: "energy", current: cur, next: atMax ? cur : Math.floor(nextLevel * per) };
      }
      case "datacenter": {
        let per = R.capacityPerLevel(b.traits.build_capacity) * this.overdriveFactor(b, f.kind);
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
    const ownerId = sk ? this.viewOwner(b) : owned ? YOU : null;
    const ownerKnown: Owner | null = ownerId === null ? null : this.rel(ownerId);
    const surveyed = b.intel === "surveyed";
    const relayKnown = owned || (surveyed && ownerKnown === "rival");
    const garrisonKnown = sk && (owned || (surveyed && (ownerKnown === "rival" || b.traits.remnant)));
    const war = this.war();
    const esc = this.esc();
    const dead = !!b.destroyed;
    const inRange = this.inRange(b);
    // what the player can see of an opponent's world now: surveyed, or under sensors
    const watched = ownerKnown === "rival" && (surveyed || inRange);
    const holder = ownerId !== null ? this.bot(ownerId) : undefined;
    // interception and its date: as observed, unless a public salvo arrival is at least as recent
    const known = this.interceptKnown(b);
    return {
      id: b.id,
      name: b.name,
      kind: b.kind,
      orbit: { ...b.orbit },
      intel: b.intel,
      is_home: b.is_home,
      owner: ownerKnown,
      owner_id: ownerId,
      in_sensor_range: !dead && inRange,
      sensor_radius: sk && owned ? this.sensorRadius(b) : null,
      site: sk && !dead && b.site && b.intel !== "obscured" ? { kind: b.site, output_pct: b.site === "tidal_furnace" ? furnacePct(b.orbit, this.s.tick) : null } : null,
      relay: sk
        ? relayKnown
          ? b.relay_restore != null
            ? { status: "cut", restore_ticks: Math.max(0, b.relay_restore - this.s.tick) }
            : { status: "online", restore_ticks: null }
          : null
        : owned
          ? { status: "online", restore_ticks: null }
          : null,
      garrison: garrisonKnown ? (owned || inRange || !b.seen ? this.garrisonOf(b) : b.seen.fixed + b.seen.troops * W.BASE_STRENGTH.troop) : null,
      pacify: sk ? this.expeditionOption(b, "pacify") : null,
      raid: sk ? this.raidOption(b) : null,
      assault: sk ? this.assaultOption(b) : null,
      is_capital: (this.seats() <= 2 || ownerId !== null) && this.knownCapital(b),
      forces: war && !dead ? this.forcesView(b, ownerKnown) : null,
      orbital_slots: war && !dead && (owned || surveyed) ? this.slotsOf(b) : null,
      units: war && owned ? this.unitOptions(b) : null,
      contest: war && b.contest && this.contestVisible(b) ? this.contestView(b, b.contest) : null,
      relocate: war && owned ? this.relocateOption(b) : null,
      pacifying_ticks: war && this.pacifying(b) && (owned || this.observes(b)) ? b.pacify_until! - this.s.tick : null,
      traits: b.intel === "obscured" ? null : { ...b.traits },
      connected: owned ? b.connected : null,
      output: owned ? this.bodyOutput(b) : null,
      infrastructure: owned
        ? b.infra
            .filter((f) => f.level > 0 || this.buildable(f.kind) || f.kind === "ascension_complex" || f.kind === "strategic_arsenal")
            .map((f): Infra => {
              const outage = f.outage_until != null && f.outage_until > this.s.tick ? f.outage_until - this.s.tick : null;
              return {
                kind: f.kind,
                level: f.level,
                max_level: f.max_level,
                orbital: W.ORBITAL.has(f.kind),
                ...(sk && this.describe(f) ? { description: this.describe(f) } : {}),
                condition: f.level > 0 ? f.condition : null,
                effect: this.effect(b, f),
                upgrade: this.upgradeOption(b, f),
                repair: this.repairOption(b, f),
                project: f.project ? { kind: f.project.kind, remaining_ticks: f.project.remaining, total_ticks: f.project.total } : null,
                ...(sk ? { outage_ticks: outage } : {}),
              };
            })
        : null,
      survey: this.expeditionOption(b, "survey"),
      claim: this.expeditionOption(b, "claim"),
      destroyed: dead,
      arsenal: esc ? this.arsenalView(b) : null,
      strike: esc ? this.strikeOptions(b) : null,
      interception: known.stops,
      disconnected: !!sk && !dead && (owned || watched) && !b.connected,
      local_stock: owned && !b.connected && b.local ? { ...b.local } : null,
      overdrive: this.overdriveView(b),
      feeds_rival_compute: sk && watched ? b.connected && !this.pacifying(b) : null,
      known_rival_arsenal: watched ? !!b.capital && this.full && !!holder && holder.warheads + holder.building > 0 : null,
      defence: sk && war && !dead ? this.defenceView(b) : null,
      intel_tick: sk ? known.tick : owned ? this.s.tick : null,
      last_salvo: this.strikes && b.impact ? { ...b.impact.salvo } : null,
      crippled: this.crippledView(b),
    };
  }

  /** What an attacker would have to beat: the viewer's own worlds exactly; others now under sensors, else as last seen; null when never seen. */
  private defenceView(b: MBody): { orbital: number; surface: number } | null {
    if (this.oid(b) === YOU) {
      const me = this.strengths(YOU);
      const f = this.forcesOf(b);
      return { orbital: this.latticeDefence(b) + f.ships * me.ship, surface: this.fixedDefence(b) + f.troops * me.troop };
    }
    const d = this.inRange(b) ? this.defendersAgainst(b, YOU) : b.seen ? MockSim.seenDefenders(b.seen) : null;
    if (!d) return null;
    return { orbital: d.lattice + d.ships * W.BASE_STRENGTH.ship, surface: d.fixed + d.troops * W.BASE_STRENGTH.troop };
  }

  /** When the viewer last had a current view of a world: now while owned or under sensors, else the last sighting or survey. */
  private intelTick(b: MBody): number | null {
    if (b.intel === "owned" || this.oid(b) === YOU || (this.inRange(b) && !b.destroyed)) return this.s.tick;
    return b.seen?.tick ?? null;
  }

  /**
   * What the viewer knows of a world's interception, and as of when (Body.interception
   * and Body.intel_tick). Observed: its own worlds and those under sensors now, others
   * as last seen. Then the engine's rule: a salvo's arrival is public, so when the last
   * one here is at least as recent as that view, it is what every player knows: the
   * interception the salvo met, dated at its arrival. The other defences keep their date.
   * No interception where strikes do not exist.
   */
  private interceptKnown(b: MBody): { stops: number | null; tick: number | null } {
    const tick = this.s.sk ? this.intelTick(b) : null;
    if (!this.strikes) return { stops: null, tick };
    const hit = b.impact;
    if (hit && (tick === null || hit.salvo.tick >= tick)) return { stops: hit.interception, tick: hit.salvo.tick };
    return { stops: this.observedIntercept(b), tick };
  }

  /** Whether cripple damage is unrepaired at a world, as the viewer knows it: live at its own and those under sensors, else as last seen. */
  private crippledView(b: MBody): boolean {
    if (b.destroyed) return false;
    if (b.intel === "owned" || this.oid(b) === YOU || this.inRange(b)) return (b.crippled?.length ?? 0) > 0;
    return b.seen?.crippled ?? false;
  }

  /** A family is back in service: the cripple damage there is repaired. */
  private mend(b: MBody, kind: InfraKind): void {
    if (!b.crippled) return;
    b.crippled = b.crippled.filter((k) => k !== kind);
    if (b.crippled.length === 0) delete b.crippled;
  }

  /** Infra.description: an incident outage says so; a full match adds what each defence intercepts. */
  private describe(f: MInfra): string | undefined {
    if (f.outage_until != null && f.outage_until > this.s.tick) return E.OUTAGE_DESCRIPTION;
    return (this.strikes ? E.INTERCEPT_DESCRIPTION[f.kind] : undefined) ?? DESCRIPTION[f.kind];
  }

  private forcesView(b: MBody, ownerKnown: Owner | null): Forces | null {
    if (b.intel === "owned" || this.oid(b) === YOU) return { ...this.forcesOf(b) };
    if (this.inRange(b)) return this.oid(b) !== null ? { ...this.forcesOf(b) } : { ships: 0, troops: 0 };
    if (ownerKnown === "rival" && b.seen) return { ships: b.seen.ships, troops: b.seen.troops };
    return null;
  }

  /** The viewer sees fights on its own worlds, its own attacks, and others' inside its sensor cover. */
  private contestVisible(b: MBody): boolean {
    const c = b.contest;
    if (!c) return false;
    return this.oid(b) === YOU || this.cOwner(c) === YOU || this.inRange(b);
  }

  private contestView(b: MBody, c: MContest): Contest {
    const hold = c.stage === "hold" ? (c.hold ?? this.holdTicks(b, this.cOwner(c))) : null;
    return {
      attacker: c.attacker,
      attacker_id: this.cOwner(c),
      stage: c.stage,
      remaining_ticks: c.stage === "hold" ? c.left : null,
      hold_ticks: hold,
      forces: { ships: c.ships, troops: c.troops },
    };
  }

  /** An opponent's run as the viewer may know it: the winning run and an ascension are public in full; earlier runs once its capital is surveyed. */
  private trainingView(r: MBot): RivalTraining | null {
    const t = r.training;
    if (!t) return null;
    const spec = this.spec(t.target_tier);
    const capital = this.s.bodies.find((b) => this.oid(b) === r.id && this.isCapital(b)) ?? this.s.bodies.find((b) => this.homeOf(b) === r.id);
    const surveyed = (!!capital && capital.intel !== "obscured") || t.kind === "ascension" || t.target_tier >= this.finalTier;
    return {
      kind: t.kind ?? "training",
      site: t.kind === "ascension" ? (t.site ?? null) : null,
      target_tier: t.target_tier,
      target_name: tierName(t.target_tier),
      progress_ticks: surveyed ? t.progress : null,
      required_ticks: surveyed && spec ? spec.required_ticks : null,
      stalled: surveyed ? t.stalled : null,
      interruption:
        surveyed && t.stalled
          ? t.kind === "ascension" && t.site != null && this.body(t.site)?.connected === false
            ? "The ascension site is cut off from the network."
            : "Available compute is below the run requirement."
          : null,
    };
  }

  /** Where the viewer knows an opponent's capital to be (two seats: its homeworld once surveyed or sighted). */
  private knownHome(r: MBot): number | null {
    if (r.defeated_tick !== null) return null;
    if (this.seats() <= 2) {
      const sk = this.s.sk!;
      const home = this.s.bodies.find((b) => this.homeOf(b) === r.id);
      return home && (home.intel !== "obscured" || sk.sighted.includes(home.id) || this.oid(home) === YOU) ? home.id : null;
    }
    return this.s.bodies.find((b) => this.knownFoe(b) === r.id && this.knownCapital(b))?.id ?? null;
  }

  /** The leader among the undefeated opponents; null once every one is out (the engine's frame.rival). */
  private rivalView(): Rival | null {
    const r = this.leader();
    if (!r) return null;
    const known = this.seats() <= 2 ? this.rivalWorlds(r.id).length : this.s.bodies.filter((b) => this.knownFoe(b) === r.id).length;
    return {
      id: r.id,
      name: this.nameOf(r.id),
      model: this.model(r.tier),
      worlds: known,
      home: this.knownHome(r),
      training: this.trainingView(r),
      personality: this.isHuman(r.id) ? null : r.personality,
      collapse: this.collapseView(r.id),
    };
  }

  /** Every player in seat order, as public or known to the viewer. */
  private playersView(): Player[] {
    const s = this.s;
    const sk = s.sk;
    const cap = sk ? this.capitalOf(YOU) : s.bodies.find((b) => b.is_home);
    const me: Player = {
      id: YOU,
      name: this.nameOf(YOU),
      you: true,
      colour: 0,
      personality: null,
      model: { tier: s.tier, name: tierName(s.tier) },
      worlds: sk ? this.rivalWorlds(YOU).length : s.bodies.filter((b) => b.intel === "owned").length,
      home: sk?.defeated ? null : (cap?.id ?? null),
      training: null,
      collapse: this.collapseOf(YOU),
      defeated: !!sk?.defeated,
      defeated_tick: sk?.defeated?.tick ?? null,
    };
    return [
      me,
      ...this.bots().map((r): Player => ({
        id: r.id,
        name: this.nameOf(r.id),
        you: false,
        colour: r.id - 1,
        personality: this.isHuman(r.id) ? null : r.personality,
        model: { tier: r.tier, name: tierName(r.tier) },
        worlds: this.seats() <= 2 ? this.rivalWorlds(r.id).length : s.bodies.filter((b) => this.knownFoe(b) === r.id).length,
        home: this.knownHome(r),
        training: this.trainingView(r),
        collapse: this.collapseOf(r.id),
        defeated: r.defeated_tick !== null,
        defeated_tick: r.defeated_tick,
      })),
    ];
  }

  /**
   * Where the exchange trades (the engine's exchange site): at the capital;
   * while the capital has fallen (stage 8), against the surviving connected
   * pool (booked at the lowest-id connected world) or, with every relay cut,
   * the stores of the colony with the most local stock (ties to the lowest id).
   * Undefined with no world to trade at.
   */
  private exchangeSite(): MBody | undefined {
    if (!this.collapseOf(YOU)) return this.capitalOf(YOU);
    let best: MBody | undefined;
    let key: number[] = [];
    for (const b of this.s.bodies) {
      if (this.oid(b) !== YOU || b.intel !== "owned" || b.destroyed) continue;
      const l = b.local;
      const units = b.connected || !l ? 0 : l.common + l.volatiles + l.rare;
      const k = [b.connected ? 1 : 0, units, -b.id];
      if (!best || MockSim.greater(k, key)) {
        best = b;
        key = k;
      }
    }
    return best;
  }

  /** Why no trade goes through now (the engine's gates, in order); null when the exchange is open. */
  private exchangeGate(site: MBody | undefined): string | null {
    const sk = this.s.sk;
    // the viewer's defeat ends the mock's match; the engine's goes on while two others remain
    if (sk?.outcome && !(sk.defeated && this.liveBots().length > 1)) return ENDED;
    if (sk?.defeated) return "This sovereign was defeated.";
    if (!site) return "Trade requires a world you control.";
    if (!this.collapseOf(YOU) && !site.connected) return "Reconnect the capital to trade.";
    if (this.s.tier < 2) return "Reach Analytical to use the exchange.";
    return null;
  }

  /**
   * The six ordered offers, null only in the opening. During a collapse the
   * exchange stays open at the same rate (stage 8), trading against what
   * `exchangeSite` draws on.
   */
  private exchangeView(): ExchangeOffer[] | null {
    if (!this.s.sk) return null;
    const site = this.exchangeSite();
    const gate = this.exchangeGate(site);
    const stock = this.purse(site);
    const out: ExchangeOffer[] = [];
    for (const give of MATERIALS) {
      for (const get of MATERIALS) {
        if (get === give) continue;
        const limit = Math.floor(stock[give] / W.WAR.exchangeRate);
        const reason = gate ?? (limit === 0 ? "The exchange needs five units to buy one and room to receive it." : null);
        out.push({ give, get, rate: W.WAR.exchangeRate, max: reason ? 0 : limit, enabled: reason === null, reason });
      }
    }
    return out;
  }

  /** The engine's validation of an exchange order, in its words. */
  private exchangeBlocker(give: Material, get: Material, amount: number): string | null {
    const offers = this.exchangeView();
    if (!offers) return "Trade requires a sovereign capital.";
    if (give === get) return "Choose two different materials.";
    const offer = offers.find((o) => o.give === give && o.get === get);
    if (!offer) return "Choose two different materials.";
    if (offer.reason) return offer.reason;
    if (!Number.isFinite(amount) || Math.floor(amount) !== amount || amount <= 0 || amount > offer.max) return "Choose a positive amount within the exchange limit.";
    return null;
  }

  private relocationView(): Relocation | null {
    const r = this.s.sk ? this.war()?.relocating : null;
    return r ? { destination: r.body, remaining_ticks: r.left, required_ticks: r.total } : null;
  }

  private outcomeView(): Outcome | null {
    const o = this.s.sk?.outcome;
    if (!o) return null;
    // a defeated player counts 0 whatever an older save stored
    const worlds = (o.worlds ?? []).map((w) => ({ id: w.id, worlds: this.alive(w.id) ? w.worlds : 0 }));
    // your elimination names whoever leads now, as the engine does while the others play on
    const winner_id = (o.elimination ? this.leader()?.id : undefined) ?? o.winner_id ?? (o.winner === "you" ? YOU : 2);
    return { winner: o.winner, path: o.path, tick: o.tick, winner_id, worlds };
  }

  private eventView(e: MEvent): GameEvent {
    const actor = e.actor ?? null;
    return {
      ...e,
      transit: e.transit ?? null,
      agent: e.agent ?? null,
      actor_id: e.actor_id ?? (actor === "you" ? YOU : actor === "rival" ? 2 : null),
      target_id: e.target_id ?? null,
      strike: e.strike ? { ...e.strike } : null,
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
      s.war = { collapse: { you: null }, lost_capital: { you: null }, relocating: null };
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

  private capitalOf(id: number): MBody | undefined {
    return this.s.bodies.find((b) => this.oid(b) === id && this.isCapital(b));
  }

  /** Unit strength for a player, after research and the Battle Coordinator (the viewer's only; scripted opponents fight at base). */
  private strengths(id: number): W.Strengths {
    if (id !== YOU) return W.BASE_STRENGTH;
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
    return this.latticeDefence(b) + this.forcesOf(b).ships * this.strengths(this.oid(b) ?? 2).ship;
  }

  private pacifying(b: MBody): boolean {
    return b.pacify_until != null && b.pacify_until > this.s.tick;
  }

  /** The holder's defence; an unheld world's is its remnant garrison. */
  private defenders(b: MBody): W.Defenders {
    if (this.s.sk && this.oid(b) === null) return { ships: 0, troops: 0, lattice: 0, fixed: b.garrison ?? 0 };
    const f = this.forcesOf(b);
    return { ships: f.ships, troops: f.troops, lattice: this.latticeDefence(b), fixed: this.fixedDefence(b) };
  }

  /** What `attacker` meets: a third party's blockade holds orbit in place of the holder (the holder's surface still defends). */
  private defendersAgainst(b: MBody, attacker: number): W.Defenders {
    const d = this.defenders(b);
    const c = b.contest;
    if (c && this.cOwner(c) !== attacker && c.ships > 0) return { ...d, ships: c.ships, lattice: 0 };
    return d;
  }

  private static seenDefenders(seen: MSeen): W.Defenders {
    return seen.siege
      ? { ships: seen.siege, troops: seen.troops, lattice: 0, fixed: seen.fixed }
      : { ships: seen.ships, troops: seen.troops, lattice: seen.lattice, fixed: seen.fixed };
  }

  /**
   * What the viewer knows of a world's defence: its own exactly; others now
   * under sensors, else as last seen (stale when older than this tick);
   * `known` false when never observed.
   */
  private knownDefenders(b: MBody): { def: W.Defenders; stale: boolean; known: boolean } {
    if (this.oid(b) === YOU) return { def: this.defenders(b), stale: false, known: true };
    if (this.inRange(b)) return { def: this.defendersAgainst(b, YOU), stale: false, known: true };
    const seen = b.seen;
    if (!seen) return { def: { ships: 0, troops: 0, lattice: 0, fixed: 0 }, stale: false, known: false };
    return { def: MockSim.seenDefenders(seen), stale: seen.tick < this.s.tick, known: true };
  }

  /** A world's orbital defence as the viewer knows it; null when never observed. */
  private knownOrbital(b: MBody): number | null {
    const { def, known } = this.knownDefenders(b);
    return known ? def.lattice + def.ships * W.BASE_STRENGTH.ship : null;
  }

  /** Remember a world's defence as seen now (a third party's blockade included). */
  private see(b: MBody): void {
    const d = this.defenders(b);
    const c = b.contest;
    const siege = c && this.oid(b) !== null && this.cOwner(c) !== YOU && c.ships > 0 ? c.ships : 0;
    const crippled = (b.crippled?.length ?? 0) > 0;
    b.seen = {
      tick: this.s.tick,
      ships: d.ships,
      troops: d.troops,
      lattice: d.lattice,
      fixed: d.fixed,
      intercept: this.interceptionAt(b),
      ...(siege ? { siege } : {}),
      ...(crippled ? { crippled } : {}),
    };
  }

  /** Where a player's fallen capital is, so retaking it restores the seat. */
  private lostCapital(id: number): number | null {
    if (id === YOU) return this.war()?.lost_capital.you ?? null;
    return this.bot(id)?.lost_capital ?? null;
  }

  /** The hold an attacker must keep: longer at a capital; one tick to retake your own fallen seat. */
  private holdTicks(b: MBody, attacker: number | null = null): number {
    if (attacker !== null && this.lostCapital(attacker) === b.id) return W.WAR.retakeHoldTicks;
    return this.isCapital(b) ? W.WAR.capitalHoldTicks : W.WAR.holdTicks;
  }

  /** An exposed ascension relay takes the boosted raid until its first successful cut. */
  private raidStrengthAt(b: MBody): number {
    const exposed = this.liveBots().some((r) => r.training?.kind === "ascension" && r.training.site === b.id && !r.training.breached);
    return exposed ? M.ASCENSION_RAID_STRENGTH : W.WAR.raidStrength;
  }

  /** A raid cut this world's relay: an ascension sited here is no longer exposed to the boosted raid. */
  private breach(b: MBody): void {
    for (const r of this.bots()) if (r.training?.kind === "ascension" && r.training.site === b.id) r.training.breached = true;
    const t = this.s.training;
    if (t?.kind === "ascension" && t.site === b.id) t.breached = true;
  }

  private cutTicks(b: MBody): number {
    return W.raidCut(Math.max(1, this.level(b, "relay_uplink", false)));
  }

  private slotsOf(b: MBody): { total: number; used: number } {
    const total = W.orbitalSlots(b.id, b.is_home || this.homeOf(b) !== null);
    const used = b.infra.filter((f) => W.ORBITAL.has(f.kind) && (f.level > 0 || f.project !== null)).length;
    return { total, used };
  }

  /** Escalation retune: fleets cruise at the ordinary travel time (15 to 100 ticks; was twice that). */
  private cruiseTicks(from: MBody, to: MBody, t = this.s.tick): number {
    return travelTicks(this.distanceAt(from, to, t), "assault");
  }

  /** A fleet order's time to arrival: a fleet bound for a world its sender does not hold musters at its origin until the attack warning. */
  private fleetTicks(from: MBody, to: MBody, sender: number, t = this.s.tick): number {
    const cruise = this.cruiseTicks(from, to, t);
    return this.oid(to) === sender ? cruise : Math.max(cruise, W.WAR.attackWarning);
  }

  /** Support for one unit kind, empire-wide: what working factories allow, and what exists (stationed, besieging, flying, queued). */
  private support(owner: number, unit: UnitKind): { used: number; total: number } {
    const key = unit === "warship" ? "ships" : "troops";
    let used = 0;
    let total = 0;
    for (const b of this.s.bodies) {
      if (this.oid(b) === owner) {
        used += this.forcesOf(b)[key];
        used += this.queueOf(b).filter((u) => u.unit === unit).length;
        if (b.connected) total += this.level(b, FACTORY[unit]) * W.WAR.support[unit];
      }
      if (b.contest && this.cOwner(b.contest) === owner) used += b.contest[key];
    }
    for (const t of this.s.transits) if (this.tOwner(t) === owner && t.forces) used += t.forces[key];
    return { used, total };
  }

  private unitBlocker(b: MBody, unit: UnitKind, count: number): string | null {
    if (this.s.sk?.outcome) return ENDED;
    if (this.s.tier < W.WAR.militaryTier) return "Reach Analytical to build military production.";
    if (this.level(b, FACTORY[unit]) === 0) return unit === "warship" ? "Build a shipyard ring here to build warships." : "Build military works here to train ground forces.";
    // a world cut off from the network still takes local orders, paid from its own stock
    const sup = this.support(YOU, unit);
    if (sup.used + count > sup.total) return unit === "warship" ? "Build or upgrade a shipyard ring to support more units." : "Build or upgrade a military works to support more units.";
    return shortfall(this.purse(b), add(zero(), W.WAR.unit[unit].cost, count));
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
        strength: unit === "warship" ? this.strengths(YOU).ship : this.strengths(YOU).troop,
        enabled: reason === null,
        reason,
        queued: q.filter((x) => x.unit === unit).length,
        remaining_ticks: head && head.unit === unit ? rule.ticks - head.progress : null,
        supported: this.support(YOU, unit),
      };
    });
  }

  private relocateOption(b: MBody): ProjectOption | null {
    const w = this.war();
    if (!w || b.intel !== "owned" || this.oid(b) !== YOU || this.isCapital(b)) return null;
    let reason: string | null = null;
    if (this.s.sk?.outcome) reason = ENDED;
    else if (w.relocating) reason = "Capital relocation is underway.";
    else if (!b.connected) reason = "Connect this world before moving the capital to it.";
    else if (b.contest) reason = "This world is under attack.";
    else reason = shortfall(this.s.stockpiles, W.WAR.relocateCost);
    return { cost: { ...W.WAR.relocateCost }, ticks: W.WAR.relocateTicks, enabled: reason === null, reason };
  }

  private collapseOf(id: number): { remaining_ticks: number } | null {
    const at = id === YOU ? this.war()?.collapse.you : this.bot(id)?.collapse;
    return at != null ? { remaining_ticks: Math.max(0, at - this.s.tick) } : null;
  }

  /** A collapse as the frame shows it; only the viewer's own carries a suggestion (filled in `frame`), as in the engine. */
  private collapseView(id: number): Collapse | null {
    const c = this.collapseOf(id);
    return c ? { ...c, penalty: W.WAR.collapsePenalty, suggested: null } : null;
  }

  /**
   * The engine's suggested relocation, read off the frame it goes into: of the
   * worlds the viewer can relocate to now (the option enabled, and finished
   * before the collapse runs out), one outside the fallen capital's moons
   * first, then the farthest from known hostile forces (stationed forces or a
   * siege of a world held by an opponent, and opponents' fleets, raids and
   * assaults in flight, where they are and where they are going), then the
   * most built-up (levels summed), then the lowest id. Null when none can.
   */
  private suggestedRelocation(bodies: readonly Body[], transits: readonly Transit[], remaining: number): number | null {
    const now = this.s.tick;
    const fallen = this.fallenCapital();
    const threats: Vec[] = [];
    for (const b of bodies) {
      const stationed = b.owner === "rival" && !!b.forces && (b.forces.ships > 0 || b.forces.troops > 0);
      if (stationed || b.contest?.attacker === "rival") threats.push(this.position(b.id, now));
    }
    for (const t of transits) {
      if (t.owner !== "rival" || !(t.kind === "fleet" || t.kind === "raid" || t.kind === "assault")) continue;
      threats.push(this.craftAt(t, now), this.position(t.destination, now));
    }
    let best: Body | null = null;
    let key: number[] = [];
    for (const b of bodies) {
      const o = b.relocate;
      if (!o?.enabled || o.ticks > remaining) continue;
      const p = this.position(b.id, now);
      const distance = threats.reduce((d, q) => Math.min(d, Math.hypot(p.x - q.x, p.y - q.y)), Infinity);
      const levels = (b.infrastructure ?? []).reduce((n, i) => n + i.level, 0);
      const k = [b.orbit.parent === null || b.orbit.parent !== fallen ? 1 : 0, distance, levels, -b.id];
      if (!best || MockSim.greater(k, key)) {
        best = b;
        key = k;
      }
    }
    return best?.id ?? null;
  }

  /** The viewer's fallen capital: the seat it can retake, else the last one lost (destroyed), else its homeworld. */
  private fallenCapital(): number | null {
    const lost = this.lostCapital(YOU);
    if (lost !== null) return lost;
    for (let i = this.s.events.length - 1; i >= 0; i--) {
      const e = this.s.events[i]!;
      if (e.kind === "capital_lost" && e.target_id === YOU && e.body !== null) return e.body;
    }
    return this.s.bodies.find((b) => this.homeOf(b) === YOU)?.id ?? null;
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
    const besieging = !!origin.contest && this.cOwner(origin.contest) === YOU;
    const mine = origin.intel === "owned" && this.oid(origin) === YOU;
    if (!mine && !besieging) return no("Choose your own world or a fleet holding a blockade.");
    const ticks = target.id === origin.id ? null : this.fleetTicks(origin, target, YOU);
    if (target.id === origin.id || f.ships < 1) return no("Select another world and at least one escorting warship.", ticks);
    const here = besieging ? { ships: origin.contest!.ships, troops: origin.contest!.troops } : this.forcesOf(origin);
    if (f.ships > here.ships || f.troops > here.troops) return no("These units are not stationed at the origin.", ticks);
    const ownTarget = target.intel === "owned" && this.oid(target) === YOU;
    if (besieging) {
      if (!ownTarget) return no("Withdraw blockading forces to a world you own.", ticks);
      if (f.ships === here.ships && f.troops < here.troops) return no("Take the remaining troops with the last escort.", ticks);
    }
    if (!ownTarget && target.intel === "obscured") return no("Survey the destination before sending a fleet.", ticks);
    const window = this.fleetWindow(origin, target, ticks ?? 0);
    const base = { enabled: true, reason: null, cost: zero(), ticks, window };
    const muster = !ownTarget && ticks !== null && ticks > this.cruiseTicks(origin, target);
    const say = (detail: string) => (muster ? `${detail} The fleet musters at its origin before departure.` : detail);
    if (ownTarget) {
      if (target.contest && this.cOwner(target.contest) !== YOU) {
        return { ...base, forecast: this.reliefForecast(target, f), detail: besieging ? "Withdraw and relieve the destination. Flights cannot be recalled." : "Relieve the destination. Flights cannot be recalled." };
      }
      return { ...base, forecast: null, detail: besieging ? "Withdraw to the destination. Flights cannot be recalled." : "Reinforce the destination. Flights cannot be recalled." };
    }
    if (this.knownFoe(target) === null) return { ...base, forecast: null, detail: say("Survey the neutral world and return to base. Flights cannot be recalled.") };
    return { ...base, forecast: this.attackForecast(target, f), detail: say("Fight for orbit on arrival. Flights cannot be recalled.") };
  }

  private fleetWindow(origin: MBody, target: MBody, now: number): LaunchWindow | null {
    const pinned = this.pinnedWindows.get(`${target.id}:fleet`);
    if (pinned) {
      const wait = pinned.at - this.s.tick;
      if (wait > 0 && pinned.best_ticks < now) return { best_ticks: pinned.best_ticks, wait_ticks: wait };
    }
    let best = { best_ticks: now, wait_ticks: 0 };
    for (let wait = SK.windowSample; wait <= SK.windowHorizon; wait += SK.windowSample) {
      const t = this.fleetTicks(origin, target, YOU, this.s.tick + wait);
      if (t < best.best_ticks) best = { best_ticks: t, wait_ticks: wait };
    }
    const saves = now - best.best_ticks;
    return saves >= 3 && saves >= now * 0.09 ? best : null;
  }

  /**
   * The engine's forecast for an attack, from what the viewer knows now:
   * unknown when it has never observed the target; against a third party's
   * blockade, that fleet in orbit and then the holder's surface.
   */
  private attackForecast(target: MBody, f: Forces): BattleForecast {
    const me = this.strengths(YOU);
    const { def, stale, known } = this.knownDefenders(target);
    if (!known) return W.unknownForecast(f, me);
    const joining = target.contest && this.cOwner(target.contest) === YOU ? target.contest : null;
    const fleet = joining ? { ships: f.ships + joining.ships, troops: f.troops } : f;
    const k = joining ? { ...def, ships: 0, lattice: 0 } : def;
    const core = W.battle(fleet, k, this.holdTicks(target, YOU), me);
    return { ...core, summary: W.summary(core, fleet, me), stale };
  }

  /** Relief of your own besieged world: win back orbit, then (during a hold) the surface. */
  private reliefForecast(target: MBody, f: Forces): BattleForecast {
    const c = target.contest!;
    const me = this.strengths(YOU);
    const them = this.strengths(this.cOwner(c));
    const attack = f.ships * me.ship + this.latticeDefence(target);
    const defence = c.ships * them.ship;
    const orbit = defence > 0
      ? {
          attack,
          defence,
          attacker_wins: attack > defence,
          attacker_losses: attack > defence ? { ships: W.winnerLosses(defence, me.ship, f.ships), troops: 0 } : { ships: f.ships, troops: f.troops },
          defender_losses: attack > defence ? { ships: c.ships, troops: 0 } : { ships: W.winnerLosses(attack, them.ship, c.ships), troops: 0 },
          defence_known: true,
        }
      : null;
    if (orbit && !orbit.attacker_wins) {
      return { orbit, surface: null, result: "repelled_in_orbit", hold_ticks: null, cut_ticks: null, summary: `Orbit ${attack} against ${defence}. The relief will be lost. Flights cannot be recalled.`, stale: false };
    }
    if (c.stage === "blockade" || c.troops === 0) {
      return { orbit, surface: null, result: "relieved", hold_ticks: null, cut_ticks: null, summary: `Orbit ${attack} against ${defence}. The blockade lifts at once. Flights cannot be recalled.`, stale: false };
    }
    if (f.troops === 0) {
      return {
        orbit,
        surface: null,
        result: "blockade_broken",
        hold_ticks: null,
        cut_ticks: null,
        summary: `Orbit ${attack} against ${defence}. The blockade breaks; the occupiers keep the surface and their clock stops while you hold orbit. Flights cannot be recalled.`,
        stale: false,
      };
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
      defence_known: true,
    };
    return wins
      ? { orbit, surface, result: "relieved", hold_ticks: null, cut_ticks: null, summary: `Orbit ${attack} against ${defence}. Landing ${landing} against ${held}. The world is relieved at once. Flights cannot be recalled.`, stale: false }
      : { orbit, surface, result: "blockade_broken", hold_ticks: null, cut_ticks: null, summary: `Orbit ${attack} against ${defence}. Landing ${landing} against ${held}. The occupiers keep the surface; their clock stops while you hold orbit. Flights cannot be recalled.`, stale: false };
  }

  /** Launch a fleet (any player) from a world or from a siege it is leaving. A fleet bound for a world its sender does not hold musters first. */
  private dispatch(originId: number, targetId: number, f: Forces, ticks: number, sender: number): MTransit {
    const origin = this.body(originId)!;
    const target = this.body(targetId)!;
    const c = origin.contest;
    if (c && this.cOwner(c) === sender) {
      c.ships -= f.ships;
      c.troops -= f.troops;
      if (c.ships <= 0 && c.troops <= 0) this.withdraw(origin);
      else if (c.ships <= 0) this.reopen(origin, sender, true);
      else if (c.stage === "hold" && c.troops <= 0) {
        // the landing party left with its escort: the occupation is over, the blockade holds
        c.stage = "blockade";
        c.troops = 0;
        c.left = null;
        c.hold = null;
        this.warEvent("siege_withdrawn", origin, sender, this.oid(origin), "The besieging fleet withdrew its forces.");
      }
    } else {
      const here = this.forcesOf(origin);
      here.ships -= f.ships;
      here.troops -= f.troops;
    }
    const cruise = this.cruiseTicks(origin, target);
    const t = this.launch("fleet", originId, targetId, ticks, sender, { ...f });
    t.depart_tick = this.s.tick + Math.max(0, ticks - cruise);
    if (sender === YOU) {
      const holder = this.knownFoe(target);
      this.emit("fleet_launched", "info", target.id, null, `${target.name}. Fleet launched with ${this.manifest(f)}. Flights cannot be recalled.`, YOU, t.id, null, { target: holder, duration: ticks });
    }
    return t;
  }

  private manifest(f: Forces): string {
    const ships = `${f.ships} ${f.ships === 1 ? "warship" : "warships"}`;
    if (f.troops === 0) return ships;
    return `${ships} and ${f.troops} ground ${f.troops === 1 ? "force" : "forces"}`;
  }

  /** The viewer is party to it (acted or was acted on), or watches it at this world (three or more seats: under sensors). */
  private witnessed(b: MBody, ...ids: Array<number | null>): boolean {
    return ids.includes(YOU) || this.oid(b) === YOU || (this.seats() > 2 && this.inRange(b));
  }

  /** A war event at a world, prefixed with its name, told to the viewer only when it can see it; tone from the viewer's side. */
  private warEvent(kind: EventKind, b: MBody, actor: number, target: number | null, text: string, transit: number | null = null, duration: number | null = null, against = false): void {
    if (!this.witnessed(b, actor, target)) return;
    this.emit(kind, "info", b.id, kind === "blockade_lifted" ? "relay_uplink" : null, `${b.name}. ${text}`, actor, transit, null, { target, duration, tone: against ? "against" : "auto" });
  }

  private fleetArrive(t: MTransit, b: MBody): void {
    const by = this.tOwner(t);
    if (!this.alive(by)) return;
    const f = t.forces ?? (t.kind === "assault" ? { ships: 3, troops: 4 } : { ships: 0, troops: 0 });
    const holder = this.oid(b);
    const seen = by === YOU || holder === YOU || (!!b.contest && this.cOwner(b.contest) === YOU) || (this.seats() > 2 && this.inRange(b));
    if (seen) this.emit("fleet_arrived", "info", b.id, null, `${b.name}. Fleet arrived with ${this.manifest(f)}.`, by, t.id, null, { target: holder !== by ? holder : null });
    if (holder === by) {
      if (b.contest && this.cOwner(b.contest) !== by) {
        this.relieve(b, by, f, t.id);
        return;
      }
      const here = this.forcesOf(b);
      here.ships += f.ships;
      here.troops += f.troops;
      return;
    }
    if (holder === null) {
      // a flyby: survey and come home
      if (by === YOU) {
        if (b.intel === "obscured") b.intel = "surveyed";
        this.remember(b);
        if (!b.destroyed) this.see(b);
      }
      const home = this.body(t.origin);
      if (home && this.oid(home) === by) this.launch("fleet", b.id, home.id, this.cruiseTicks(b, home), by, { ...f });
      return;
    }
    this.assault(b, by, f, t.id);
  }

  /**
   * An attack arriving at a world another player holds. Against a third
   * party's blockade the newcomer fights that fleet for orbit; if it wins, the
   * displaced landing party surrenders and the newcomer must take the surface
   * from the holder itself.
   */
  private assault(b: MBody, attacker: number, f: Forces, transit: number | null): void {
    const holder = this.oid(b)!;
    const att = this.strengths(attacker);
    const c = b.contest;
    if (c && this.cOwner(c) === attacker) {
      // joining a siege already under way: more ships hold orbit; troops try the landing
      c.ships += f.ships;
      if (f.troops === 0) return;
      if (c.stage === "hold") {
        c.troops += f.troops;
        return;
      }
      this.land(b, attacker, f.troops, att, this.strengths(holder), transit);
      return;
    }
    const third = c && c.ships > 0 ? c : null;
    const opponent = third ? this.cOwner(third) : holder;
    const dfs = this.strengths(opponent);
    const def = third ? { ...this.defenders(b), ships: third.ships, lattice: 0 } : this.defenders(b);
    const attack = f.ships * att.ship;
    const defence = def.ships * dfs.ship + def.lattice;
    const here = this.forcesOf(b);
    const war = (kind: EventKind, text: string, target: number | null) => this.warEvent(kind, b, attacker, target, text, transit);
    let ships = f.ships;
    if (defence > 0) {
      const wins = attack > defence;
      const lostA = wins ? W.winnerLosses(defence, att.ship, f.ships) : f.ships;
      const lostD = wins ? def.ships : W.winnerLosses(attack, dfs.ship, def.ships);
      if (third) third.ships = Math.max(0, third.ships - lostD);
      else here.ships = Math.max(0, here.ships - lostD);
      if (!wins) {
        war("orbit_lost", `Fleet repelled. Orbital strength ${attack} against ${defence}. Warships lost on attack ${lostA}, on defence ${lostD}.`, opponent);
        if (attacker === YOU) this.see(b);
        return;
      }
      war("orbit_won", `Orbit secured. Orbital strength ${attack} against ${defence}. Warships lost on attack ${lostA}, on defence ${lostD}.`, opponent);
      ships -= lostA;
    } else {
      war("orbit_won", `Orbit secured. Orbital strength ${attack} against 0. Warships lost on attack 0, on defence 0.`, opponent);
    }
    // the newcomer holds orbit; a third party's landing party, cut off from its escorts, surrenders
    b.contest = { attacker: this.rel(attacker), attacker_id: attacker, stage: "blockade", ships, troops: 0, left: null, hold: null };
    b.connected = false;
    war("blockade_started", "The blockade shuts down the relay and orbital installations.", holder);
    this.defaultBesiegedIncident(b);
    if (holder === YOU || opponent === YOU) this.updateTrainingStall();
    if (f.troops > 0) this.land(b, attacker, f.troops, att, this.strengths(holder), transit);
    if (attacker === YOU) this.see(b);
  }

  private land(b: MBody, attacker: number, troops: number, att: W.Strengths, dfs: W.Strengths, transit: number | null = null): void {
    const c = b.contest!;
    const holder = this.oid(b);
    const here = this.forcesOf(b);
    const attack = troops * att.troop;
    const defence = here.troops * dfs.troop + this.fixedDefence(b);
    const wins = attack > defence;
    const lostA = wins ? W.winnerLosses(defence, att.troop, troops) : troops;
    const lostD = wins ? here.troops : W.winnerLosses(attack, dfs.troop, here.troops);
    here.troops -= lostD;
    const text = `Landing strength ${attack} against ${defence}. Ground forces lost on attack ${lostA}, on defence ${lostD}.`;
    if (!wins) {
      this.warEvent("landing_lost", b, attacker, holder, text, transit);
      return;
    }
    this.warEvent("landing_won", b, attacker, holder, text, transit);
    c.stage = "hold";
    c.troops = troops - lostA;
    c.left = this.holdTicks(b, attacker);
    c.hold = c.left;
    this.warEvent("occupation_started", b, attacker, holder, "Occupation began. Hold orbit and surface to capture.", transit, c.left);
  }

  /** The holder's fleet arriving at its own besieged world: win back orbit, then the surface if occupiers hold it. */
  private relieve(b: MBody, holder: number, f: Forces, transit: number | null): void {
    const c = b.contest!;
    const by = this.cOwner(c);
    const me = this.strengths(holder);
    const them = this.strengths(by);
    const here = this.forcesOf(b);
    const war = (kind: EventKind, text: string) => this.warEvent(kind, b, holder, by, text, transit);
    let ships = f.ships;
    if (c.ships > 0) {
      const attack = f.ships * me.ship + this.latticeDefence(b);
      const defence = c.ships * them.ship;
      if (attack <= defence) {
        const lostD = W.winnerLosses(attack, them.ship, c.ships);
        c.ships -= lostD;
        war("orbit_lost", `Fleet repelled. Orbital strength ${attack} against ${defence}. Warships lost on attack ${f.ships}, on defence ${lostD}.`);
        return;
      }
      const lostA = W.winnerLosses(defence, me.ship, f.ships);
      ships -= lostA;
      war("orbit_won", `Orbit secured. Orbital strength ${attack} against ${defence}. Warships lost on attack ${lostA}, on defence ${c.ships}.`);
      c.ships = 0;
    }
    here.ships += ships;
    if (c.stage !== "hold" || c.troops === 0) {
      b.contest = null;
      here.troops += f.troops;
      this.reopen(b, holder, false, transit);
      return;
    }
    if (f.troops > 0) {
      const attack = f.troops * me.troop;
      const defence = c.troops * them.troop;
      if (attack <= defence) {
        const lostD = W.winnerLosses(attack, them.troop, c.troops);
        c.troops -= lostD;
        war("landing_lost", `Landing strength ${attack} against ${defence}. Ground forces lost on attack ${f.troops}, on defence ${lostD}.`);
      } else {
        const lostA = W.winnerLosses(defence, me.troop, f.troops);
        here.troops += f.troops - lostA;
        war("landing_won", `Landing strength ${attack} against ${defence}. Ground forces lost on attack ${lostA}, on defence ${c.troops}.`);
        b.contest = null;
        war("occupation_broken", "The relief force drove out the occupiers.");
      }
    }
    // orbit is back: the relay reopens and isolated occupiers cannot finish
    this.reopen(b, holder, false, transit);
  }

  /**
   * Orbit is no longer held: the relay comes back unless a raid cut it. A
   * relief reopens it (the holder acted); a withdrawal leaves it (the
   * besieger acted).
   */
  private reopen(b: MBody, actor: number, withdrawal: boolean, transit: number | null = null): void {
    if (b.contest && b.contest.ships > 0) return;
    if (b.relay_restore != null || b.connected) return;
    b.connected = true;
    const holder = this.oid(b);
    const text = withdrawal ? "The last blockading ship withdrew." : "Relief forces reopened the relay. Isolated occupiers cannot complete a takeover.";
    this.warEvent("blockade_lifted", b, actor, withdrawal ? holder : b.contest ? this.cOwner(b.contest) : null, text, transit, null, withdrawal);
    if (holder === YOU) this.updateTrainingStall();
  }

  /** The besieger left of its own accord. */
  private withdraw(b: MBody): void {
    const was = b.contest;
    b.contest = null;
    if (!was) return;
    const by = this.cOwner(was);
    this.warEvent("siege_withdrawn", b, by, this.oid(b), "The besieging fleet withdrew its forces.");
    this.reopen(b, by, true);
  }

  /** The hold ran out: the world changes hands, damaged. */
  private capture(b: MBody): void {
    const w = this.war()!;
    const c = b.contest!;
    const loser = this.oid(b)!;
    const winner = this.cOwner(c);
    const wasCapital = this.isCapital(b);
    const seen = winner === YOU || loser === YOU || this.inRange(b);
    b.contest = null;
    this.setOwner(b, winner);
    if (winner === YOU) b.intel = "owned";
    else if (loser === YOU || b.intel === "owned") b.intel = "surveyed";
    b.connected = true;
    b.relay_restore = null;
    b.forces = { ships: c.ships, troops: c.troops };
    b.queue = [];
    b.capital = false;
    // the captor takes the local stock (the mock keeps no stock for opponents), the overdrive stops
    b.local = null;
    b.isolated = false;
    b.overdrive = false;
    if (winner !== YOU) b.arsenal = undefined;
    b.pacify_until = this.s.tick + W.WAR.pacifyTicks;
    if (winner !== YOU) b.garrison = 0;
    MockSim.addWarFamilies(b.infra, b.kind);
    for (const f of b.infra) {
      f.project = null;
      if (f.level <= 0) continue;
      if (f.kind === "defense_lattice" || f.kind === "ground_defense_site") f.condition = "offline";
      else if (f.condition !== "offline") f.condition = "degraded";
      f.wear = f.condition === "offline" ? R.WEAR_OFFLINE : R.WEAR_DEGRADED;
    }
    if (w.relocating?.body === b.id) w.relocating = null;
    if (seen) {
      this.remember(b);
      if (winner !== YOU) this.see(b);
    }
    if (winner === YOU) this.emit("world_captured", "good", b.id, null, `You captured ${b.name}`, YOU, null, null, { target: loser });
    else if (loser === YOU) this.emit("world_lost", "bad", b.id, null, `${this.who(winner)} captured ${b.name}`, winner, null, null, { target: YOU });
    else if (seen) this.emit("foreign_world_captured", "info", b.id, null, `${this.nameOf(winner)} captured ${b.name} from ${this.nameOf(loser)}.`, winner, null, null, { target: loser });
    // taking back your own fallen seat restores it
    if (this.lostCapital(winner) === b.id) {
      b.capital = true;
      this.setCollapse(winner, null, null);
      this.emit(winner === YOU ? "collapse_averted" : "rival_collapse_averted", "info", b.id, null, "Sovereign command restored.", winner, null, null, { target: loser, tone: "auto" });
    }
    if (wasCapital) {
      if (winner === YOU || loser === YOU) {
        this.emit("capital_lost", "info", b.id, null, `${b.name}. The sovereign capital fell.`, winner, null, null, { target: loser, tone: "auto" });
      } else {
        // public; the engine leaves each viewer's record of the world as it was until sensors or a survey renew it
        this.emit("foreign_capital_fell", "info", b.id, null, `The capital on ${b.name} fell.`, winner, null, null, { target: loser });
      }
      if (this.seats() <= 2 && !this.s.bodies.some((x) => this.oid(x) === loser)) {
        this.finish(winner, "conquest");
        return;
      }
      this.setCollapse(loser, b.id, this.s.tick + W.WAR.collapseTicks);
      if (loser === YOU) {
        this.emit("collapse_started", "bad", null, null, "Your capital fell. Retake it or relocate before command collapses.", YOU, null, null, { target: winner, duration: W.WAR.collapseTicks });
      } else {
        this.emit("rival_collapse_started", "info", null, null, `${this.who(loser)} must retake its capital or relocate before command collapses.`, loser, null, null, { target: winner, duration: W.WAR.collapseTicks, tone: "auto" });
      }
    }
    if (this.seats() <= 2 && !this.s.bodies.some((x) => this.oid(x) === loser)) this.finish(winner, "conquest");
    this.updateTrainingStall();
  }

  private setCollapse(id: number, lost: number | null, at: number | null): void {
    if (id === YOU) {
      const w = this.war()!;
      w.lost_capital.you = lost;
      w.collapse.you = at;
      return;
    }
    const bot = this.bot(id);
    if (!bot) return;
    bot.lost_capital = lost;
    bot.collapse = at;
  }

  /** Each tick: production queues, holds, pacification, collapse and relocation. */
  private warTick(): void {
    const w = this.war();
    if (!w) return;
    const s = this.s;
    for (const b of s.bodies) {
      // one mixed queue per world; production pauses while its factory or connection is down
      const q = b.queue;
      const holder = this.oid(b);
      if (q && q.length > 0 && holder !== null) {
        const head = q[0]!;
        // paid queues continue on a world cut off from the network (escalation)
        if (this.level(b, FACTORY[head.unit]) > 0) {
          head.progress += 1;
          if (head.progress >= W.WAR.unit[head.unit].ticks) {
            q.shift();
            const here = this.forcesOf(b);
            if (head.unit === "warship") here.ships += 1;
            else here.troops += 1;
            if (holder === YOU) this.emit("unit_built", "info", b.id, null, `${b.name}. ${W.WAR.unit[head.unit].name} ready for orders.`, YOU);
          }
        }
      }
      const c = b.contest;
      if (c && c.stage === "hold" && c.left !== null && c.ships > 0) {
        c.left -= 1;
        if (c.left <= 0) {
          this.capture(b);
          if (this.decided) return;
        }
      }
      if (b.pacify_until != null && s.tick >= b.pacify_until) b.pacify_until = null;
    }
    const r = w.relocating;
    if (r) {
      const dest = this.body(r.body);
      if (!dest || this.oid(dest) !== YOU) w.relocating = null;
      else if (--r.left <= 0) {
        for (const b of s.bodies) if (this.oid(b) === YOU) b.capital = false;
        dest.capital = true;
        w.relocating = null;
        w.lost_capital.you = null;
        this.emit("capital_relocated", "good", dest.id, null, `${dest.name}. The sovereign nexus moved to its new capital.`, YOU);
        if (w.collapse.you !== null) {
          w.collapse.you = null;
          this.emit("collapse_averted", "good", null, null, "Sovereign command restored.", YOU);
        }
      }
    }
    if (w.collapse.you !== null && s.tick >= w.collapse.you) {
      this.defeatYou();
      return;
    }
    for (const bot of this.liveBots()) {
      if (bot.collapse !== null && s.tick >= bot.collapse) {
        this.defeat(bot);
        if (this.decided) return;
      }
    }
  }

  /**
   * A scripted opponent at war: builds at its capital by personality, relieves
   * its sieges, and (unless easy) attacks when the numbers are clearly in its
   * favour: the viewer at two seats, anyone at more.
   */
  private rivalWar(r: MBot): void {
    const w = this.war();
    if (!w) return;
    const s = this.s;
    const plan = PERSONA[r.personality];
    const cap = this.capitalOf(r.id);
    if (!cap) return;
    if (s.tick === 300 || (s.tick > 300 && this.level(cap, "defense_lattice", false) < plan.lattice && s.tick % 60 === 0)) {
      const lat = cap.infra.find((f) => f.kind === "defense_lattice");
      if (lat && lat.level < plan.lattice) {
        lat.level = plan.lattice;
        lat.condition = "operational";
        this.mend(cap, lat.kind);
      }
    }
    const here = this.forcesOf(cap);
    if (s.tick >= plan.from && !cap.contest) {
      if (s.tick % plan.shipEvery === 0 && here.ships < plan.ships) here.ships += 1;
      if (s.tick % plan.troopEvery === 0 && here.troops < plan.troops) here.troops += 1;
    }
    if (s.tick % 15 !== 0 || (r.hold_until ?? 0) > s.tick) return;
    const flying = s.transits.some((t) => this.tOwner(t) === r.id && t.kind === "fleet");
    if (flying) return;
    // relief comes first, from the capital's reserve
    const besieged = s.bodies.find((b) => this.oid(b) === r.id && !!b.contest && this.cOwner(b.contest) !== r.id && b.id !== cap.id);
    if (besieged && here.ships > 0 && r.personality !== "easy") {
      this.dispatch(cap.id, besieged.id, { ...here }, this.fleetTicks(cap, besieged, r.id), r.id);
      return;
    }
    if (r.personality === "easy" || s.tick < plan.from + 120) return;
    const keep = r.personality === "standard" ? 1 : 0;
    const fleet = { ships: here.ships - keep, troops: here.troops };
    if (fleet.ships < 1 || fleet.troops < 1) return;
    let order: MBody[];
    if (this.seats() <= 2) {
      const mine = s.bodies.filter((b) => this.oid(b) === YOU && !b.contest);
      order = r.personality === "aggressor" ? mine.sort((a, b) => Number(this.isCapital(b)) - Number(this.isCapital(a))) : mine.filter((b) => !this.isCapital(b));
    } else {
      const theirs = s.bodies.filter((b) => {
        const o = this.oid(b);
        return o !== null && o !== r.id && this.alive(o) && !b.contest && !b.destroyed && (r.personality === "aggressor" || !this.isCapital(b));
      });
      order = theirs.sort((a, b) => this.cruiseTicks(cap, a) - this.cruiseTicks(cap, b) || a.id - b.id);
    }
    for (const target of order) {
      const core = this.seats() <= 2
        ? W.battle(fleet, this.defenders(target), this.holdTicks(target, r.id))
        : W.battle(fleet, this.defenders(target), this.holdTicks(target, r.id), W.BASE_STRENGTH, this.strengths(this.oid(target)!));
      if (core.result !== "occupation") continue;
      const margin = (core.surface?.attack ?? 0) >= 1.3 * (core.surface?.defence ?? 0);
      if (r.personality === "standard" && !margin) continue;
      this.dispatch(cap.id, target.id, fleet, this.fleetTicks(cap, target, r.id), r.id);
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
        if (!o || !b) return fromOption(null, "That world cannot be raided.");
        const known = this.knownDefenders(b);
        const lands = o.strength > o.defence;
        const forecast: BattleForecast = !known.known
          ? { orbit: null, surface: null, result: "unknown", hold_ticks: null, cut_ticks: null, summary: W.UNKNOWN_SUMMARY, stale: false }
          : {
              orbit: null,
              surface: null,
              result: lands ? "relay_cut" : "repelled_in_orbit",
              hold_ticks: null,
              cut_ticks: lands ? o.cut_ticks : null,
              summary: lands
                ? `Raid strength ${o.strength} beats orbital defence ${o.defence}. The relay goes dark.`
                : `Orbital defence ${o.defence} repels this strength ${o.strength} raid.`,
              stale: known.stale,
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
      case "launch_strike":
        return ok(this.strikePlan(command));
      case "build_warhead": {
        const b = this.body(command.body);
        return fromOption(b && this.esc() ? this.arsenalView(b)?.build ?? null : null, "Build a strategic arsenal here first.");
      }
      case "exchange": {
        const why = this.exchangeBlocker(command.give, command.get, command.amount);
        const n = Math.max(0, Math.floor(command.amount));
        const cost = { ...zero(), [command.give]: n * W.WAR.exchangeRate };
        return ok({ enabled: why === null, reason: why, cost, ticks: null, forecast: null });
      }
      default: {
        // everything else: run it on a copy and put the session back
        const snap = this.save();
        const held = () => this.s.bodies.reduce((sum, b) => (b.local ? add(sum, b.local) : sum), { ...this.s.stockpiles });
        const before = held();
        const res = this.command(command);
        const after = held();
        this.s = JSON.parse(snap) as MockState;
        const cost = { common: before.common - after.common, volatiles: before.volatiles - after.volatiles, rare: before.rare - after.rare };
        return ok({ enabled: res.ok, reason: res.ok ? null : res.message, cost: res.ok ? cost : zero(), ticks: null, forecast: null });
      }
    }
  }

  // ------------------------------------------------- escalation and friction

  /** Escalation state, created on first use so saves from before it play on (a full match also gains its arsenal rows). */
  private esc(): EscState | null {
    const s = this.s;
    if (!s.sk) return null;
    if (!s.esc) {
      s.esc = { incidents: [], next_incident: 1, quiet_until: 0 };
      if (this.strikes) {
        for (const b of s.bodies) {
          if (b.owner && !b.destroyed && b.infra.length && !b.infra.some((f) => f.kind === "strategic_arsenal")) {
            const at = b.infra.findIndex((f) => f.kind === "ascension_complex");
            b.infra.splice(at < 0 ? b.infra.length : at, 0, arsenalInfra());
          }
        }
      }
    }
    return s.esc;
  }

  /**
   * Strategic strikes exist in this match (Match.strikes): the full match,
   * where the mock offers arsenals and salvos, with someone to strike (not
   * a solo game, as the engine is expected to report).
   */
  private get strikes(): boolean {
    return !!this.s.sk && this.full && this.seats() > 1;
  }

  private ordnance(): number {
    return this.full ? (this.s.mind?.levels.strategic_ordnance ?? 0) : 0;
  }

  private arsenalOf(b: MBody): { warheads: number; building: number | null } {
    return (b.arsenal ??= { warheads: 0, building: null });
  }

  private arsenalCapacity(b: MBody): number {
    return this.level(b, "strategic_arsenal", false) * E.ESC.arsenal.perLevel;
  }

  /** Building or raising the arsenal: Strategic Ordnance and a working level-three datacenter on the same world. */
  private arsenalOption(b: MBody, f: MInfra): ProjectOption | null {
    if (!this.strikes || f.level >= f.max_level) return null;
    const lv = f.level + 1;
    const cost = { ...E.ESC.arsenal.cost[lv - 1]! };
    const ticks = Math.round(E.ESC.arsenal.ticks[lv - 1]! * R.buildSpeedFactor(b.traits.build_capacity, b.traits.hazard));
    let reason: string | null = null;
    if (this.s.sk?.outcome) reason = ENDED;
    else if (f.project) reason = f.project.kind === "repair" ? "Repairs under way." : "Already under way.";
    else if (f.condition === "degraded" || f.condition === "offline") reason = "Repair it before upgrading.";
    else if (this.ordnance() < 1 || this.level(b, "datacenter") < E.ESC.arsenal.datacenter) reason = E.TEXT.arsenalGate;
    else reason = shortfall(this.purse(b), cost);
    return { cost, ticks, enabled: reason === null, reason };
  }

  private warheadBlocker(b: MBody): string | null {
    if (this.s.sk?.outcome) return ENDED;
    const a = this.arsenalOf(b);
    if (a.building !== null) return E.TEXT.warheadBuilding;
    if (a.warheads >= this.arsenalCapacity(b)) return E.TEXT.arsenalFull;
    if (this.level(b, "strategic_arsenal") === 0) return E.TEXT.arsenalOffline;
    return shortfall(this.purse(b), E.ESC.warhead.cost);
  }

  private arsenalView(b: MBody): Arsenal | null {
    if (!this.strikes || b.intel !== "owned" || this.level(b, "strategic_arsenal", false) === 0) return null;
    const a = this.arsenalOf(b);
    const reason = this.warheadBlocker(b);
    return {
      warheads: a.warheads,
      capacity: this.arsenalCapacity(b),
      build: { cost: { ...E.ESC.warhead.cost }, ticks: E.ESC.warhead.ticks, enabled: reason === null, reason },
      remaining_ticks: a.building === null ? null : Math.max(0, E.ESC.warhead.ticks - a.building),
    };
  }

  /** Warheads one salvo loses to this world's defences as they are now. */
  private interceptionAt(b: MBody): number {
    if (b.destroyed) return 0;
    return E.interception({
      lattice: this.pacifying(b) ? 0 : this.level(b, "defense_lattice"),
      ground: this.level(b, "ground_defense_site"),
      ships: this.forcesOf(b).ships,
      blockaded: !!b.contest && b.contest.ships > 0,
    });
  }

  /**
   * What the player knows of a rival world's interception, as the frame shows it
   * (the engine's strike options and forecast read the frame): current under
   * sensors, else the last sighting or the last public salvo there, whichever
   * is newer; stale when older than this tick.
   */
  private knownIntercept(b: MBody): { stops: number; stale: boolean } {
    const k = this.interceptKnown(b);
    return { stops: k.stops ?? 0, stale: k.tick === null || k.tick < this.s.tick };
  }

  /** Interception as observed (before any public salvo): the viewer's own worlds and those under sensors now, others as last seen. */
  private observedIntercept(b: MBody): number | null {
    if (b.destroyed) return 0;
    if (b.intel === "owned") return this.interceptionAt(b);
    if (this.knownFoe(b) !== null) return this.inRange(b) ? this.interceptionAt(b) : b.intel === "surveyed" ? (b.seen?.intercept ?? 0) : null;
    return this.inRange(b) || b.intel === "surveyed" ? 0 : null;
  }

  /** Your worlds with a built arsenal, the fullest first, then the nearest to `to`. */
  private arsenalBases(to: MBody): MBody[] {
    return this.s.bodies
      .filter((x) => x.intel === "owned" && !x.destroyed && this.level(x, "strategic_arsenal", false) > 0)
      .sort((x, y) => this.arsenalOf(y).warheads - this.arsenalOf(x).warheads || this.cruiseTicks(x, to) - this.cruiseTicks(y, to));
  }

  private strikeOptions(b: MBody): StrikeOptions | null {
    if (!this.strikes || b.destroyed || b.intel !== "surveyed" || this.knownFoe(b) === null) return null;
    const origin = this.arsenalBases(b)[0];
    if (!origin) return null;
    const ticks = E.flightTicks(this.cruiseTicks(origin, b));
    const { stops, stale } = this.knownIntercept(b);
    const available = this.arsenalOf(origin).warheads;
    const option = (y: StrikeYield) => {
      const needed = E.warheadsNeeded(y, stops);
      let reason: string | null = null;
      if (this.s.sk?.outcome) reason = ENDED;
      else if (this.ordnance() < (y === "destroy" ? 2 : 1)) reason = E.TEXT.needResearch;
      else if (this.level(origin, "strategic_arsenal") === 0) reason = E.TEXT.arsenalOffline;
      else if (available < needed) reason = E.TEXT.needWarheads;
      return { origin: origin.id, ticks, warheads_needed: needed, warheads_available: available, effect: E.STRIKE_EFFECT[y], enabled: reason === null, reason, stale };
    };
    return { cripple: option("cripple"), destroy: option("destroy") };
  }

  /** A launch as the engine judges it, with the forecast from what the player knows now. */
  private strikePlan(c: Extract<Command, { type: "launch_strike" }>): CommandPreview {
    const no = (reason: string, ticks: number | null = null): CommandPreview => ({ enabled: false, reason, cost: zero(), ticks, forecast: null });
    if (!this.strikes) return no("Strategic strikes exist only in the full match.");
    if (this.s.sk?.outcome) return no(ENDED);
    const origin = this.body(c.origin);
    const target = this.body(c.target);
    if (!origin || !target) return no("No such world.");
    if (origin.intel !== "owned" || this.level(origin, "strategic_arsenal", false) === 0) return no("Launch from a world of yours with a strategic arsenal.");
    if (target.destroyed || this.knownFoe(target) === null || target.intel !== "surveyed") return no(`Strike a surveyed world ${this.seats() > 2 ? "a rival" : "the rival"} holds.`);
    if (this.ordnance() < (c.yield === "destroy" ? 2 : 1)) return no(E.TEXT.needResearch);
    const ticks = E.flightTicks(this.cruiseTicks(origin, target));
    if (this.level(origin, "strategic_arsenal") === 0) return no(E.TEXT.arsenalOffline, ticks);
    const n = Math.floor(c.warheads);
    if (n < 1 || n > this.arsenalOf(origin).warheads) return no(E.TEXT.needWarheads, ticks);
    const { stops, stale } = this.knownIntercept(target);
    const landing = Math.max(0, n - stops);
    const forecast: StrikeForecast = { launched: n, intercepted: n - landing, landing, effect: E.landingEffect(c.yield, landing), stale };
    return { enabled: true, reason: null, cost: zero(), ticks, forecast };
  }

  /** A salvo reaching its target. */
  private salvoArrive(t: MTransit, b: MBody): void {
    this.resolveSalvo(b, this.tOwner(t), t.id, t.strike?.yield ?? "cripple", t.strike?.warheads ?? 0);
  }

  /**
   * A salvo of `n` arriving at `b` (`transit` its craft): the defences there now
   * stop what they can; what lands cripples or destroys; at a world no longer a
   * rival's it disarms. Public: the result stays on the world (Body.last_salvo)
   * with the interception it met, which every player then knows, and every
   * event it causes carries its craft and its numbers. The launcher learns
   * nothing else of the world (the engine refreshes interception only).
   */
  private resolveSalvo(b: MBody, by: number, transit: number, y: StrikeYield, n: number): void {
    const holder = this.oid(b);
    const stops = this.interceptionAt(b);
    const disarmed = !!b.destroyed || holder === null || holder === by;
    const landed = disarmed ? 0 : Math.max(0, n - stops);
    const intercepted = disarmed ? 0 : n - landed;
    const result: SalvoResult["result"] = disarmed ? "disarmed" : E.landingResult(y, landed);
    b.impact = { salvo: { tick: this.s.tick, by_id: by, yield: y, launched: n, intercepted, landed, result }, interception: stops };
    const hit: SalvoHit = { transit, strike: { yield: y, launched: n, intercepted, landed } };
    const said = { target: holder, strike: hit.strike };
    if (disarmed) {
      this.emit("strike_disarmed", "info", b.id, null, `${b.name}. ${E.DISARMED_EVENT}`, by, transit, null, said);
      return;
    }
    if (result === "stopped") {
      this.emit("strike_intercepted", "info", b.id, null, `${b.name}. ${E.interceptedEvent(n)}`, by, transit, null, { ...said, tone: "auto" });
      return;
    }
    this.emit("strike_landed", "info", b.id, null, `${b.name}. ${E.landedEvent(intercepted, landed)}`, by, transit, null, { ...said, tone: "auto" });
    if (result === "destroyed") this.destroyWorld(b, by, hit);
    else this.crippleWorld(b, by, hit);
  }

  /**
   * Every installation but the relay offline until repaired, stationed forces
   * halved, work and overdrive stopped. The families it knocked offline stay
   * crippled until each is repaired (one offline before, or the relay, is not
   * counted; one in an incident outage is).
   */
  private crippleWorld(b: MBody, by: number, hit: SalvoHit): void {
    const holder = this.oid(b);
    const now = this.s.tick;
    const hurt = new Set(b.crippled ?? []);
    for (const f of b.infra) {
      const out = f.outage_until != null && f.outage_until > now;
      f.project = null;
      f.outage_until = null;
      if (f.level <= 0 || f.kind === "relay_uplink") continue;
      if (f.condition !== "offline" || out) hurt.add(f.kind);
      f.condition = "offline";
      f.wear = R.WEAR_OFFLINE;
    }
    if (hurt.size) b.crippled = [...hurt];
    const here = this.forcesOf(b);
    here.ships = Math.floor(here.ships / 2);
    here.troops = Math.floor(here.troops / 2);
    b.overdrive = false;
    if (b.arsenal) b.arsenal.building = null;
    b.damaged_until = now + E.ESC.incident.damageTicks;
    this.emit("world_crippled", "info", b.id, null, `${b.name}. ${E.CRIPPLED_EVENT}`, by, hit.transit, null, { target: holder, tone: "auto", strike: hit.strike });
    this.loseRivalSite(b);
    this.checkAscensionSite();
    this.updateTrainingStall();
  }

  /** The world, its installations, stores and every force there are gone; the body stays, dead. Public. */
  private destroyWorld(b: MBody, by: number, hit: SalvoHit): void {
    const s = this.s;
    const w = this.war();
    const owner = this.oid(b);
    const wasCapital = this.isCapital(b);
    this.emit("world_destroyed", "info", b.id, null, `${b.name}. ${E.DESTROYED_EVENT}`, by, hit.transit, null, { target: owner, tone: "auto", strike: hit.strike });
    this.loseRivalSite(b);
    b.destroyed = true;
    delete b.crippled;
    this.setOwner(b, null);
    if (b.known_owner !== undefined) b.known_owner = null;
    if (b.known_capital !== undefined) b.known_capital = false;
    b.intel = "surveyed";
    b.connected = false;
    b.relay_restore = null;
    b.infra = [];
    b.forces = { ships: 0, troops: 0 };
    b.queue = [];
    b.contest = null;
    b.garrison = 0;
    b.capital = false;
    b.pacify_until = null;
    b.local = null;
    b.isolated = false;
    b.arsenal = undefined;
    b.overdrive = false;
    b.seen = null;
    b.traits = { ...b.traits, remnant: false };
    if (s.esc) s.esc.incidents = s.esc.incidents.filter((i) => i.body !== b.id);
    if (w?.relocating?.body === b.id) w.relocating = null;
    this.checkAscensionSite();
    if (owner !== null && w) {
      if (this.seats() <= 2 && !s.bodies.some((x) => this.oid(x) === owner)) {
        this.finish(by, "conquest");
        return;
      }
      if (wasCapital) {
        if (owner === YOU || by === YOU) this.emit("capital_lost", "info", b.id, null, `${b.name}. ${E.CAPITAL_DESTROYED_EVENT}`, by, null, null, { target: owner, tone: "auto" });
        else this.emit("foreign_capital_fell", "info", b.id, null, `The capital on ${b.name} fell.`, by, null, null, { target: owner });
        // a dead capital cannot be retaken: only a relocation saves the seat
        this.setCollapse(owner, null, s.tick + W.WAR.collapseTicks);
        if (owner === YOU) {
          this.emit("collapse_started", "bad", null, null, "Your capital was destroyed. Relocate before command collapses.", YOU, null, null, { target: by, duration: W.WAR.collapseTicks });
        } else {
          this.emit("rival_collapse_started", "info", null, null, `${this.who(owner)} must retake its capital or relocate before command collapses.`, owner, null, null, { target: by, duration: W.WAR.collapseTicks, tone: "auto" });
        }
      }
    }
    this.updateTrainingStall();
  }

  /** An opponent's ascension whose site was crippled or destroyed is lost. */
  private loseRivalSite(b: MBody): void {
    for (const r of this.liveBots()) {
      const t = r.training;
      if (t?.kind !== "ascension" || t.site !== b.id || this.oid(b) !== r.id) continue;
      r.training = null;
      r.next_run = this.s.tick + 240;
      this.emit("rival_ascension_interrupted", "good", b.id, "ascension_complex", `Ascension interrupted on ${b.name}. The site or its complex was lost. Restart the sequence.`, r.id);
    }
  }
  /**
   * Overdrive at one of your worlds. While it can be switched: `delta`, what
   * switching would change in the empire's gauges now (zero while the world is
   * cut off), and `would_unstall`, whether switching it on would by itself let
   * the stalled run or the paused research go on.
   */
  private overdriveView(b: MBody): Overdrive | null {
    if (!this.s.sk || b.intel !== "owned" || b.destroyed) return null;
    const on = !!b.overdrive;
    const working = this.level(b, "energy_producer") + this.level(b, "datacenter") > 0;
    let reason: string | null = null;
    if (this.s.sk.outcome) reason = ENDED;
    else if (!on && !working) reason = E.TEXT.overdriveNothing;
    const delta = reason === null ? this.overdriveDelta(b) : null;
    const would_unstall = !on && !!delta && delta.throughput > 0 && this.unstalledBy(b);
    return { on, effect: E.TEXT.overdrive, enabled: reason === null, reason, delta, would_unstall };
  }

  /** The signed change switching overdrive at `b` would make to the empire's energy, capacity and throughput now. */
  private overdriveDelta(b: MBody): { energy: number; capacity: number; throughput: number } {
    const before = this.computeBase();
    const after = this.withOverdrive(b, !b.overdrive, () => this.computeBase());
    return { energy: after.energy - before.energy, capacity: after.capacity - before.capacity, throughput: after.throughput - before.throughput };
  }

  /**
   * Whether overdrive on at `b`, and nothing else, would close the shortfall
   * stalling the run (training or ascension) or pausing research: the mock's
   * allocation of free throughput, run again with it on. A run held back by
   * its site or its worlds stays stalled.
   */
  private unstalledBy(b: MBody): boolean {
    const s = this.s;
    const run = s.training;
    const stalled = !!run?.stalled;
    const paused = !!s.mind?.project?.paused;
    if (!stalled && !paused) return false;
    return this.withOverdrive(b, true, () => {
      const c = this.computeBase();
      if (s.mind) {
        const a = this.allocation(c);
        return (stalled && !a.trainingStalled) || (paused && !a.researchPaused);
      }
      const spec = run ? this.spec(run.target_tier) : undefined;
      return stalled && !!spec && c.throughput - c.upkeep >= spec.required_throughput;
    });
  }

  /** Evaluate `f` as if overdrive at `b` were `on`, then put it back. */
  private withOverdrive<T>(b: MBody, on: boolean, f: () => T): T {
    const had = "overdrive" in b;
    const was = b.overdrive;
    b.overdrive = on;
    try {
      return f();
    } finally {
      if (had) b.overdrive = was;
      else delete b.overdrive;
    }
  }

  /** Overdrive's output factor for one family at one world. */
  private overdriveFactor(b: MBody, kind: InfraKind): number {
    return b.overdrive && (kind === "energy_producer" || kind === "datacenter") ? (100 + E.ESC.overdrive.pct) / 100 : 1;
  }

  /** Each tick: outages ending, warheads, worlds cut off and reconnected, incidents, and the rival hardening a target. */
  private escTick(): void {
    const s = this.s;
    const esc = this.esc();
    if (!esc) return;
    let changed = false;
    for (const b of s.bodies) {
      if (b.destroyed) continue;
      for (const f of b.infra) {
        if (f.outage_until != null && s.tick >= f.outage_until) {
          f.outage_until = null;
          f.condition = f.wear >= R.WEAR_OFFLINE ? "offline" : f.wear >= R.WEAR_DEGRADED ? "degraded" : "operational";
          if (b.intel === "owned") this.emit("condition_changed", "good", b.id, f.kind, `${INFRA_NAMES[f.kind]} on ${b.name} is back in service.`);
          changed = true;
        }
      }
      if (b.intel !== "owned") continue;
      // the warhead under construction; work pauses while the arsenal is offline
      const a = b.arsenal;
      if (a && a.building !== null && this.level(b, "strategic_arsenal") > 0) {
        a.building += 1;
        if (a.building >= E.ESC.warhead.ticks) {
          a.building = null;
          a.warheads += 1;
          this.emit("warhead_built", "good", b.id, "strategic_arsenal", `${b.name}. One strategic warhead is ready.`, "you");
        }
      }
      // cut off: bank the world's own extraction here; reconnected: what is left joins the pool, once
      if (!b.connected) {
        if (!b.isolated) {
          b.isolated = true;
          b.local ??= zero();
          this.emit("world_disconnected", "warn", b.id, "relay_uplink", `${b.name}. Local extraction and orders continue while the relay is cut.`, "you");
        }
        b.local = add(b.local ?? zero(), this.bodyOutput(b).income);
      } else if (b.isolated || b.local) {
        const got = b.local ?? zero();
        b.isolated = false;
        b.local = null;
        s.stockpiles = add(s.stockpiles, got);
        this.emit("world_reconnected", "good", b.id, "relay_uplink", `${b.name}. ${E.TEXT.reconnected}`, "you");
        if (got.common + got.volatiles + got.rare >= 1) this.emit("local_stock_delivered", "good", b.id, null, `${b.name}. ${E.deliveredEvent(got)}`, "you");
      }
    }
    if (changed) this.updateTrainingStall();
    // an opponent raises its lattice at a world you launched at
    for (const r of this.liveBots()) {
      const h = r.harden;
      if (!h || s.tick < h.at) continue;
      r.harden = null;
      const b = this.body(h.body);
      const lat = b && this.oid(b) === r.id ? b.infra.find((f) => f.kind === "defense_lattice") : undefined;
      if (b && lat && lat.level < lat.max_level) {
        lat.level += 1;
        lat.condition = "operational";
        this.mend(b, lat.kind);
      }
    }
    this.incidentTurn(esc);
  }

  private incidentTurn(esc: EscState): void {
    const s = this.s;
    for (const inc of [...esc.incidents]) {
      const b = this.body(inc.body);
      if (!b || b.intel !== "owned" || b.destroyed) {
        esc.incidents = esc.incidents.filter((i) => i !== inc);
        continue;
      }
      const answer = this.overseerAnswer(inc);
      if (answer && s.tick >= inc.opened + E.ESC.incident.overseerDelay) this.resolveIncident(inc, answer, "maintenance_overseer");
      else if (s.tick >= inc.deadline) this.resolveIncident(inc, "continue", null, true);
    }
    if (esc.incidents.length || s.tick < esc.quiet_until || s.tick % E.ESC.incident.every !== 0) return;
    const pool: Array<{ b: MBody; f: MInfra; points: number; cause: E.IncidentCause }> = [];
    let total = 0;
    for (const b of s.bodies) {
      if (b.intel !== "owned" || b.destroyed) continue;
      for (const f of b.infra) {
        const rule = E.INCIDENT_FAMILY[f.kind];
        // an offline family cannot fail (the engine's candidates are working installations)
        if (!rule || f.level === 0 || f.outage_until != null || f.condition === "offline") continue;
        const r = E.familyRisk({
          degraded: f.condition !== "operational",
          repairing: f.project?.kind === "repair",
          damaged: (b.damaged_until ?? 0) > s.tick,
          overdriven: rule.overdriven && !!b.overdrive,
        });
        if (r.points > 0 && r.cause) {
          pool.push({ b, f, points: r.points, cause: r.cause });
          total += r.points;
        }
      }
    }
    if (!total || E.roll(s.seed, s.tick, 1) >= Math.min(100, total)) return;
    let pick = (E.roll(s.seed, s.tick, 2) * total) / 100;
    const hit = pool.find((c) => (pick -= c.points) < 0) ?? pool[pool.length - 1]!;
    // no incident opens on a besieged world: a fault picked there uses up the check (and the cooldown) without opening one
    if (hit.b.contest) {
      esc.quiet_until = s.tick + E.ESC.incident.cooldown;
      return;
    }
    this.openIncident(hit.b, hit.f, hit.cause);
  }

  private openIncident(b: MBody, f: MInfra, cause: E.IncidentCause, left: number = E.ESC.incident.window): MIncident {
    const s = this.s;
    const esc = this.esc()!;
    const rule = E.INCIDENT_FAMILY[f.kind] ?? { kind: "cascade_outage" as const, title: "Cascade outage", overdriven: false };
    const id = esc.next_incident++;
    const inc: MIncident = {
      id,
      kind: rule.kind,
      body: b.id,
      infra: f.kind,
      title: rule.title,
      text: E.CAUSE_TEXT[cause],
      opened: s.tick,
      deadline: s.tick + left,
      cascade: E.roll(s.seed, s.tick, 3 + id) < 34,
    };
    esc.incidents.push(inc);
    esc.quiet_until = s.tick + E.ESC.incident.cooldown;
    this.emit("incident_opened", "warn", b.id, f.kind, `${b.name}. ${rule.title}. ${inc.text}`, YOU, null, null, { duration: left });
    return inc;
  }

  /** What a running Maintenance Overseer will do about an incident on a connected world: shut down when it can pay, else carry on. */
  private overseerAnswer(inc: MIncident): "shutdown" | "continue" | null {
    if (this.agentStrength("maintenance_overseer") <= 0) return null;
    const b = this.body(inc.body);
    if (!b || !b.connected) return null;
    return shortfall(this.purse(b), E.ESC.incident.shutdownCost) === null ? "shutdown" : "continue";
  }

  private resolveIncident(inc: MIncident, response: "shutdown" | "continue", agent: AgentKind | null, defaulted = false): void {
    const esc = this.esc()!;
    esc.incidents = esc.incidents.filter((i) => i !== inc);
    const b = this.body(inc.body);
    const f = b?.infra.find((x) => x.kind === inc.infra);
    if (!b || !f) return;
    let text: string;
    if (response === "shutdown") {
      this.pay(E.ESC.incident.shutdownCost, b);
      f.wear = 0;
      this.outage(f, E.ESC.incident.shutdownTicks);
      // the shutdown clears the family's wear: any cripple damage there is repaired
      this.mend(b, f.kind);
      text = `${b.name}. ${E.INCIDENT_TEXT.outage}`;
    } else if (inc.cascade) {
      this.outage(f, E.ESC.incident.cascadeTicks);
      text = `${b.name}. ${E.INCIDENT_TEXT.outage}`;
    } else {
      text = `${b.name}. ${E.INCIDENT_TEXT.continued}`;
    }
    if (agent) this.emit("agent_acted", "info", b.id, f.kind, `${M.agentRule(agent).name} answered the ${inc.title.toLowerCase()} at ${b.name}.`, null, null, agent);
    const tone: EventTone = response === "continue" && inc.cascade ? "bad" : "info";
    const out = response === "shutdown" ? E.ESC.incident.shutdownTicks : inc.cascade ? E.ESC.incident.cascadeTicks : null;
    this.emit(defaulted ? "incident_defaulted" : "incident_resolved", tone, b.id, f.kind, text, YOU, null, agent, { duration: out });
    this.updateTrainingStall();
  }

  /**
   * The engine's rule: no incident stays open inside a siege. A blockade (or
   * an occupation) at a world answers its open incident at once by free
   * continuation: no cost, no cascade.
   */
  private defaultBesiegedIncident(b: MBody): void {
    const esc = this.s.esc;
    if (!esc || !b.contest) return;
    const open = esc.incidents.filter((i) => i.body === b.id);
    if (!open.length) return;
    esc.incidents = esc.incidents.filter((i) => i.body !== b.id);
    for (const inc of open) this.emit("incident_defaulted", "info", b.id, inc.infra, `${b.name}. ${E.INCIDENT_TEXT.blockade}`, YOU);
  }

  private outage(f: MInfra, ticks: number): void {
    f.project = null;
    f.condition = "offline";
    f.outage_until = this.s.tick + ticks;
  }

  private incidentsView(): Incident[] {
    const esc = this.s.esc;
    if (!esc) return [];
    const cost = E.ESC.incident.shutdownCost;
    return esc.incidents.map((inc) => {
      const b = this.body(inc.body);
      const short = b ? shortfall(this.purse(b), cost) : null;
      const answer = this.overseerAnswer(inc);
      const wait = Math.max(0, inc.opened + E.ESC.incident.overseerDelay - this.s.tick);
      return {
        id: inc.id,
        kind: inc.kind,
        body: inc.body,
        infra: inc.infra,
        title: inc.title,
        text: inc.text,
        remaining_ticks: Math.max(0, inc.deadline - this.s.tick),
        responses: [
          { ...E.RESPONSES.shutdown, cost: { ...cost }, enabled: short === null, reason: short },
          { ...E.RESPONSES.continue, cost: zero(), enabled: true, reason: null },
        ],
        default_response: E.RESPONSES.continue.id,
        agent_note: answer ? E.agentNote(answer) : null,
        agent_response_ticks: answer ? wait : null,
      };
    });
  }

  /** A scripted opponent's strategic arsenal: standard and aggressor only, once it reaches Strategic. It launches only what gets through today, at the viewer. */
  private rivalStrikes(r: MBot): void {
    const s = this.s;
    const w = this.war();
    const esc = this.esc();
    if (!this.full || !w || !esc || r.personality === "easy" || r.tier < E.ESC.ordnanceTier) return;
    const cap = this.capitalOf(r.id);
    if (!cap) return;
    if (r.warheads < E.ESC.rival.capacity && ++r.building >= E.ESC.rival.warheadTicks) {
      r.building = 0;
      r.warheads += 1;
    }
    if (s.tick < r.next_launch || (r.hold_until ?? 0) > s.tick) return;
    const site = s.training?.kind === "ascension" && s.training.site != null ? this.body(s.training.site) : undefined;
    const target = site && this.oid(site) === YOU ? site : this.capitalOf(YOU);
    if (!target || s.transits.some((t) => t.kind === "strike" && this.tOwner(t) === r.id && t.destination === target.id)) return;
    const need = this.interceptionAt(target) + E.ESC.threshold.cripple;
    if (r.warheads < need) return;
    r.warheads -= need;
    r.next_launch = s.tick + E.ESC.rival.launchCooldown;
    this.rivalSalvo(r.id, cap, target, need, "cripple", E.flightTicks(this.cruiseTicks(cap, target)));
  }

  private rivalSalvo(by: number, origin: MBody, target: MBody, n: number, y: StrikeYield, ticks: number, elapsed = 0, announce = true): MTransit {
    const t = this.launch("strike", origin.id, target.id, ticks, by, null, { yield: y, warheads: n });
    t.depart_tick -= elapsed;
    t.arrive_tick -= elapsed;
    // launches are public: no sighting needed
    t.announced = true;
    t.sighted = true;
    if (announce) {
      const holder = this.oid(target);
      this.emit("rival_strike_launched", holder === YOU ? "bad" : "warn", target.id, null, `${target.name}. ${n} ${n === 1 ? "warhead" : "warheads"} launched with ${y} yield.`, by, t.id, null, {
        target: holder,
        duration: t.arrive_tick - this.s.tick,
        strike: { yield: y, launched: n, intercepted: null, landed: null },
      });
    }
    return t;
  }
  // ---------------------------------------------------------------- effects

  /** Pay a cost (or, with k = -1, refund it): from a cut-off world's own stock when the order is placed there, from the pool otherwise. */
  private pay(cost: Resources, b?: MBody, k = 1): void {
    const purse = this.cutOff(b) ? (b!.local ??= zero()) : this.s.stockpiles;
    purse.common -= cost.common * k;
    purse.volatiles -= cost.volatiles * k;
    purse.rare -= cost.rare * k;
  }

  /** What an order at `b` can draw on: its local stock while it is a world of yours cut off from the network, the pool otherwise. */
  private purse(b?: MBody): Resources {
    return this.cutOff(b) ? (b!.local ?? zero()) : this.s.stockpiles;
  }

  private cutOff(b?: MBody): boolean {
    return !!b && !!this.s.sk && b.intel === "owned" && !b.connected && !b.destroyed;
  }

  private launch(
    kind: ExpeditionKind | "fleet" | "strike",
    origin: number,
    destination: number,
    ticks: number,
    owner: Owner | number,
    forces: Forces | null = null,
    strike: Transit["strike"] = null,
  ): MTransit {
    const id = this.pid(owner);
    const t: MTransit = {
      id: this.s.next_transit++,
      kind,
      owner: this.rel(id),
      owner_id: id,
      origin,
      destination,
      depart_tick: this.s.tick,
      arrive_tick: this.s.tick + ticks,
      forces,
      strike,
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

  /**
   * Record an event for the viewer. `actor` is the side or player that acted
   * (null for neutral events); `extra.target` the player it was done to;
   * `extra.duration` a duration it speaks of, in ticks. With `extra.tone`
   * "auto" the tone is the engine's, from the viewer's side: good when it
   * favours the viewer, bad when it hurts it, info otherwise. `extra.strike`:
   * a salvo's numbers, on strike events only (with `transit` its craft).
   */
  private emit(
    kind: EventKind,
    tone: EventTone,
    body: number | null,
    infraKind: InfraKind | null,
    text: string,
    actor: Owner | number | null = null,
    transit: number | null = null,
    agent: AgentKind | null = null,
    extra: { target?: number | null; duration?: number | null; tone?: "auto" | "against"; strike?: StrikeNumbers } = {},
  ): void {
    const s = this.s;
    const actorId = actor === null ? null : this.pid(actor);
    const target = extra.target ?? null;
    const shown = extra.tone ? MockSim.viewerTone(kind, actorId, target, extra.tone === "against") : tone;
    s.events.push({
      index: s.next_event++,
      tick: s.tick,
      kind,
      tone: shown,
      body,
      infra: infraKind,
      actor: actorId === null ? null : this.rel(actorId),
      text,
      transit,
      agent,
      actor_id: actorId,
      target_id: target,
      ...(extra.duration != null ? { duration_ticks: extra.duration } : {}),
      ...(extra.strike ? { strike: { ...extra.strike } } : {}),
    });
    if (s.events.length > MAX_EVENTS) s.events.splice(0, s.events.length - MAX_EVENTS);
  }

  /** The engine's frame_event tone: what favours or hurts the actor, seen from the viewer (`against`: this one hurts its actor, as a withdrawal does). */
  private static viewerTone(kind: EventKind, actor: number | null, target: number | null, against = false): EventTone {
    const favours = !against && (FAVOURS_ACTOR.has(kind) || kind === "blockade_lifted");
    const disfavours = against || DISFAVOURS_ACTOR.has(kind);
    if ((favours && actor === YOU) || (disfavours && target === YOU)) return "good";
    if ((disfavours && actor === YOU) || (favours && target === YOU)) return "bad";
    return "info";
  }
}
