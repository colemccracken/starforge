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
 * stock, and incidents with a clock and a default answer.
 *
 * Stage 10: mining focus (yields, set_mining), recycling, fast probes, no
 * overdrive, no capital (a player is out the moment they hold no worlds),
 * relays built in, faster orbits. Saves from before it are refused.
 *
 * Stage 12: battles are fought in rounds (rounds.ts, the engine's kernel)
 * with stances, retreat, reinforcement and relief as the engine's
 * engagement.rs has them; blockade, hold, capture and settling follow a won
 * stage as before. A mine pauses (retools) when it switches material. Saves
 * without these fields load as having none.
 */
import type {
  Agent,
  AgentKind,
  Arsenal,
  AssaultOption,
  BattleForecast,
  Body,
  BodyKind,
  Command,
  Compute,
  CommandPreview,
  Condition,
  Contest,
  ContestOptions,
  Engagement,
  ExchangeOffer,
  ExpeditionOption,
  EventData,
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
  MiningOption,
  Model,
  Opening,
  OpeningStep,
  Orbit,
  Outcome,
  Owner,
  Personality,
  Player,
  ProjectOption,
  RaidOption,
  RecycleOption,
  Research,
  Resources,
  Rival,
  RivalTraining,
  SalvoResult,
  SiteKind,
  StageForecast,
  Stance,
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
import { SK, FULL, ROLES, furnacePct, generateSkirmish, maxLevel, rivalPlan, scaled, travelTicks, type ExpeditionKind } from "./skirmish";
import { generateTable, type TableGenBody } from "./table";
import * as M from "./mind";
import * as W from "./war";
import * as E from "./escalation";
import * as K from "./rounds";

interface MInfra {
  kind: InfraKind;
  level: number;
  max_level: number;
  condition: Condition | null;
  wear: number;
  project: { kind: "upgrade" | "repair" | "recycle"; remaining: number; total: number; /** A teardown's refund, fixed when it starts. */ refund?: Resources } | null;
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
  site?: SiteKind | null;
  garrison?: number;
  /** Tick at which a cut relay restores itself. */
  relay_restore?: number | null;
  /** An opponent's homeworld. */
  rival_home?: boolean;
  // --- war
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
  // --- stage 10
  /** The material its mine works; absent or null: the world's best (a new mine starts there). */
  mine?: Material | null;
  // --- stage 12 (absent in older saves: no battle, nothing waiting, the mine producing)
  /** A battle fought here in rounds (the engine's Garrison.battle). */
  battle?: MBattle | null;
  /** Challengers that arrived while another battle was fought here, in arrival order; they fight when it ends. */
  waiting?: Array<{ id: number; ships: number; troops: number }>;
  /** A landing paused while another sovereign challenges its escorts, and the tick it paused. */
  suspended?: { battle: MBattle; at: number } | null;
  /** Ticks of retooling left on the mine after a switch of material; it produces nothing meanwhile. */
  retool?: number;
}

/**
 * The siege of a world: the attacker holds orbit ("blockade"), and in a hold
 * its troops also hold the surface. Its forces are `ships` and `troops`, so
 * it is also the attacker's stationed forces there (the engine's Siege).
 */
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
  /** Stage 12: a landing failed, so troops that arrive wait aboard until `land` is ordered. Absent: false. */
  deferred?: boolean;
  /** Stage 12: the tick the hold began; its clock first runs the tick after (the engine's capture_at is the start plus the hold). */
  since?: number;
}

/**
 * Stage 12: a battle in rounds (the engine's Battle). The attacker's units
 * are `fleet`, except in a landing on a world it besieges, where they are
 * the siege's; the defender's are what it has stationed there (its garrison
 * when it holds the world, else its siege). Lines are read afresh each round,
 * so reinforcements, finished units and finished defences count from the
 * next one.
 */
interface MBattle {
  stage: "orbit" | "surface";
  attacker: number;
  defender: number;
  fleet: Forces;
  /** Units of the stage's kind on each side when it began. */
  start: [number, number];
  stance: [Stance, Stance];
  /** Damage carried over, in thousandths of a unit (the kernel's remainder). */
  remainder: [number, number];
  /** The tick the next round resolves. */
  next: number;
  rounds: number;
  last: K.Losses | null;
}

/** War is on (skirmish and full). Stage 10: no capital, collapse or relocation, so nothing else to keep. */
type WarState = Record<string, never>;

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
  /** Research in progress, in the order it was started (the order it is served). At most one per track. */
  projects: MProject[];
}

/** A save from before stage 11 held one project; it becomes a list of one (as the engine migrates its own). */
function migrateMind(mind: MindState | undefined): void {
  if (!mind || Array.isArray(mind.projects)) return;
  const old = mind as MindState & { project?: MProject | null };
  mind.projects = old.project ? [old.project] : [];
  delete old.project;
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

type MOutcome = Omit<Outcome, "winner_id" | "worlds"> &
  Partial<Pick<Outcome, "winner_id" | "worlds">> & {
    /** The viewer is out while two or more others play on (the engine's elimination): the sim keeps running until one of them wins. */
    elimination?: boolean;
  };

interface SkState {
  /** Every opponent, by id (2 upward). */
  bots: MBot[];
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
}

/** A stored event: ids are absent in saves from before more players; a salvo's numbers only on strike events (absent in older saves); structured data only where an event has it. */
type MEvent = Omit<GameEvent, "actor_id" | "target_id" | "strike" | "track" | "data"> & {
  actor_id?: number | null;
  target_id?: number | null;
  strike?: GameEvent["strike"];
  track?: TrackKind | null;
  data?: EventData | null;
};

/** Stage 10 changed the rules under every save: older ones are refused. */
export const SAVE_VERSION = 10;

export interface MockState {
  version: typeof SAVE_VERSION;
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
  "relay_cut",
  "strike_landed",
  "world_destroyed",
  "world_crippled",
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

/** Stage 12: the units a battle stage is fought with, and the stage's name in the engine's sentences. */
const unitOf = (stage: "orbit" | "surface"): "ships" | "troops" => (stage === "orbit" ? "ships" : "troops");
const stageName = (stage: "orbit" | "surface"): string => (stage === "orbit" ? "Orbit" : "Surface");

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
  shipyard_ring: "Builds warships. Each working level supports 4 warships.",
  military_works: "Trains ground forces. Each working level supports 6 ground forces.",
  ground_defense_site: "Adds 12 fixed landing defence per working level.",
  defense_lattice: "Adds 22 fixed orbital defence per working level.",
  sensor_array: "Extends sensor range by 95 per working level.",
  compute_platform: "Adds 38 datacenter capacity per level in orbit.",
  harvest_platform: "Adds 2 common and 2 volatiles per level. Gas giants yield twice the volatiles.",
};

/** The scripted rival's war, by personality: what it builds at its base, and when it starts to move. */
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
  const war = W.WAR_FAMILIES.includes(kind);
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
  mining_site: "Mining site",
  energy_producer: "Energy producer",
  datacenter: "Datacenter",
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
  /** The fleet whose arrival is being handled: the battle events it causes name its craft (the engine's arrival contact). Not saved. */
  private arriving: number | null = null;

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
        ? [infra("mining_site", 1), infra("energy_producer", 1), infra("datacenter", 1), infra("ground_defense_site", 1)]
        : [],
    }));
    return {
      version: SAVE_VERSION,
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
    const list = [infra("mining_site", 1, kind), infra("energy_producer", 1, kind), infra("datacenter", 1, kind)];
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
        forces: { ships: 0, troops: 0 },
        queue: [],
        contest: null,
        pacify_until: null,
        seen: null,
      };
    });
    const homeOf = (id: number) => gen.find((g) => g.home_of === id)!.id;
    return {
      version: SAVE_VERSION,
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
      mind: { agents: [], levels: {}, projects: [] },
      war: {},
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
    const st = parsed as { version?: unknown; bodies?: unknown } | null;
    if (!st || typeof st !== "object" || !Array.isArray(st.bodies)) {
      throw new SimError("bad_snapshot", "Snapshot is not a mock save.");
    }
    // stage 10 changed the rules under every save (the engine's own refusal, in its words)
    if (st.version !== SAVE_VERSION) throw new SimError("invalid_snapshot", "This save is from an earlier version of the game.");
    this.s = st as MockState;
    migrateMind(this.s.mind);
    this.pinnedWindows.clear();
    this.positions.clear();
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
      path: this.path(),
      incidents: this.incidentsView(),
      you: YOU,
      players: this.playersView(),
      exchange: this.exchangeView(),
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
      case "recycle": {
        const b = this.body(command.body);
        const f = b?.infra.find((i) => i.kind === command.infra);
        if (!b || !f || b.intel !== "owned") return fail("unknown_body", "Nothing to recycle there.");
        const opt = this.recycleOption(b, f);
        if (!opt) return fail("not_available", "That cannot be recycled.");
        if (!opt.enabled) return fail("not_available", opt.reason ?? "Not available.");
        if (opt.ticks <= 0) this.finishRecycle(b, f, opt.refund);
        else {
          f.project = { kind: "recycle", remaining: opt.ticks, total: opt.ticks, refund: { ...opt.refund } };
          this.emit("project_started", "info", b.id, f.kind, `Recycling of ${INFRA_NAMES[f.kind].toLowerCase()} started on ${b.name}.`);
        }
        break;
      }
      case "set_mining": {
        const b = this.body(command.body);
        if (!b || b.intel !== "owned") return fail("unknown_body", "Mines are set on your own worlds.");
        const opt = this.miningView(b)?.find((o) => o.material === command.material);
        if (!opt) return fail("not_available", "Build a mining site here first.");
        if (opt.active) break;
        if (!opt.enabled) return fail("not_available", opt.reason ?? "Not available.");
        b.mine = command.material;
        // stage 12: the mine retools, producing nothing for a while; switching again restarts the count
        b.retool = R.RETOOL_TICKS;
        this.emit("mining_changed", "info", b.id, "mining_site", `${b.name}'s mine now works ${MATERIAL_WORD[command.material]}.`, YOU, null, null, { data: { material: command.material } });
        break;
      }
      case "set_stance": {
        const b = this.body(command.body);
        const bt = b?.battle;
        if (!b || !bt || (bt.attacker !== YOU && bt.defender !== YOU)) return fail("military_order", "No active battle for your forces here.");
        if (command.stance !== "steady" && command.stance !== "press") return fail("military_order", "No such stance.");
        const i = bt.defender === YOU ? 1 : 0;
        if (bt.stance[i] === command.stance) return fail("military_order", "This stance is already ordered.");
        bt.stance[i] = command.stance;
        const other = i === 0 ? bt.defender : bt.attacker;
        this.battleEvent("stance_changed", b, YOU, other, bt.stage, `Ordered ${command.stance === "press" ? "Press" : "Steady"} for the next round.`);
        break;
      }
      case "retreat": {
        const b = this.body(command.body);
        const opt = b ? this.contestOptions(b, YOU)?.retreat : null;
        if (!b || !opt) return fail("military_order", "Only an attacking fleet here can retreat.");
        if (opt.reason) return fail("military_order", opt.reason);
        this.retreat(b, YOU, opt.destination!, opt.ticks!);
        break;
      }
      case "land": {
        const b = this.body(command.body);
        const opt = b ? this.contestOptions(b, YOU)?.land : null;
        if (!b || !opt?.enabled) return fail("military_order", "No troops are awaiting a landing order here.");
        b.contest!.deferred = false;
        this.beginBattle(b, YOU, this.oid(b)!, "surface", { ships: 0, troops: 0 });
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
        mind.projects.push({ track: command.track, target_level: level, progress: 0, required: lv.ticks, throughput: lv.throughput, paused: false, carry: 0 });
        this.emit("research_started", "info", null, null, `${rule.name} level ${level} research began.`, null, null, null, { track: command.track });
        this.updateTrainingStall();
        break;
      }
      case "cancel_research": {
        // the engine's rule and words: name the track, or leave it out only when one project runs
        const mind = s.mind;
        if (!mind) return fail("unavailable", "This match does not offer that action.");
        const track = command.track;
        let at: number;
        if (track) {
          at = mind.projects.findIndex((p) => p.track === track);
          if (at < 0) return fail("no_active_project", `${M.trackRule(track)?.name ?? track} has no research project to cancel.`);
        } else if (mind.projects.length === 1) at = 0;
        else if (!mind.projects.length) return fail("no_active_project", "There is no research project to cancel.");
        else return fail("research_track_required", "Choose a track to cancel when multiple research projects are in progress.");
        const [gone] = mind.projects.splice(at, 1);
        this.emit("research_cancelled", "info", null, null, `${M.trackRule(gone!.track)?.name ?? "Research"} abandoned. Progress and setup materials are lost.`, null, null, null, { track: gone!.track });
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
        // from and into the pool, or (every relay cut) a colony's own stores: the exchange is the player's, not a place's
        this.pay({ ...zero(), [command.give]: paid }, site);
        this.pay({ ...zero(), [command.get]: n }, site, -1);
        const traded = `Traded ${paid} ${command.give} for ${n} ${command.get}.`;
        if (site.connected) this.emit("exchange_made", "info", null, null, traded, YOU);
        else this.emit("exchange_made", "info", site.id, null, `${site.name}. ${traded}`, YOU);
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
    b.mine = null;
    b.retool = 0;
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

  /** Presets: a research project under way at a given progress, without its cost or checks; started after any already running. */
  debugResearch(track: TrackKind, progress: number): void {
    const mind = this.s.mind;
    const rule = M.trackRule(track);
    if (!mind || !rule) return;
    const level = (mind.levels[track] ?? 0) + 1;
    const lv = M.LEVELS[level - 1];
    if (!lv) return;
    mind.projects = mind.projects.filter((p) => p.track !== track);
    mind.projects.push({ track, target_level: level, progress, required: lv.ticks, throughput: lv.throughput, paused: false, carry: 0 });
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
    const hold = stage === "hold" ? this.holdTicks() : null;
    b.contest = { attacker: this.rel(id), attacker_id: id, stage, ships: f.ships, troops: f.troops, left: stage === "hold" ? left ?? hold : null, hold };
    b.connected = false;
    b.relay_restore = null;
    if (id === YOU && this.oid(b) !== null) this.see(b);
    this.defaultBesiegedIncident(b);
    this.updateTrainingStall();
  }

  /**
   * Presets (stage 12): forces of a player reaching a world now, as a fleet
   * does on arrival: a battle begins, is joined or waits; a siege or the
   * garrison takes them in.
   */
  debugArrive(bodyId: number, owner: Owner | number, f: Forces): void {
    const b = this.body(bodyId);
    if (!b || !this.war() || this.oid(b) === null) return;
    const id = this.pid(owner);
    this.arriveAtContest(b, id, { ...f });
    if (id === YOU) this.see(b);
  }

  /** Presets (stage 12): the battle at a world, fought until `rounds` rounds of the stage under way (or until it ends). */
  debugRounds(bodyId: number, rounds: number, max = 200): void {
    const b = this.body(bodyId);
    if (!b) return;
    this.runUntil(() => !b.battle || b.battle.rounds >= rounds, max);
  }

  /** Presets: a fleet in flight for any side, `elapsed` ticks after launch. */
  debugFleet(origin: number, destination: number, f: Forces, ticks: number, owner: Owner | number, elapsed = 0): MTransit {
    this.war();
    const t = this.launch("fleet", origin, destination, ticks, owner, { ...f });
    t.depart_tick -= elapsed;
    t.arrive_tick -= elapsed;
    return t;
  }

  /** Presets: a world's mine working `material` (as if set long ago). */
  debugMine(bodyId: number, material: Material): void {
    const b = this.body(bodyId);
    if (b) b.mine = material;
  }

  /** Presets: a recycle of a family under way, `left` ticks to go, as if ordered now (the refund it will pay is the option's). */
  debugRecycle(bodyId: number, kind: InfraKind, left: number): void {
    const b = this.body(bodyId);
    const f = b?.infra.find((x) => x.kind === kind);
    if (!b || !f || f.level < 1) return;
    const ticks = R.recycleTicks(f.level);
    f.project = { kind: "recycle", remaining: Math.max(1, Math.min(left, ticks)), total: ticks, refund: this.recycleRefund(b, f) };
  }

  /**
   * Presets: the world a player's last stand is on (stage 10): every other
   * world of theirs goes to `to` (a side or player id), as if taken long ago.
   */
  debugStrip(id: number, keep: number, to: Owner | number): void {
    for (const b of this.s.bodies) if (this.oid(b) === id && b.id !== keep) this.debugGive(b.id, to, { survey: true });
  }

  /** Presets: a world back to no one (its installations, forces and mine gone), known as surveyed. */
  debugRelease(bodyId: number): void {
    const b = this.body(bodyId);
    if (!b || this.homeOf(b) !== null) return;
    this.setOwner(b, null);
    b.infra = [];
    b.mine = null;
    b.retool = 0;
    b.forces = { ships: 0, troops: 0 };
    b.garrison = 0;
    b.contest = null;
    b.battle = null;
    b.waiting = [];
    b.suspended = null;
    b.intel = "surveyed";
  }

  /** Presets: whether a world would be in the viewer's sensor cover at tick `t`, holdings as they are now. */
  debugCovered(bodyId: number, t: number): boolean {
    const p = this.position(bodyId, t);
    return this.sensorCentres(t).some((c) => Math.hypot(c.p.x - p.x, c.p.y - p.y) <= c.r);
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

  /** Presets: a player out of the match at once, as if its last world had just been destroyed. */
  debugDefeat(id: number, by: number | null = null): void {
    if (!this.s.sk || !this.war()) return;
    if (id === YOU) this.defeatYou(by);
    else {
      const bot = this.bot(id);
      if (bot && bot.defeated_tick === null) this.defeat(bot, by);
    }
  }

  /** Presets: forget what the viewer knows of a world (never surveyed, never seen). */
  debugForget(bodyId: number): void {
    const b = this.body(bodyId);
    if (!b || b.intel === "owned") return;
    b.intel = "obscured";
    b.seen = null;
    delete b.known_owner;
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
          if (holder === YOU) this.emit("relay_restored", "good", b.id, null, `Relay on ${b.name} restored.`, YOU);
          else if (holder !== null && this.knownFoe(b) === holder) {
            this.emit("relay_restored", "info", b.id, null, `${this.who(holder)} restored the relay on ${b.name}.`, holder);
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
            const { kind, refund } = f.project;
            f.project = null;
            if (kind === "recycle") {
              this.finishRecycle(b, f, refund ?? this.recycleRefund(b, f));
              continue;
            }
            if (kind === "upgrade") {
              f.level += 1;
              if (f.condition === null) f.condition = "operational";
              // stage 12: a new mine starts at once, on the world's best material
              if (f.kind === "mining_site" && f.level === 1) b.retool = 0;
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
    // stage 12: this tick paid what was quoted (nothing from a retooling mine); the count runs down after it, as the engine's does
    for (const b of s.bodies) if (b.retool) b.retool -= 1;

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
        const cut = this.cutTicks();
        b.connected = false;
        b.relay_restore = s.tick + cut;
        this.breach(b);
        this.emit("raid_arrived", "good", b.id, null, `Raid reached ${b.name}.`, YOU, t.id, null, { target: holder });
        this.emit("relay_cut", "good", b.id, null, `Relay on ${b.name} cut. It is out of ${this.theRival(holder)}'s network.`, YOU, t.id, null, { target: holder, duration: cut });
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
    // stage 10C: the relay works from the moment of the claim; the new mine starts on the world's best material
    b.connected = true;
    b.mine = null;
    if (s.sk) {
      this.setOwner(b, YOU);
      b.infra = this.colonyInfra(b);
    } else {
      b.infra = [infra("mining_site", 1), infra("energy_producer", 0), infra("datacenter", 0)];
    }
    this.emit("claim_arrived", "good", b.id, null, `${b.name} claimed. Relay link established.`, null, t.id);
  }

  private colonyInfra(b: MBody): MInfra[] {
    const list = [infra("mining_site", 1, b.kind), infra("energy_producer", 0, b.kind), infra("datacenter", b.site === "dormant_array" ? 3 : 0, b.kind)];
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

  /** Every opponent, by id. */
  private bots(): MBot[] {
    return this.s.sk?.bots ?? [];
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
      b.mine = null;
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
      const cut = this.cutTicks();
      this.emit("raid_arrived", "bad", b.id, null, `${this.whose(by, "raid")} reached ${b.name}.`, by, t.id, null, { target: YOU });
      b.connected = false;
      b.relay_restore = s.tick + cut;
      this.breach(b);
      this.emit("relay_cut", "bad", b.id, null, `Relay on ${b.name} cut. It is out of your network.`, by, t.id, null, { target: YOU, duration: cut });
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
        : `${this.conquestText(winner)}`;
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

  /** The conquest sentence (stage 10): the last player holding a world wins. */
  private conquestText(winner: number): string {
    return winner === YOU ? "You hold the last worlds. The match ended by conquest." : `${this.who(winner)} holds the last worlds. The match ended by conquest.`;
  }

  /**
   * Stage 10: a player is out the moment they hold no worlds. `by` took the
   * last one (null: it was destroyed). Nothing happens alone (a solo game
   * has no one to lose to) or while they still hold a world.
   */
  private checkDefeat(loser: number | null, by: number | null): void {
    if (loser === null || !this.s.sk || this.seats() < 2 || !this.alive(loser)) return;
    if (this.s.bodies.some((b) => this.oid(b) === loser)) return;
    const captor = by === loser ? null : by;
    if (loser === YOU) this.defeatYou(captor);
    else this.defeat(this.bot(loser)!, captor);
  }

  /**
   * The engine's defeat: the player's runs end, its craft and sieges
   * disband, and any worlds left become remnants (blockades there go home).
   * Public: `target_id` the player who took the last world, or null. The
   * last player holding a world wins.
   */
  private defeat(bot: MBot, captor: number | null): void {
    const s = this.s;
    bot.worlds_at_defeat = this.rivalWorlds(bot.id).length;
    bot.defeated_tick = s.tick;
    bot.training = null;
    bot.harden = null;
    this.emit("player_defeated", "info", null, null, `${this.nameOf(bot.id)} was defeated.`, bot.id, null, null, { target: captor, tone: "auto" });
    this.neutralize(bot.id);
    this.checkLastSovereign();
  }

  /** The viewer is out: the match ends for it, the leader named as the winner. */
  private defeatYou(captor: number | null): void {
    const sk = this.s.sk!;
    if (sk.defeated || sk.outcome) return;
    sk.defeated = { tick: this.s.tick, worlds: this.rivalWorlds(YOU).length };
    this.s.training = null;
    const lead = this.leader() ?? this.bots()[0];
    if (!lead) return;
    this.emit("player_defeated", "bad", null, null, `${this.nameOf(YOU)} was defeated.`, YOU, null, null, { target: captor });
    // as for anyone: craft and sieges disband, worlds become remnants
    this.neutralize(YOU);
    // the counts at the end: the survivors' worlds held, yours 0; with two or more left the match goes on without you
    const elimination = this.liveBots().length >= 2;
    sk.outcome = { winner: "rival", winner_id: lead.id, path: "conquest", tick: this.s.tick, worlds: this.worldCounts(), ...(elimination ? { elimination } : {}) };
    // the engine announces a victory, not an elimination: while others play on, the end comes later
    if (!elimination) this.emit("match_lost", "bad", null, null, this.conquestText(lead.id), lead.id);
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
    // stage 12 (the engine's): its paused landings and waiting fleets are gone; its battles end, a challenger it was holding off waiting first in line
    const resume: MBody[] = [];
    for (const b of s.bodies) {
      const sus = b.suspended?.battle;
      if (sus && (sus.attacker === id || sus.defender === id)) b.suspended = null;
      if (b.waiting) b.waiting = b.waiting.filter((w) => w.id !== id);
      const bt = b.battle;
      if (bt && (bt.attacker === id || bt.defender === id)) {
        b.battle = null;
        if (bt.defender === id && bt.fleet.ships > 0) (b.waiting ??= []).unshift({ id: bt.attacker, ships: bt.fleet.ships, troops: bt.fleet.troops });
        resume.push(b);
      }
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
      // a fight between others here ends with the world (waiting fleets go home in releaseWaiting)
      b.battle = null;
      b.suspended = null;
      if (b.waiting?.length && !resume.includes(b)) resume.push(b);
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
      b.pacify_until = null;
      b.local = null;
      b.isolated = false;
      b.arsenal = undefined;
      b.mine = null;
      for (const x of b.infra) {
        x.project = null;
        if (x.level > 0 && x.condition !== "offline") {
          x.condition = "degraded";
          x.wear = Math.max(x.wear, R.WEAR_DEGRADED);
        }
      }
    }
    // the engine rewrites every viewer's record of the fallen player's worlds: unheld
    for (const b of s.bodies) if (b.known_owner === id) b.known_owner = null;
    for (const b of resume) this.releaseWaiting(b);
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

  /** A connected world with a working datacenter: where research and training happen (stage 10: no nexus). */
  private researchSite(): boolean {
    return this.owned().some((b) => b.infra.some((f) => f.kind === "datacenter" && f.level > 0 && f.condition !== "offline"));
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
      research: { projects: mind.projects.map((p) => p.throughput), site: this.researchSite() },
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
    // each project by itself, in the engine's words (the track's name for the project)
    mind.projects.forEach((p, i) => {
      const now = a.researchPaused[i] ?? false;
      if (p.paused === now) return;
      p.paused = now;
      const name = M.trackRule(p.track)?.name ?? "Research";
      if (now) shed.push(() => this.emit("research_paused", "warn", null, null, `${name} paused until its site and compute are available.`, null, null, null, { track: p.track }));
      else resume.push(() => this.emit("research_resumed", "good", null, null, `${name} resumed.`, null, null, null, { track: p.track }));
    });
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
    // every project that has its compute progresses, and the Research Director helps each one
    const director = this.agentStrength("research_director");
    const done: MProject[] = [];
    for (const p of mind.projects) {
      if (p.paused) continue;
      p.progress += 1;
      p.carry += director;
      while (p.carry >= 100) {
        p.carry -= 100;
        p.progress += 1;
      }
      if (p.progress >= p.required) done.push(p);
    }
    if (done.length) {
      mind.projects = mind.projects.filter((p) => !done.includes(p));
      for (const p of done) {
        mind.levels[p.track] = p.target_level;
        this.emit("research_completed", "good", null, null, `${M.trackRule(p.track)?.name ?? p.track} level ${p.target_level} is now in effect.`, null, null, null, { track: p.track });
      }
      this.reallocate();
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
    // one project per track; other tracks' projects are no bar (stage 11)
    if (this.s.mind?.projects.some((p) => p.track === track)) return `${M.trackRule(track)?.name ?? "This track"} already has a research project.`;
    if (track === "strategic_ordnance" && this.s.tier < E.ESC.ordnanceTier) return E.TEXT.ordnanceBlocked;
    if (this.s.tier < lv.tier) return `Reach model tier ${lv.tier} to research this level.`;
    if (this.waitingLoad(compute) || compute.free < lv.throughput) return `Needs ${lv.throughput} free throughput after higher-priority work.`;
    if (!this.researchSite()) return "Connect a world with a working datacenter.";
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
    const projects = mind.projects.map((p) => ({
      track: p.track,
      target_level: p.target_level,
      progress_ticks: p.progress,
      required_ticks: p.required,
      throughput: p.throughput,
      paused: p.paused,
    }));
    return {
      projects,
      active: projects[0] ?? null,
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
      if (this.blockaded(b) && W.ORBITAL.has(f.kind)) continue;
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
      // stage 10: the mine works one material at a time, at the world's yield of it; stage 12: nothing while it retools
      if (f.kind === "mining_site" && !this.retooling(b)) {
        const m = this.focusOf(b);
        income[m] += this.mineIncome(b, m, f.level, k);
      }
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
    if (this.s.mind && !ascension && !this.researchSite()) blockers.push("Needs a working datacenter on a connected world");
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
    return SK.sensorRadius + (this.blockaded(b) ? 0 : this.level(b, "sensor_array")) * W.WAR.sensorPerLevel;
  }

  private sensorCentres(t = this.s.tick): Array<{ p: Vec; r: number }> {
    return this.s.bodies
      .filter((b) => (this.s.sk ? this.oid(b) === YOU : b.intel === "owned"))
      .map((b) => ({ p: this.position(b.id, t), r: this.sensorRadius(b) }));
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
   * origin while it musters, and anything bound for any world of the
   * viewer's is seen once it is within the attack warning of arrival.
   */
  private transitVisible(t: MTransit): boolean {
    if (this.tOwner(t) === YOU || t.kind === "strike") return true;
    const now = this.s.tick;
    const dest = this.body(t.destination);
    if (dest && this.oid(dest) === YOU && t.arrive_tick - now <= W.WAR.attackWarning) return true;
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
    return { ...o, strength: this.raidStrengthAt(b), defence: this.knownOrbital(b) ?? 0, cut_ticks: this.cutTicks() };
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

  /** Families the player can build or raise here: the economy, and in a match every war family (stage 10C: the relay is built in). */
  private buildable(kind: InfraKind): boolean {
    return R.BUILDABLE.includes(kind) || (!!this.s.sk && W.WAR_FAMILIES.includes(kind));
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
    else if (f.project) reason = MockSim.busy(f);
    else if (f.condition === "degraded" || f.condition === "offline") reason = "Repair it before upgrading.";
    else if (W.needsMilitaryTier(f.kind) && this.s.tier < W.WAR.militaryTier) reason = "Reach Analytical to build military production.";
    else if (W.ORBITAL.has(f.kind) && f.level === 0 && slots.used >= slots.total) reason = `No free orbital slot: ${slots.used} of ${slots.total} in use.`;
    else if (this.blockaded(b) && W.ORBITAL.has(f.kind)) reason = "The blockade stops work in orbit.";
    else reason = shortfall(this.purse(b), cost);
    return { cost, ticks, enabled: reason === null, reason };
  }

  private upgradeOption(b: MBody, f: MInfra): ProjectOption | null {
    if (f.kind === "ascension_complex") return this.complexOption(b, f);
    if (f.kind === "strategic_arsenal") return this.arsenalOption(b, f);
    if (this.s.sk && W.WAR_FAMILIES.includes(f.kind)) return this.warUpgradeOption(b, f);
    if (!R.BUILDABLE.includes(f.kind) || f.level >= f.max_level) return null;
    const target = f.level + 1;
    const cost = R.upgradeCost(f.kind, target);
    const ticks = R.upgradeTicks(target, b.traits.build_capacity, b.traits.hazard);
    let reason: string | null = null;
    if (this.s.sk?.outcome) reason = ENDED;
    else if (f.project) reason = MockSim.busy(f);
    else if (f.condition === "degraded" || f.condition === "offline") reason = "Repair it before upgrading.";
    else reason = shortfall(this.purse(b), cost);
    return { cost, ticks, enabled: reason === null, reason };
  }

  /** Why a family with work under way takes no new order. */
  private static busy(f: MInfra): string {
    const k = f.project?.kind;
    return k === "repair" ? "Repairs under way." : k === "recycle" ? "It is being recycled." : "Already under way.";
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
        const m = this.focusOf(b);
        const cur = this.retooling(b) ? 0 : this.mineIncome(b, m, f.level, k);
        return { stat: m, current: cur, next: atMax ? cur : this.mineIncome(b, m, nextLevel, 1) };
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
      forces: war && !dead ? this.forcesView(b, ownerKnown) : null,
      orbital_slots: war && !dead && (owned || surveyed) ? this.slotsOf(b) : null,
      units: war && owned ? this.unitOptions(b) : null,
      contest: war && this.contestVisible(b) ? this.contestView(b) : null,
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
                recycle: this.recycleOption(b, f),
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
      feeds_rival_compute: sk && watched ? b.connected && !this.pacifying(b) : null,
      known_rival_arsenal: watched ? this.full && !!holder && this.baseOf(holder.id) === b && holder.warheads + holder.building > 0 : null,
      defence: sk && war && !dead ? this.defenceView(b) : null,
      intel_tick: sk ? known.tick : owned ? this.s.tick : null,
      last_salvo: this.strikes && b.impact ? { ...b.impact.salvo } : null,
      crippled: this.crippledView(b),
      mining: this.miningView(b),
      retooling_ticks: owned && this.retooling(b) ? b.retool! : null,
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

  /** The viewer sees fights on its own worlds, those it is party to, and others' inside its sensor cover (the engine's contest_view). */
  private contestVisible(b: MBody): boolean {
    const parties = this.contestParties(b);
    if (!parties) return false;
    return this.oid(b) === YOU || parties.attacker === YOU || parties.defender === YOU || this.inRange(b);
  }

  /** Who contests a world: the battle's sides, else the besieger and the holder; null when nobody does. */
  private contestParties(b: MBody): { attacker: number; defender: number } | null {
    const bt = b.battle;
    if (bt) return { attacker: bt.attacker, defender: bt.defender };
    const s = b.contest;
    const owner = this.oid(b);
    if (!s || owner === null) return null;
    return { attacker: this.cOwner(s), defender: owner };
  }

  /**
   * Body.contest (the engine's contest_view): the battle under way, else the
   * siege. During a relief the world's owner is the attacker and the hold's
   * clock may keep running, so `remaining_ticks` follows the siege, not the
   * stage. Orders only for a party.
   */
  private contestView(b: MBody): Contest | null {
    const parties = this.contestParties(b);
    if (!parties) return null;
    const bt = b.battle ?? null;
    const s = b.contest ?? null;
    const holding = s?.stage === "hold";
    const party = parties.attacker === YOU || parties.defender === YOU;
    const forces = bt ? { ...this.attackingForces(b, bt) } : s ? { ships: s.ships, troops: s.troops } : null;
    return {
      attacker: this.rel(parties.attacker),
      attacker_id: parties.attacker,
      stage: bt ? (bt.stage === "orbit" ? "orbit_battle" : "surface_battle") : holding ? "hold" : "blockade",
      remaining_ticks: holding ? s!.left : null,
      hold_ticks: holding ? (s!.hold ?? this.holdTicks()) : null,
      forces: forces ? { ships: forces.ships, troops: forces.troops } : null,
      engagement: bt ? this.engagementView(b, bt) : null,
      options: party ? this.contestOptions(b, YOU) : null,
    };
  }

  /** Contest.engagement: the lines as they stand for the next round, and the kernel's verdict from them. */
  private engagementView(b: MBody, bt: MBattle): Engagement {
    const x = this.lines(b, bt);
    const r = K.resolve(x);
    const next = Math.max(0, bt.next - this.s.tick);
    const side = (i: 0 | 1, id: number) => {
      const l = x.lines[i];
      return { id, units: l.units, units_at_start: bt.start[i], strength: K.strength(l), fixed: l.fixed, stance: l.stance };
    };
    return {
      stage: bt.stage,
      next_round_ticks: next,
      round_ticks: K.ROUND_TICKS,
      rounds: bt.rounds,
      attacker: side(0, bt.attacker),
      defender: side(1, bt.defender),
      forecast: { winner: r.win ? "attacker" : "defender", ticks: next + (r.rounds - 1) * K.ROUND_TICKS },
      last_round: bt.last ? { ...bt.last } : null,
    };
  }

  /**
   * Contest.options for a party `id` (the engine's): landing troops that wait
   * aboard after a failed landing; the attacker's retreat to the nearest
   * world it holds; the stance, changeable while a battle runs. Null for
   * anyone else.
   */
  private contestOptions(b: MBody, id: number): ContestOptions | null {
    const parties = this.contestParties(b);
    if (!parties || (parties.attacker !== id && parties.defender !== id)) return null;
    const bt = b.battle ?? null;
    const s = b.contest ?? null;
    const over = !!this.s.sk?.outcome;
    const attacking = parties.attacker === id;
    let retreat: ContestOptions["retreat"] = null;
    if (attacking) {
      const route = this.fallback(b, id);
      const ships = bt ? this.attackingForces(b, bt).ships : (s?.ships ?? 0);
      const reason = over ? ENDED : !route ? "No other owned world to return to." : ships === 0 ? "No escort remains in orbit." : null;
      retreat = { enabled: reason === null, reason, destination: route?.id ?? null, ticks: route?.ticks ?? null };
    }
    const landing = !bt && attacking && !!s && !!s.deferred && s.troops > 0 && s.ships > 0;
    return {
      land: landing ? { enabled: !over, reason: over ? ENDED : null } : null,
      retreat,
      stance: {
        current: bt ? bt.stance[bt.defender === id ? 1 : 0] : "steady",
        enabled: !!bt && !over,
        reason: over ? ENDED : bt ? null : "No battle round is pending.",
      },
    };
  }

  /** Where a retreating force falls back (the engine's fallback): the nearest other world its player holds, ties to the lowest id, and the cruise there. */
  private fallback(from: MBody, id: number): { id: number; ticks: number } | null {
    const now = this.s.tick;
    let best: { d: number; b: MBody } | null = null;
    for (const w of this.s.bodies) {
      if (w.id === from.id || w.destroyed || this.oid(w) !== id) continue;
      const d = this.distanceAt(from, w, now);
      if (!best || d < best.d || (d === best.d && w.id < best.b.id)) best = { d, b: w };
    }
    return best ? { id: best.b.id, ticks: this.cruiseTicks(from, best.b) } : null;
  }

  /**
   * An opponent's run as the viewer may know it: the winning run and an
   * ascension are public in full; earlier runs once any of that player's
   * worlds is surveyed or in sensor range (stage 10).
   */
  private trainingView(r: MBot): RivalTraining | null {
    const t = r.training;
    if (!t) return null;
    const spec = this.spec(t.target_tier);
    const surveyed = this.watchesWorldOf(r.id) || t.kind === "ascension" || t.target_tier >= this.finalTier;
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

  /** Stage 10's intel rule: any of that player's worlds is surveyed or in sensor range. */
  private watchesWorldOf(id: number): boolean {
    return this.s.bodies.some((b) => this.oid(b) === id && !b.destroyed && (b.intel === "surveyed" || this.inRange(b)));
  }

  /** An opponent's homeworld once the viewer has found it (surveyed, sighted, in range or taken): a label only (stage 10). */
  private knownHome(r: MBot): number | null {
    if (r.defeated_tick !== null) return null;
    const home = this.s.bodies.find((b) => this.homeOf(b) === r.id);
    if (!home) return null;
    return home.intel !== "obscured" || this.s.sk!.sighted.includes(home.id) || this.oid(home) === YOU || this.inRange(home) ? home.id : null;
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
    };
  }

  /** Every player in seat order, as public or known to the viewer. */
  private playersView(): Player[] {
    const s = this.s;
    const sk = s.sk;
    const home = s.bodies.find((b) => this.homeOf(b) === YOU);
    const me: Player = {
      id: YOU,
      name: this.nameOf(YOU),
      you: true,
      colour: 0,
      personality: null,
      model: { tier: s.tier, name: tierName(s.tier) },
      worlds: sk ? this.rivalWorlds(YOU).length : s.bodies.filter((b) => b.intel === "owned").length,
      home: sk?.defeated ? null : (home?.id ?? null),
      training: null,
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
        defeated: r.defeated_tick !== null,
        defeated_tick: r.defeated_tick,
      })),
    ];
  }

  /**
   * What the exchange trades against (stage 10: it is the player's, not a
   * place's): the connected pool (booked at the lowest-id connected world)
   * or, with every relay cut, the stores of the colony with the most local
   * stock (ties to the lowest id). Undefined with no world to trade from.
   */
  private exchangeSite(): MBody | undefined {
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
    if (this.s.tier < 2) return "Reach Analytical to use the exchange.";
    return null;
  }

  /** The six ordered offers, null only in the opening, trading against what `exchangeSite` draws on. */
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
    if (!offers) return "This match has no exchange.";
    if (give === get) return "Choose two different materials.";
    const offer = offers.find((o) => o.give === give && o.get === get);
    if (!offer) return "Choose two different materials.";
    if (offer.reason) return offer.reason;
    if (!Number.isFinite(amount) || Math.floor(amount) !== amount || amount <= 0 || amount > offer.max) return "Choose a positive amount within the exchange limit.";
    return null;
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
      track: e.track ?? null,
      data: e.data ? { ...e.data } : null,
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

  /** War state: present in every skirmish and full match (created on first use for hand-built states). */
  private war(): WarState | null {
    const s = this.s;
    if (!s.sk) return null;
    if (!s.war) {
      s.war = {};
      for (const b of s.bodies) {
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

  /**
   * Where a player's forces gather and its salvos leave from (the scripted
   * opponents' habit, not a rule: stage 10 has no capital): its homeworld
   * while it holds it, else its world with the most stationed forces, ties
   * to the lowest id.
   */
  private baseOf(id: number): MBody | undefined {
    const worlds = this.s.bodies.filter((b) => this.oid(b) === id && !b.destroyed);
    const home = worlds.find((b) => this.homeOf(b) === id);
    if (home) return home;
    const size = (b: MBody) => this.forcesOf(b).ships + this.forcesOf(b).troops;
    return worlds.sort((a, b) => size(b) - size(a) || a.id - b.id)[0];
  }

  /** Stage 10: the material a world's mine works (a new mine starts on the world's best). */
  private focusOf(b: MBody): Material {
    return b.mine ?? R.bestMaterial(b.traits.yields);
  }

  /** What a mine at `b` brings in per tick working `m`, at `level` and output factor `k`: the world's yield of it, its role, and a deep vein's triple rare. */
  private mineIncome(b: MBody, m: Material, level: number, k: number): number {
    let per = R.minePerLevel(m, b.traits.yields[m]);
    if (this.s.sk) per = (per * ROLES[b.kind].minePct) / 100;
    if (this.s.sk && m === "rare" && b.site === "deep_vein") per *= R.DEEP_VEIN;
    return Math.floor(level * per * k);
  }

  /** Body.mining: an owned world's mine, one option per material in order; null without a built mine. */
  private miningView(b: MBody): MiningOption[] | null {
    if (b.intel !== "owned" || b.destroyed || (this.s.sk && this.oid(b) !== YOU)) return null;
    const f = b.infra.find((x) => x.kind === "mining_site");
    if (!f || f.level < 1) return null;
    const k = R.conditionFactor(f.condition) * (this.pacifying(b) ? 0.5 : 1);
    const on = this.focusOf(b);
    const reason = this.s.sk?.outcome ? ENDED : null;
    return MATERIALS.map((m) => ({
      material: m,
      income: { ...zero(), [m]: this.mineIncome(b, m, f.level, k) },
      active: m === on,
      enabled: reason === null,
      reason,
      // stage 12: what switching to it would cost in idle ticks; nothing for the material it works
      retool_ticks: m === on ? 0 : R.RETOOL_TICKS,
    }));
  }

  /** Stage 12: the mine is retooling after a switch, producing nothing. */
  private retooling(b: MBody): boolean {
    return (b.retool ?? 0) > 0;
  }

  /** Everything spent building a family to its level, at this match's prices. */
  private spentOn(f: MInfra): Resources {
    let total = zero();
    for (let lv = 1; lv <= f.level; lv++) {
      const c =
        f.kind === "ascension_complex"
          ? M.ASCENSION_COMPLEX_COST
          : f.kind === "strategic_arsenal"
            ? E.ESC.arsenal.cost[lv - 1]
            : this.s.sk && W.WAR_FAMILIES.includes(f.kind)
              ? W.warPrice(f.kind, lv)
              : R.upgradeCost(f.kind, lv);
      if (c) total = add(total, c);
    }
    return total;
  }

  /** What recycling gives back: a fixed share of everything spent, whole units. */
  private recycleRefund(_b: MBody, f: MInfra): Resources {
    const spent = this.spentOn(f);
    const share = (n: number) => Math.floor((n * R.RECYCLE_SHARE) / 100);
    return { common: share(spent.common), volatiles: share(spent.volatiles), rare: share(spent.rare) };
  }

  /**
   * Infra.recycle (stage 10): every built installation of the player's that
   * this match lets them build again; null otherwise. Disabled while work is
   * under way on it, while the world is under attack, while it hosts the
   * running ascension or holds warheads, and while units of its kind are in
   * production there.
   */
  private recycleOption(b: MBody, f: MInfra): RecycleOption | null {
    if (f.level < 1 || b.intel !== "owned" || b.destroyed || (this.s.sk && this.oid(b) !== YOU)) return null;
    const rebuildable = this.buildable(f.kind) || (f.kind === "ascension_complex" && this.full) || (f.kind === "strategic_arsenal" && this.strikes);
    if (!rebuildable) return null;
    const run = this.s.training;
    const a = b.arsenal;
    let reason: string | null = null;
    if (this.s.sk?.outcome) reason = ENDED;
    else if (f.project) reason = f.project.kind === "recycle" ? "It is being recycled." : "Work is under way on it.";
    else if (b.contest || b.battle) reason = "This world is under attack.";
    else if (f.kind === "ascension_complex" && run?.kind === "ascension" && run.site === b.id) reason = "It hosts the running ascension.";
    else if (f.kind === "strategic_arsenal" && a && a.building !== null) reason = E.TEXT.warheadBuilding;
    else if (f.kind === "strategic_arsenal" && a && a.warheads > 0) reason = "The arsenal still holds warheads.";
    else if ((f.kind === "shipyard_ring" || f.kind === "military_works") && this.queueOf(b).some((u) => FACTORY[u.unit] === f.kind)) reason = "Units are in production here.";
    return { refund: this.recycleRefund(b, f), ticks: R.recycleTicks(f.level), enabled: reason === null, reason };
  }

  /** A teardown ends: the family is back at level 0 (built again from scratch), its berth or site free, the refund in. */
  private finishRecycle(b: MBody, f: MInfra, refund: Resources): void {
    f.project = null;
    f.level = 0;
    f.condition = null;
    f.wear = 0;
    f.outage_until = null;
    this.mend(b, f.kind);
    if (f.kind === "mining_site") {
      b.mine = null;
      b.retool = 0;
    }
    if (f.kind === "strategic_arsenal") b.arsenal = undefined;
    const esc = this.s.esc;
    if (esc) esc.incidents = esc.incidents.filter((i) => !(i.body === b.id && i.infra === f.kind));
    this.pay(refund, b, -1);
    this.emit("infra_recycled", "good", b.id, f.kind, `${INFRA_NAMES[f.kind]} on ${b.name} recycled. Recovered ${E.amounts(refund)}.`, YOU);
    this.updateTrainingStall();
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

  /** Fixed landing defence: ground defence sites; nothing while pacifying (stage 10: every world alike). */
  private fixedDefence(b: MBody): number {
    if (this.pacifying(b)) return 0;
    return this.level(b, "ground_defense_site") * W.WAR.groundDefencePerLevel;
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

  /** The hold an attacker must keep: the same at every world (stage 10). */
  private holdTicks(): number {
    return W.WAR.holdTicks;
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

  /** How long a raid cuts a relay (stage 10C: relays have no levels). */
  private cutTicks(): number {
    return W.WAR.raidCutTicks;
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

  /** A fleet order's time to arrival: a fleet bound for a world its sender does not hold (and is not fighting at) musters at its origin until the attack warning. */
  private fleetTicks(from: MBody, to: MBody, sender: number, t = this.s.tick): number {
    const cruise = this.cruiseTicks(from, to, t);
    // stage 12: a party already fighting at the destination has given away its approach
    const bt = to.battle;
    const open = this.oid(to) === sender || (!!bt && (bt.attacker === sender || bt.defender === sender));
    return open ? cruise : Math.max(cruise, W.WAR.attackWarning);
  }

  /** Support for one unit kind, empire-wide: what working factories allow, and what exists (stationed, besieging, fighting, waiting, flying, queued). */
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
      // stage 12: a fleet fighting here, and one waiting its turn
      if (b.battle && b.battle.attacker === owner) used += b.battle.fleet[key];
      for (const w of b.waiting ?? []) if (w.id === owner) used += w[key];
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

  /**
   * A direct fleet order, as the engine judges it (fleet_validation): from one
   * of your worlds or from a siege you hold (a withdrawal), to any surveyed or
   * owned world that is not the origin. Stage 12: an attacker in a battle at a
   * world it does not hold leaves only by retreat, and a fleet bound for a
   * battle joins it (the forecast says how that battle then ends).
   */
  private fleetPlan(originId: number, targetId: number, f: Forces): CommandPreview {
    const s = this.s;
    const no = (reason: string, ticks: number | null = null, forecast: BattleForecast | null = null): CommandPreview => ({ enabled: false, reason, cost: zero(), ticks, forecast });
    const origin = this.body(originId);
    const target = this.body(targetId);
    if (!s.sk || !this.war()) return no("This match has no fleets.");
    if (s.sk.outcome) return no(ENDED);
    if (!origin || !target) return no("No such world.");
    const mine = origin.intel === "owned" && this.oid(origin) === YOU;
    const besieging = !mine && !!origin.contest && this.cOwner(origin.contest) === YOU;
    if (!mine && !besieging) return no("Choose your own world or a fleet holding a blockade.");
    const ticks = target.id === origin.id ? null : this.fleetTicks(origin, target, YOU);
    if (!mine && origin.battle?.attacker === YOU) return no("Use retreat to break off this engagement.", ticks);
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
    const muster = ticks !== null && ticks > this.cruiseTicks(origin, target);
    const say = (detail: string) => (muster ? `${detail} The fleet musters at its origin before departure.` : detail);
    if (!ownTarget && this.knownFoe(target) === null) return { ...base, forecast: null, detail: say("Survey the neutral world and return to base. Flights cannot be recalled.") };
    const forecast = ownTarget ? this.ownForecast(target, f) : this.attackForecast(target, f);
    return { ...base, forecast, detail: say(forecast ? "Fight for orbit on arrival. Flights cannot be recalled." : "Reinforce the destination. Flights cannot be recalled.") };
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
   * The engine's forecast for an attack (fleet_forecast), from what the viewer
   * knows now: unknown when it has never observed the target; joining a
   * battle it is fighting there, how that battle ends; joining its own siege,
   * the siege's forces with the fleet, against what still defends (and the
   * hold's time left); against a third party's blockade, that fleet in orbit
   * and then the holder's surface.
   */
  private attackForecast(target: MBody, f: Forces): BattleForecast {
    const me = this.strengths(YOU);
    const { def, stale, known } = this.knownDefenders(target);
    if (!known) return W.unknownForecast(f, me);
    const join = this.joinForecast(target, YOU, f);
    if (join) return join;
    const own = target.contest && this.cOwner(target.contest) === YOU ? target.contest : null;
    const fleet = own ? { ships: f.ships + own.ships, troops: f.troops + own.troops } : f;
    let k = def;
    if (own && own.ships > 0) k = { ...k, ships: 0, lattice: 0 };
    if (own?.stage === "hold") k = { ...k, troops: 0, fixed: 0 };
    const hold = own?.stage === "hold" ? (own.left ?? this.holdTicks()) : this.holdTicks();
    const core = W.battle(fleet, k, hold, me);
    let summary = W.summary(core, fleet, me);
    if (own?.deferred && fleet.troops > 0) summary += " Troops wait aboard until you order a landing.";
    return { ...core, summary, stale };
  }

  /** A fleet bound for your own world: how the battle there ends if it joins, or the relief of a siege; null when it simply reinforces. */
  private ownForecast(target: MBody, f: Forces): BattleForecast | null {
    const join = this.joinForecast(target, YOU, f);
    if (join) return join;
    const c = target.contest;
    return c && this.cOwner(c) !== YOU ? this.reliefForecast(target, f) : null;
  }

  /**
   * The engine's join_forecast: a fleet of `id`'s reaching a battle it is
   * party to, added to its line for the next round, and the kernel run from
   * there. The stage's numbers are from that side's point of view.
   */
  private joinForecast(b: MBody, id: number, arrivals: Forces): BattleForecast | null {
    const bt = b.battle;
    if (!bt || (bt.attacker !== id && bt.defender !== id)) return null;
    const unit = unitOf(bt.stage);
    const side = bt.defender === id ? 1 : 0;
    const x = this.lines(b, bt);
    x.lines[side] = { ...x.lines[side], units: x.lines[side].units + arrivals[unit] };
    const r = K.resolve(x);
    const own = r.win === (side === 0);
    const lost = [r.losses.attacker_lost, r.losses.defender_lost];
    const stage: StageForecast = {
      attack: K.strength(x.lines[side]),
      defence: K.strength(x.lines[1 - side]!),
      defence_known: true,
      attacker_wins: own,
      ticks: Math.max(0, bt.next - this.s.tick) + (r.rounds - 1) * K.ROUND_TICKS,
      attacker_losses: { ships: 0, troops: 0, [unit]: lost[side] },
      defender_losses: { ships: 0, troops: 0, [unit]: lost[1 - side] },
    };
    const result: BattleForecast["result"] = !own
      ? bt.stage === "orbit"
        ? "repelled_in_orbit"
        : "repelled_on_surface"
      : id === this.oid(b)
        ? "relieved"
        : bt.stage === "orbit"
          ? "blockade"
          : "occupation";
    return {
      orbit: bt.stage === "orbit" ? stage : null,
      surface: bt.stage === "surface" ? stage : null,
      result,
      hold_ticks: null,
      cut_ticks: null,
      summary: `If the reinforcements join the next round, your side ${own ? "wins" : "loses"} the ${stageName(bt.stage)} stage in ${stage.ticks} ticks.`,
      stale: false,
    };
  }

  /**
   * Relief of your own besieged world, as the engine forecasts it: the relief
   * fleet against the besieger's warships in orbit (no lattice: the blockade
   * holds it), then against occupiers on the surface during a hold.
   */
  private reliefForecast(target: MBody, f: Forces): BattleForecast {
    const c = target.contest!;
    const me = this.strengths(YOU);
    const them = this.strengths(this.cOwner(c));
    const holding = c.stage === "hold";
    const core = W.battle(f, { ships: c.ships, troops: holding ? c.troops : 0, lattice: 0, fixed: 0 }, this.holdTicks(), me, them);
    const text =
      core.result === "repelled_in_orbit"
        ? "Relief fails in orbit."
        : core.result === "repelled_on_surface"
          ? "Orbit reopens. Surviving occupiers remain isolated."
          : core.result === "occupation"
            ? "Relief wins orbit and surface."
            : "Relief reopens orbit. Any surviving occupiers remain isolated.";
    const result: BattleForecast["result"] =
      core.result === "repelled_in_orbit" ? core.result : holding && c.troops > 0 && !core.surface?.attacker_wins ? "blockade_broken" : "relieved";
    const summary = `${text} Orbital strength ${me.ship * f.ships} against ${c.ships * them.ship}. Flights cannot be recalled.`;
    return { ...core, result, hold_ticks: null, summary, stale: false };
  }

  /**
   * Launch a fleet (any player) from a world or from a siege it is leaving.
   * Stage 12: a defender leaving a battle takes one volley on the way out
   * (the engine's evacuation) and a besieger leaving a siege the garrison's
   * fire; what survives flies. Null when no escort survives.
   */
  private dispatch(originId: number, targetId: number, f: Forces, ticks: number, sender: number): MTransit | null {
    const origin = this.body(originId)!;
    const target = this.body(targetId)!;
    const departing = this.evacuation(origin, sender, f);
    const c = origin.contest;
    if (this.oid(origin) !== sender && c && this.cOwner(c) === sender) {
      c.ships -= f.ships;
      c.troops -= f.troops;
      // the landing party left with its escort: the occupation is over
      const abandoned = c.stage === "hold" && c.troops <= 0;
      if (abandoned) {
        c.stage = "blockade";
        c.troops = 0;
        c.left = null;
        c.hold = null;
      }
      if (abandoned || c.ships <= 0) this.warEvent("siege_withdrawn", origin, sender, this.oid(origin), "The besieging fleet withdrew its forces.");
      if (c.ships <= 0 && !origin.battle) {
        origin.contest = null;
        this.reopen(origin, sender);
      }
    } else {
      const here = this.forcesOf(origin);
      here.ships -= f.ships;
      here.troops -= f.troops;
    }
    if (departing.ships <= 0) return null;
    const cruise = this.cruiseTicks(origin, target);
    const t = this.launch("fleet", originId, targetId, ticks, sender, { ...departing });
    t.depart_tick = this.s.tick + Math.max(0, ticks - cruise);
    if (sender === YOU) {
      const holder = this.knownFoe(target);
      this.emit("fleet_launched", "info", target.id, null, `${target.name}. Fleet launched with ${this.manifest(departing)}. Flights cannot be recalled.`, YOU, t.id, null, { target: holder, duration: ticks });
    }
    return t;
  }

  /**
   * What leaves a world under fire (the engine's evacuation): a battle's
   * defender takes one volley from the attacker's line on the units of the
   * stage's kind; a besieger leaving its siege takes the garrison's fire on
   * its warships; anyone else leaves untouched.
   */
  private evacuation(b: MBody, id: number, f: Forces): Forces {
    const bt = b.battle;
    if (!bt || bt.defender !== id) {
      const c = b.contest;
      return c && this.oid(b) !== id && this.cOwner(c) === id ? this.siegeDeparture(b, id, f) : { ...f };
    }
    const unit = unitOf(bt.stage);
    const x = this.lines(b, bt);
    const leaving: K.Line = { ...x.lines[1], units: f[unit] };
    const [hits, carry] = K.hits(x.lines[0], leaving, bt.remainder[1]);
    if (leaving.units > 0) bt.remainder[1] = carry;
    this.battleEvent("battle_retreat", b, id, bt.attacker, bt.stage, `Evacuated under fire, losing ${hits} units.`, { attacker_lost: 0, defender_lost: hits });
    return { ...f, [unit]: f[unit] - hits };
  }

  /** A besieger's warships leaving orbit take one volley from the garrison's warships (the engine's siege_departure). */
  private siegeDeparture(b: MBody, id: number, f: Forces): Forces {
    const owner = this.oid(b);
    const garrison: K.Line = { units: this.forcesOf(b).ships, unit: this.strengths(owner ?? 2).ship, fixed: 0, stance: "steady" };
    const [lost] = K.hits(garrison, { units: f.ships, unit: this.strengths(id).ship, fixed: 0, stance: "steady" }, 0);
    return { ships: f.ships - lost, troops: f.troops };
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
  private warEvent(
    kind: EventKind,
    b: MBody,
    actor: number,
    target: number | null,
    text: string,
    transit: number | null = null,
    duration: number | null = null,
    against = false,
    data: EventData | null = null,
  ): void {
    if (!this.witnessed(b, actor, target)) return;
    this.emit(kind, "info", b.id, null, `${b.name}. ${text}`, actor, transit, null, { target, duration, tone: against ? "against" : "auto", data });
  }

  /**
   * A battle notice (the engine's battle_notice): "{actor} facing {other}.
   * {detail}", with the stage (and on rounds the losses) in `data`; during an
   * arrival, the arriving craft.
   */
  private battleEvent(
    kind: EventKind,
    b: MBody,
    actor: number,
    other: number,
    stage: "orbit" | "surface" | null,
    detail: string,
    losses: K.Losses | null = null,
    duration: number | null = null,
  ): void {
    const data: EventData | null = stage ? { stage, ...(losses ? { attacker_lost: losses.attacker_lost, defender_lost: losses.defender_lost } : {}) } : null;
    this.warEvent(kind, b, actor, other, `${this.nameOf(actor)} facing ${this.nameOf(other)}. ${detail}`, this.arriving, duration, false, data);
  }

  /** A siege's warships hold orbit (the engine's blockaded): orbital installations stop and the relay is cut. Occupiers whose escorts are gone do not. */
  private blockaded(b: MBody): boolean {
    return !!b.contest && b.contest.ships > 0;
  }

  /** A party to the fighting here: the battle's sides, or the besieger. */
  private fighting(b: MBody, id: number): boolean {
    const bt = b.battle;
    return (!!bt && (bt.attacker === id || bt.defender === id)) || (!!b.contest && this.cOwner(b.contest) === id);
  }

  /** A fleet reaches its destination (the engine's arrive_fleet): its own quiet world takes it in, an unheld world is a flyby, anything else is a contest. */
  private fleetArrive(t: MTransit, b: MBody): void {
    const by = this.tOwner(t);
    if (!this.alive(by)) return;
    const f = t.forces ?? (t.kind === "assault" ? { ships: 3, troops: 4 } : { ships: 0, troops: 0 });
    const holder = this.oid(b);
    const seen = by === YOU || holder === YOU || this.fighting(b, YOU) || (this.seats() > 2 && this.inRange(b));
    if (seen) this.emit("fleet_arrived", "info", b.id, null, `${b.name}. Fleet arrived with ${this.manifest(f)}.`, by, t.id, null, { target: holder !== by ? holder : null });
    const peaceful = !b.contest && !b.battle;
    if (holder === by && peaceful) {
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
    this.arriving = t.id;
    this.arriveAtContest(b, by, { ...f });
    this.arriving = null;
    if (by === YOU && !this.decided) this.see(b);
  }

  /**
   * Forces of `id` reaching a contested or defended world (the engine's
   * arrive_at_contest). A party to the battle here joins its line. Anyone
   * else arriving during a landing challenges the escorts in orbit (the
   * landing pauses); during any other battle it waits its turn. With no
   * battle: a besieger's reinforcements join its siege (and land, unless a
   * landing failed or one holds the surface); anyone else challenges the
   * siege's escorts in orbit (the owner as the attacker: a relief); the owner
   * reinforces its garrison; an attacker fights the garrison for orbit.
   */
  private arriveAtContest(b: MBody, id: number, f: Forces): void {
    const owner = this.oid(b);
    if (owner === null) return;
    const bt = b.battle;
    if (bt) {
      if (bt.attacker === id || bt.defender === id) {
        const other = bt.attacker === id ? bt.defender : bt.attacker;
        const units = bt.attacker === id ? this.attackingForces(b, bt) : this.stationed(b, id);
        units.ships += f.ships;
        units.troops += f.troops;
        this.battleEvent("battle_reinforced", b, id, other, bt.stage, `${this.manifest(f)} joined the battle.`);
      } else if (this.fromSiege(b, bt)) {
        b.battle = null;
        b.suspended = { battle: bt, at: this.s.tick };
        this.beginBattle(b, id, bt.attacker, "orbit", f);
      } else {
        // simultaneous challengers fight in arrival order
        (b.waiting ??= []).push({ id, ships: f.ships, troops: f.troops });
      }
      return;
    }
    const s = b.contest;
    if (s) {
      const by = this.cOwner(s);
      if (by === id && s.ships > 0) {
        s.ships += f.ships;
        s.troops += f.troops;
        if (!s.deferred && s.stage !== "hold" && s.troops > 0) this.beginBattle(b, id, owner, "surface", { ships: 0, troops: 0 });
        return;
      }
      if (by !== id && (s.ships > 0 || id === owner)) {
        this.beginBattle(b, id, by, "orbit", f);
        return;
      }
    }
    if (id === owner) {
      const here = this.forcesOf(b);
      here.ships += f.ships;
      here.troops += f.troops;
    } else this.beginBattle(b, id, owner, "orbit", f);
  }

  /** A battle begins (the engine's begin_battle): its first round in one round's time; with nothing to fight, the stage is decided at once. */
  private beginBattle(b: MBody, attacker: number, defender: number, stage: "orbit" | "surface", fleet: Forces): void {
    const bt: MBattle = {
      stage,
      attacker,
      defender,
      fleet: { ...fleet },
      start: [0, 0],
      stance: ["steady", "steady"],
      remainder: [0, 0],
      next: this.s.tick + K.ROUND_TICKS,
      rounds: 0,
      last: null,
    };
    const x = this.lines(b, bt);
    bt.start = [x.lines[0].units, x.lines[1].units];
    if (K.strength(x.lines[1]) === 0) {
      this.finishStage(b, bt, K.strength(x.lines[0]) > 0);
      return;
    }
    this.battleEvent("battle_started", b, attacker, defender, stage, `The ${stageName(stage)} battle began.`);
    b.battle = bt;
  }

  /** A round falls due (the engine's advance_battle): one volley, losses off both lines, and the stage decided when a line breaks. */
  private advanceBattle(b: MBody): void {
    const bt = b.battle;
    if (!bt || bt.next > this.s.tick) return;
    b.battle = null;
    const x = this.lines(b, bt);
    const { losses, winner } = K.volley(x);
    const unit = unitOf(bt.stage);
    const a = this.attackingForces(b, bt);
    a[unit] = Math.max(0, a[unit] - losses.attacker_lost);
    const d = this.stationed(b, bt.defender);
    d[unit] = Math.max(0, d[unit] - losses.defender_lost);
    bt.rounds += 1;
    bt.last = { ...losses };
    bt.remainder = [...x.remainder];
    this.battleEvent("battle_round", b, bt.attacker, bt.defender, bt.stage, `Round ${bt.rounds} cost the attackers ${losses.attacker_lost} and the defenders ${losses.defender_lost}.`, losses);
    if (winner !== null) {
      this.finishStage(b, bt, winner);
      this.releaseWaiting(b);
    } else {
      bt.next = this.s.tick + K.ROUND_TICKS;
      b.battle = bt;
    }
  }

  /**
   * A stage is decided (the engine's finish_stage). Orbit won by a relief:
   * the siege is gone unless occupiers hold the surface, and the relief's
   * troops fight them if it brought any. Orbit won by an attacker: its siege
   * (with any it already had) blockades, and its troops land unless it
   * already holds the surface. Surface: a relief drives the occupiers out or
   * joins the garrison; an attacker repelled keeps its escorts in orbit with
   * further troops waiting aboard; an attacker winning begins the hold.
   */
  private finishStage(b: MBody, bt: MBattle, win: boolean): void {
    const owner = this.oid(b)!;
    const relief = owner === bt.attacker;
    const report = (kind: EventKind, detail: string, of: MBattle = bt, duration: number | null = null) => this.battleEvent(kind, b, of.attacker, of.defender, of.stage, detail, null, duration);
    if (bt.stage === "orbit") report(win ? "orbit_won" : "orbit_lost", win ? "Orbit secured." : "Fleet repelled in orbit.");
    else report(win ? "landing_won" : "landing_lost", win ? "The landing force secured the surface." : "The landing was repelled.");
    if (bt.stage === "orbit" && win && b.suspended) {
      const landing = b.suspended.battle;
      b.suspended = null;
      report("landing_lost", "The landing force surrendered after losing its escorts.", landing);
    }
    if (bt.stage === "orbit" && win) {
      if (relief) {
        const s = b.contest;
        const occupied = !!s && s.stage === "hold" && s.troops > 0;
        if (!occupied) b.contest = null;
        report("blockade_lifted", "Relief reopened orbit.");
        this.reconnect(b);
        if (occupied && bt.fleet.troops > 0) this.beginBattle(b, bt.attacker, bt.defender, "surface", bt.fleet);
        else {
          const here = this.forcesOf(b);
          here.ships += bt.fleet.ships;
          here.troops += bt.fleet.troops;
        }
      } else {
        const prior = b.contest && this.cOwner(b.contest) === bt.attacker ? b.contest : null;
        const occupied = prior?.stage === "hold";
        const siege: MContest = prior ?? { attacker: this.rel(bt.attacker), attacker_id: bt.attacker, stage: "blockade", ships: 0, troops: 0, left: null, hold: null };
        siege.ships += bt.fleet.ships;
        siege.troops += bt.fleet.troops;
        b.contest = siege;
        report("blockade_started", "The blockade shut down the relay and orbital installations.");
        b.connected = false;
        this.defaultBesiegedIncident(b);
        this.updateTrainingStall();
        if (siege.troops > 0 && !occupied) this.beginBattle(b, bt.attacker, owner, "surface", { ships: 0, troops: 0 });
      }
    } else if (bt.stage === "surface") {
      if (relief) {
        const here = this.forcesOf(b);
        here.ships += bt.fleet.ships;
        here.troops += bt.fleet.troops;
        if (win) {
          b.contest = null;
          report("occupation_broken", "The relief force drove out the occupiers.");
          this.reconnect(b);
        }
      } else if (!win) {
        const s = b.contest;
        if (s && s.ships === 0) {
          b.contest = null;
          this.reconnect(b);
        } else if (s) s.deferred = true;
      } else {
        const s = b.contest!;
        s.stage = "hold";
        s.left = this.holdTicks();
        s.hold = s.left;
        s.since = this.s.tick;
        report("occupation_started", "Occupation began. Hold orbit and surface to capture.", bt, s.left);
      }
    }
    if (bt.attacker === YOU) this.see(b);
  }

  /**
   * A battle is over, or a challenger left: a landing paused for a challenge
   * resumes if its escorts still hold orbit (its round delayed by the pause);
   * unless an orbit battle is now under way, the challengers that waited
   * arrive again in order (the engine's release_waiting).
   */
  private releaseWaiting(b: MBody): void {
    const now = this.s.tick;
    const paused = b.suspended;
    if (!b.battle && paused) {
      b.suspended = null;
      const s = b.contest;
      if (s && this.cOwner(s) === paused.battle.attacker && s.ships > 0) {
        paused.battle.next += now - paused.at;
        b.battle = paused.battle;
      }
    }
    if (b.battle?.stage === "orbit") return;
    const waiting = b.waiting ?? [];
    b.waiting = [];
    for (const w of waiting) {
      if (this.oid(b) === null) {
        // the world fell to no one meanwhile: the fleet goes home
        const route = this.fallback(b, w.id);
        if (route && w.ships > 0) this.launch("fleet", b.id, route.id, route.ticks, w.id, { ships: w.ships, troops: w.troops });
        continue;
      }
      this.arriveAtContest(b, w.id, { ships: w.ships, troops: w.troops });
    }
  }

  /**
   * The attacker breaks off (the engine's retreat): from a battle, one parting
   * volley from the defender's line on the units of the stage's kind (a
   * landing from a siege takes the whole siege with it); from a siege, the
   * garrison's fire on the departing warships. Whatever survives flies to the
   * nearest world the attacker holds, at once.
   */
  private retreat(b: MBody, id: number, destId: number, ticks: number): void {
    const bt = b.battle;
    const defender = bt ? bt.defender : this.oid(b)!;
    let fleet: Forces;
    if (bt) {
      const x = this.lines(b, bt);
      const unit = unitOf(bt.stage);
      fleet = { ...this.attackingForces(b, bt) };
      const [lost] = K.hits(x.lines[1], x.lines[0], bt.remainder[0]);
      fleet[unit] = Math.max(0, fleet[unit] - lost);
      this.battleEvent("battle_round", b, bt.attacker, bt.defender, bt.stage, "Parting fire struck the withdrawing force.", { attacker_lost: lost, defender_lost: 0 });
      if (this.fromSiege(b, bt)) b.contest = null;
      b.battle = null;
    } else {
      const s = b.contest!;
      fleet = this.siegeDeparture(b, id, { ships: s.ships, troops: s.troops });
      b.contest = null;
    }
    this.reconnect(b);
    const dest = this.body(destId)!;
    if (fleet.ships > 0) this.launch("fleet", b.id, dest.id, ticks, id, { ...fleet });
    const detail = fleet.ships === 0 ? "The last escort was lost in parting fire." : `Withdrew ${this.manifest(fleet)} to ${dest.name}.`;
    this.battleEvent("battle_retreat", b, id, defender, null, detail);
    this.releaseWaiting(b);
  }

  /** No siege holds orbit any more: the relay works again unless a raid cut it (no event: the battle's own says so). */
  private reconnect(b: MBody): void {
    if (b.contest && b.contest.ships > 0) return;
    if (b.relay_restore != null || b.connected || b.destroyed || this.oid(b) === null) return;
    b.connected = true;
    this.updateTrainingStall();
  }

  /** A landing on a world the attacker besieges draws on the siege's forces, not a fleet of its own (the engine's attacking_from_siege). */
  private fromSiege(b: MBody, bt: MBattle): boolean {
    return bt.stage === "surface" && this.oid(b) !== bt.attacker;
  }

  /** The attacker's units in this battle: the siege's during a landing from one, else its fleet. Live: losses come off it. */
  private attackingForces(b: MBody, bt: MBattle): Forces {
    return this.fromSiege(b, bt) && b.contest ? b.contest : bt.fleet;
  }

  /** What `id` has stationed here (live): its garrison if it holds the world, its siege if it besieges it, else nothing. */
  private stationed(b: MBody, id: number): Forces {
    if (this.oid(b) === id) return this.forcesOf(b);
    const s = b.contest;
    return s && this.cOwner(s) === id ? s : { ships: 0, troops: 0 };
  }

  /**
   * The two lines for the next round (the engine's exchange_lines): the
   * attacker's units at its strength; the defender's stationed units, with
   * the world's lattice (orbit) or ground defence (surface) firing for it
   * when it holds the world.
   */
  private lines(b: MBody, bt: MBattle): K.Exchange {
    const unit = unitOf(bt.stage);
    const key = bt.stage === "orbit" ? "ship" : "troop";
    const holds = this.oid(b) === bt.defender;
    const fixed = !holds ? 0 : bt.stage === "orbit" ? this.latticeDefence(b) : this.fixedDefence(b);
    return {
      lines: [
        { units: this.attackingForces(b, bt)[unit], unit: this.strengths(bt.attacker)[key], fixed: 0, stance: bt.stance[0] },
        { units: this.stationed(b, bt.defender)[unit], unit: this.strengths(bt.defender)[key], fixed, stance: bt.stance[1] },
      ],
      remainder: [bt.remainder[0], bt.remainder[1]],
    };
  }

  /** The besieger sent its last blockading ship away: orbit is free and the relay comes back unless a raid cut it. */
  private reopen(b: MBody, actor: number): void {
    const holder = this.oid(b);
    this.warEvent("blockade_lifted", b, actor, holder, "The last blockading ship withdrew.", null, null, true);
    this.reconnect(b);
  }

  /** The hold ran out: the world changes hands, damaged. */
  private capture(b: MBody): void {
    const c = b.contest!;
    const loser = this.oid(b)!;
    const winner = this.cOwner(c);
    const seen = winner === YOU || loser === YOU || this.inRange(b);
    b.contest = null;
    this.setOwner(b, winner);
    if (winner === YOU) b.intel = "owned";
    else if (loser === YOU || b.intel === "owned") b.intel = "surveyed";
    b.connected = true;
    b.relay_restore = null;
    b.forces = { ships: c.ships, troops: c.troops };
    b.queue = [];
    // the captor takes the local stock (the mock keeps no stock for opponents)
    b.local = null;
    b.isolated = false;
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
    if (seen) {
      this.remember(b);
      if (winner !== YOU) this.see(b);
    }
    if (winner === YOU) this.emit("world_captured", "good", b.id, null, `You captured ${b.name}`, YOU, null, null, { target: loser });
    else if (loser === YOU) this.emit("world_lost", "bad", b.id, null, `${this.who(winner)} captured ${b.name}`, winner, null, null, { target: YOU });
    else if (seen) this.emit("foreign_world_captured", "info", b.id, null, `${this.nameOf(winner)} captured ${b.name} from ${this.nameOf(loser)}.`, winner, null, null, { target: loser });
    // stage 10: the loser is out the moment it holds no worlds
    this.checkDefeat(loser, winner);
    if (this.decided) return;
    this.updateTrainingStall();
  }

  /** Each tick: production queues, holds and pacification. */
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
      // stage 12: a round falls due here (production first, the hold's clock after, as in the engine)
      if (holder !== null) this.advanceBattle(b);
      const c = b.contest;
      if (c && c.stage === "hold" && c.left !== null && c.ships > 0 && c.since !== s.tick) {
        c.left -= 1;
        if (c.left <= 0) {
          this.capture(b);
          if (this.decided) return;
        }
      }
      if (b.pacify_until != null && s.tick >= b.pacify_until) b.pacify_until = null;
      // a party to the fighting here watches it as it goes
      if (this.oid(b) !== null && this.fighting(b, YOU)) this.see(b);
    }
  }

  /**
   * A scripted opponent at war: builds at its base by personality, relieves
   * its sieges, and (unless easy) attacks when the numbers are clearly in its
   * favour: the viewer at two seats, anyone at more.
   */
  private rivalWar(r: MBot): void {
    const w = this.war();
    if (!w) return;
    const s = this.s;
    const plan = PERSONA[r.personality];
    const cap = this.baseOf(r.id);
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
    // stage 12: troops waiting aboard after a failed landing go in once they outnumber what defends the surface (the engine's battle_order; bots otherwise fight steady)
    for (const b of s.bodies) {
      const c = b.contest;
      const owner = this.oid(b);
      if (!c || owner === null || b.battle || this.cOwner(c) !== r.id || !c.deferred || c.troops === 0 || c.ships === 0) continue;
      if (c.troops * this.strengths(r.id).troop > this.forcesOf(b).troops * this.strengths(owner).troop + this.fixedDefence(b)) {
        c.deferred = false;
        this.beginBattle(b, r.id, owner, "surface", { ships: 0, troops: 0 });
        return;
      }
    }
    const flying = s.transits.some((t) => this.tOwner(t) === r.id && t.kind === "fleet");
    if (flying) return;
    // relief comes first, from the base's reserve (not into a battle already under way)
    const besieged = s.bodies.find((b) => this.oid(b) === r.id && !!b.contest && !b.battle && this.cOwner(b.contest) !== r.id && b.id !== cap.id);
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
      const mine = s.bodies.filter((b) => this.oid(b) === YOU && !b.contest && !b.battle);
      // the aggressor goes for your homeworld first; the standard bot leaves it alone (a habit, not a rule)
      const home = (b: MBody) => this.homeOf(b) === YOU;
      order = r.personality === "aggressor" ? mine.sort((a, b) => Number(home(b)) - Number(home(a))) : mine.filter((b) => !home(b));
    } else {
      const theirs = s.bodies.filter((b) => {
        const o = this.oid(b);
        return o !== null && o !== r.id && this.alive(o) && !b.contest && !b.battle && !b.destroyed && (r.personality === "aggressor" || this.homeOf(b) !== o);
      });
      order = theirs.sort((a, b) => this.cruiseTicks(cap, a) - this.cruiseTicks(cap, b) || a.id - b.id);
    }
    for (const target of order) {
      const core = this.seats() <= 2
        ? W.battle(fleet, this.defenders(target), this.holdTicks())
        : W.battle(fleet, this.defenders(target), this.holdTicks(), W.BASE_STRENGTH, this.strengths(this.oid(target)!));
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
        : ["A working datacenter on a connected world."];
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
      case "recycle": {
        const b = this.body(command.body);
        const f = b?.infra.find((i) => i.kind === command.infra);
        const o = b && f && b.intel === "owned" ? this.recycleOption(b, f) : null;
        if (!o) return fromOption(null, "That cannot be recycled.");
        return ok({ enabled: o.enabled, reason: o.reason, cost: zero(), ticks: o.ticks, forecast: null, detail: `Recovers ${E.amounts(o.refund)}.` });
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
      case "set_mining": {
        // stage 12: how long the mine would retool
        const b = this.body(command.body);
        const opt = b && b.intel === "owned" ? this.miningView(b)?.find((o) => o.material === command.material) : null;
        const ticks = opt ? opt.retool_ticks : null;
        return ok({ ...this.trial(command), ticks });
      }
      case "retreat": {
        // the trip home (read before the trial, which runs the retreat)
        const b = this.body(command.body);
        const ticks = (b ? this.contestOptions(b, YOU)?.retreat?.ticks : null) ?? null;
        return ok({ ...this.trial(command), ticks });
      }
      case "land": {
        // the engine's: the landing forecast from the troops aboard, and how long it should take
        const b = this.body(command.body);
        const c = b?.contest;
        const forecast = b && c && this.contestOptions(b, YOU)?.land ? this.landForecast(b, c) : null;
        const ticks = forecast ? (forecast.surface?.ticks ?? null) : null;
        return ok({ ...this.trial(command), ticks, forecast });
      }
      default:
        return ok(this.trial(command));
    }
  }

  /** Everything else: run the command on a copy and put the session back; what it cost is what left the stores. */
  private trial(command: Command): CommandPreview {
    const snap = this.save();
    const arriving = this.arriving;
    const held = () => this.s.bodies.reduce((sum, b) => (b.local ? add(sum, b.local) : sum), { ...this.s.stockpiles });
    const before = held();
    const res = this.command(command);
    const after = held();
    this.s = JSON.parse(snap) as MockState;
    this.arriving = arriving;
    const cost = { common: before.common - after.common, volatiles: before.volatiles - after.volatiles, rare: before.rare - after.rare };
    return { enabled: res.ok, reason: res.ok ? null : res.message, cost: res.ok ? cost : zero(), ticks: null, forecast: null };
  }

  /** The landing a besieger holding orbit can order (the engine's battle forecast from its siege's forces): the surface stage only, against what defends it now. */
  private landForecast(b: MBody, c: MContest): BattleForecast {
    const me = this.strengths(YOU);
    const fleet = { ships: c.ships, troops: c.troops };
    const def = { ...this.defenders(b), ships: 0, lattice: 0 };
    const core = W.battle(fleet, def, this.holdTicks(), me, this.strengths(this.oid(b) ?? 2));
    return { ...core, summary: W.summary(core, fleet, me), stale: false };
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
   * Every installation offline until repaired (the built-in relay stays up),
   * stationed forces halved, work stopped. The families it knocked offline
   * stay crippled until each is repaired (one offline before is not counted;
   * one in an incident outage is).
   */
  private crippleWorld(b: MBody, by: number, hit: SalvoHit): void {
    const holder = this.oid(b);
    const now = this.s.tick;
    const hurt = new Set(b.crippled ?? []);
    for (const f of b.infra) {
      const out = f.outage_until != null && f.outage_until > now;
      f.project = null;
      f.outage_until = null;
      if (f.level <= 0) continue;
      if (f.condition !== "offline" || out) hurt.add(f.kind);
      f.condition = "offline";
      f.wear = R.WEAR_OFFLINE;
    }
    if (hurt.size) b.crippled = [...hurt];
    const here = this.forcesOf(b);
    const halve = (f: Forces) => {
      f.ships = Math.floor(f.ships / 2);
      f.troops = Math.floor(f.troops / 2);
    };
    halve(here);
    // stage 12 (the engine's): a battle here loses half of every force in it; a landing whose escorts are all gone loses its troops
    const bt = b.battle;
    if (bt) {
      halve(bt.fleet);
      if (b.contest) halve(b.contest);
      for (const w of b.waiting ?? []) halve(w);
      b.waiting = (b.waiting ?? []).filter((w) => w.ships > 0);
      if (bt.stage === "surface" && b.contest && this.cOwner(b.contest) === bt.attacker && b.contest.ships === 0) b.contest.troops = 0;
    }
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
    const owner = this.oid(b);
    this.emit("world_destroyed", "info", b.id, null, `${b.name}. ${E.DESTROYED_EVENT}`, by, hit.transit, null, { target: owner, tone: "auto", strike: hit.strike });
    this.loseRivalSite(b);
    b.destroyed = true;
    delete b.crippled;
    this.setOwner(b, null);
    if (b.known_owner !== undefined) b.known_owner = null;
    b.intel = "surveyed";
    b.connected = false;
    b.relay_restore = null;
    b.infra = [];
    b.forces = { ships: 0, troops: 0 };
    b.queue = [];
    b.contest = null;
    b.battle = null;
    b.waiting = [];
    b.suspended = null;
    b.garrison = 0;
    b.pacify_until = null;
    b.local = null;
    b.isolated = false;
    b.arsenal = undefined;
    b.mine = null;
    b.seen = null;
    b.traits = { ...b.traits, remnant: false };
    if (s.esc) s.esc.incidents = s.esc.incidents.filter((i) => i.body !== b.id);
    this.checkAscensionSite();
    // stage 10: a player whose last world this was is out at once, taken by nobody
    this.checkDefeat(owner, null);
    if (this.decided) return;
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
          this.emit("world_disconnected", "warn", b.id, null, `${b.name}. Local extraction and orders continue while the relay is cut.`, "you");
        }
        b.local = add(b.local ?? zero(), this.bodyOutput(b).income);
      } else if (b.isolated || b.local) {
        const got = b.local ?? zero();
        b.isolated = false;
        b.local = null;
        s.stockpiles = add(s.stockpiles, got);
        this.emit("world_reconnected", "good", b.id, null, `${b.name}. ${E.TEXT.reconnected}`, "you");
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
    const rule = E.INCIDENT_FAMILY[f.kind] ?? { kind: "cascade_outage" as const, title: "Cascade outage" };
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
    const cap = this.baseOf(r.id);
    if (!cap) return;
    if (r.warheads < E.ESC.rival.capacity && ++r.building >= E.ESC.rival.warheadTicks) {
      r.building = 0;
      r.warheads += 1;
    }
    if (s.tick < r.next_launch || (r.hold_until ?? 0) > s.tick) return;
    const site = s.training?.kind === "ascension" && s.training.site != null ? this.body(s.training.site) : undefined;
    const target = site && this.oid(site) === YOU ? site : this.baseOf(YOU);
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
    extra: { target?: number | null; duration?: number | null; tone?: "auto" | "against"; strike?: StrikeNumbers; track?: TrackKind; data?: EventData | null } = {},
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
      ...(extra.track ? { track: extra.track } : {}),
      ...(extra.data ? { data: extra.data } : {}),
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
