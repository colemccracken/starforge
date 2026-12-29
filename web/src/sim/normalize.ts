/**
 * The one place frames are made whole. A wasm build older than the contract
 * leaves the skirmish fields out entirely; this fills every one of them with
 * the value the contract gives for "not applicable" (null, false, "you"), so
 * the rest of the UI can read the contract as written and never has to ask
 * whether a field exists.
 *
 * It never changes a value the sim did send, and never infers anything the
 * sim did not say: a missing owner is the player's own intel, nothing more.
 *
 * The same goes for the mind (agents, research, the allocation of throughput
 * and the ascension fields): a build that predates them gets no agents, no
 * research, zero reservations, ordinary training runs and no stated costs.
 *
 * And for war: a build that predates it has no capitals, forces, orbital
 * slots, units, contests, collapse or path. Two of its new fields have no
 * honest neutral value, because they are numbers on options that already
 * exist: a raid's strength, defence and cut, and an assault's forces. Those
 * come through as NaN ("not stated"), and an assault without a forecast gets
 * an empty one (no stages, no summary). The readers in lib/war.ts treat both
 * as unknown and say nothing.
 *
 * And for escalation and friction: a build that predates them has no dead
 * worlds, arsenals, strike options, interception figures, local stockpiles,
 * or incidents, and no strike salvos in flight. `disconnected` is
 * false unless the sim says otherwise: an older engine's cut world does not
 * run on its own, so the UI must not say it does (the cut relay still shows
 * through `relay` and `connected`). A forecast without the explicit raid and
 * relief results keeps its old result and no `cut_ticks`; lib/war.ts reads
 * both. Agents have no deploy order, events no agent and runs no
 * interruption: the readers fall back to what they did before.
 *
 * And for more players: a build that predates them is a two-seat match, and
 * says so in its own words ("you" and "rival"). The ids are read off those
 * words, not guessed: the viewer is seat 1 and the one rival seat 2 (or the
 * rival's own id), so `owner_id`, `attacker_id`, transit `owner_id` and event
 * `actor_id` follow `owner`, `attacker` and `actor` exactly. `players` becomes
 * the two-seat roster the frame already describes (the viewer from its own
 * model and worlds; the rival from `rival`), or the viewer alone in
 * the opening. There is no exchange and no `target_id`.
 *
 * And for the playtest additions: no stated defence or intel date (unknown),
 * every forecast stage observed (the old engines forecast every stage they
 * offered) and no hold length.
 *
 * And for stage 7: no salvo has arrived anywhere (`last_salvo` null), nothing
 * is crippled and strike events carry no numbers. `match.strikes` is the one field with no neutral
 * value: a build that predates it gets what the UI used to infer, which is
 * whether the frame shows any strike machinery at all (the ordnance track,
 * an arsenal built or offered, a strike option or a salvo).
 *
 * And for stage 10, which removed more than it added: a build that predates
 * it has no mining choice (`mining` null) and nothing to recycle (`recycle`
 * null). Its one `richness` stood for every material its mines produced, so
 * it becomes the yield of all three. Its installation lists still carry the
 * two families stage 10 removed (the command nexus and the relay uplink, now
 * built into every world); they are dropped, since nothing can be done with
 * them any more. Whatever else it sends about a capital, a collapse or
 * overdrive passes through unread: the contract no longer has those fields.
 */
import type {
  Agent,
  Arsenal,
  AssaultOption,
  BattleForecast,
  Body,
  CommandPreview,
  Compute,
  Contest,
  ExpeditionOption,
  Forces,
  Frame,
  GameEvent,
  Incident,
  IncidentResponse,
  Infra,
  LaunchWindow,
  MiningOption,
  Match,
  Model,
  Outcome,
  Player,
  Owner,
  ProjectOption,
  RaidOption,
  Research,
  Traits,
  Rival,
  RivalTraining,
  StageForecast,
  StrikeForecast,
  StrikeOption,
  StrikeOptions,
  TierStep,
  Transit,
  TrainingOption,
  TrainingRun,
  UnitOption,
} from "./contract";

type Maybe<T> = T | null | undefined;

type RawOption = Omit<ExpeditionOption, "window"> & { window?: Maybe<LaunchWindow> };
type RawRaid = RawOption & {
  strength?: Maybe<number>;
  defence?: Maybe<number>;
  cut_ticks?: Maybe<number>;
  /** What engines before the war stage called the raid's strength. */
  raid_strength?: Maybe<number>;
};
type RawAssault = Omit<AssaultOption, "window" | "forces" | "forecast"> & {
  window?: Maybe<LaunchWindow>;
  forces?: Maybe<Forces>;
  forecast?: Maybe<RawForecast>;
};
type RawStage = Optional<StageForecast, "attacker_losses" | "defender_losses" | "defence_known" | "ticks">;
export type RawForecast = Omit<BattleForecast, "orbit" | "surface" | "hold_ticks" | "summary" | "stale" | "cut_ticks"> & {
  orbit?: Maybe<RawStage>;
  surface?: Maybe<RawStage>;
  hold_ticks?: Maybe<number>;
  summary?: Maybe<string>;
  stale?: Maybe<boolean>;
  cut_ticks?: Maybe<number>;
};
export type RawStrikeForecast = Optional<StrikeForecast, "effect" | "stale" | "intercepted">;
export type RawPreview = Omit<CommandPreview, "forecast" | "ticks" | "reason"> & {
  forecast?: Maybe<RawForecast | RawStrikeForecast>;
  ticks?: Maybe<number>;
  reason?: Maybe<string>;
};
type RawProjectOption = Optional<ProjectOption, "reason">;
type RawArsenal = Omit<Arsenal, "build" | "remaining_ticks"> & { build: RawProjectOption; remaining_ticks?: Maybe<number> };
type RawStrikeOption = Optional<StrikeOption, "reason" | "stale">;
type RawStrikeOptions = { cripple: RawStrikeOption; destroy: RawStrikeOption };
type RawResponse = Optional<IncidentResponse, "reason">;
export type RawIncident = Omit<Incident, "infra" | "agent_note" | "responses"> & {
  infra?: Maybe<string>;
  agent_note?: Maybe<string>;
  responses?: Maybe<RawResponse[]>;
};
type RawUnit = Optional<UnitOption, "remaining_ticks" | "supported" | "queued" | "reason">;
/** Before stage 12 a contest had no battle (stage only "blockade" or "hold") and no orders. */
type RawContest = Optional<Contest, "remaining_ticks" | "forces" | "attacker_id" | "hold_ticks" | "engagement" | "options">;
/** Before stage 12 a mining option had no retool cost (switching was instant). */
type RawMiningOption = Optional<MiningOption, "retool_ticks">;
type RawInfra = Omit<Optional<Infra, "orbital" | "recycle">, "kind"> & { kind: Infra["kind"] | RemovedFamily };
/** Families stage 10 removed; an older build still lists them. */
type RemovedFamily = "command_nexus" | "relay_uplink";
const REMOVED_FAMILIES: ReadonlySet<string> = new Set<RemovedFamily>(["command_nexus", "relay_uplink"]);
type RawTraits = Omit<Traits, "yields"> & { yields?: Maybe<Traits["yields"]> };

type SkirmishBodyKeys =
  | "owner"
  | "in_sensor_range"
  | "sensor_radius"
  | "site"
  | "relay"
  | "garrison"
  | "pacify"
  | "raid"
  | "assault"
  | "survey"
  | "claim"
  | "infrastructure"
  | "traits"
  | "mining"
  | "retooling_ticks"
  | WarBodyKeys
  | FrictionBodyKeys
  | TableBodyKeys;

type WarBodyKeys = "forces" | "orbital_slots" | "units" | "contest" | "pacifying_ticks";
type TableBodyKeys = "owner_id" | "defence" | "intel_tick" | "last_salvo" | "crippled";
type FrictionBodyKeys =
  | "destroyed"
  | "arsenal"
  | "strike"
  | "interception"
  | "disconnected"
  | "local_stock"
  | "feeds_rival_compute"
  | "known_rival_arsenal";

export type RawBody = Omit<Body, SkirmishBodyKeys> & {
  owner?: Maybe<Body["owner"]>;
  in_sensor_range?: Maybe<boolean>;
  sensor_radius?: Maybe<number>;
  site?: Maybe<Body["site"]>;
  relay?: Maybe<Body["relay"]>;
  garrison?: Maybe<number>;
  survey: Maybe<RawOption>;
  claim: Maybe<RawOption>;
  pacify?: Maybe<RawOption>;
  raid?: Maybe<RawRaid>;
  assault?: Maybe<RawAssault>;
  infrastructure: RawInfra[] | null;
  traits: Maybe<RawTraits>;
  mining?: Maybe<RawMiningOption[]>;
  retooling_ticks?: Maybe<number>;
  forces?: Maybe<Forces>;
  orbital_slots?: Maybe<Body["orbital_slots"]>;
  units?: Maybe<RawUnit[]>;
  contest?: Maybe<RawContest>;
  pacifying_ticks?: Maybe<number>;
  destroyed?: Maybe<boolean>;
  arsenal?: Maybe<RawArsenal>;
  strike?: Maybe<RawStrikeOptions>;
  interception?: Maybe<number>;
  disconnected?: Maybe<boolean>;
  local_stock?: Maybe<Body["local_stock"]>;
  feeds_rival_compute?: Maybe<boolean>;
  known_rival_arsenal?: Maybe<boolean>;
  owner_id?: Maybe<number>;
  defence?: Maybe<Body["defence"]>;
  intel_tick?: Maybe<number>;
  last_salvo?: Maybe<Body["last_salvo"]>;
  crippled?: Maybe<boolean>;
};

export type RawTransit = Optional<Transit, "owner" | "forces" | "strike" | "owner_id">;
export type RawEvent = Optional<GameEvent, "actor" | "transit" | "agent" | "actor_id" | "target_id" | "strike" | "track" | "data">;
export type RawAgent = Optional<Agent, "deploy_order">;

type Optional<T, K extends keyof T> = Omit<T, K> & { [P in K]?: Maybe<T[P]> };

export type RawModel = Optional<Model, "benefits" | "next_benefits">;
export type RawCompute = Optional<Compute, "agents" | "research">;
/** Before stage 11 a module sends only `active` (one project at a time). */
export type RawResearch = Optional<Research, "projects">;
export type RawTrainingRun = Optional<TrainingRun, "kind" | "site" | "interruption">;
export type RawTrainingOption = Optional<TrainingOption, "kind" | "site" | "cost">;
export type RawRivalTraining = Optional<RivalTraining, "kind" | "site" | "interruption">;
export type RawRival = Omit<Rival, "model" | "training" | "personality" | "id"> & {
  id?: Maybe<number>;
  model: RawModel;
  training: Maybe<RawRivalTraining>;
  personality?: Maybe<Rival["personality"]>;
};
export type RawPlayer = Omit<Player, "training"> & { training: Maybe<RawRivalTraining> };
type RawOutcome = Optional<Outcome, "winner_id" | "worlds">;
type RawMatch = Omit<Partial<Match>, "outcome"> & { outcome?: Maybe<RawOutcome> };
type RawStep = Optional<TierStep, "requirements" | "required_worlds">;

export type RawFrame = Omit<
  Frame,
  | "bodies"
  | "transits"
  | "events"
  | "match"
  | "rival"
  | "opening"
  | "model"
  | "compute"
  | "training"
  | "training_option"
  | "agents"
  | "research"
  | "path"
  | "incidents"
  | "you"
  | "players"
  | "exchange"
  | "queue"
> & {
  queue?: Frame["queue"];
  bodies: RawBody[];
  transits: RawTransit[];
  events: RawEvent[];
  incidents?: Maybe<RawIncident[]>;
  opening?: Maybe<Frame["opening"]>;
  match?: Maybe<RawMatch>;
  rival?: Maybe<RawRival>;
  model: RawModel;
  compute: RawCompute;
  training: Maybe<RawTrainingRun>;
  training_option: Maybe<RawTrainingOption>;
  agents?: Maybe<RawAgent[]>;
  research?: Maybe<RawResearch>;
  path?: Maybe<RawStep[]>;
  you?: Maybe<number>;
  players?: Maybe<RawPlayer[]>;
  exchange?: Maybe<Frame["exchange"]>;
};

function option(o: Maybe<RawOption>): ExpeditionOption | null {
  if (!o) return null;
  return { ...o, window: o.window ?? null };
}

/** Not stated by the sim. Readers test with Number.isFinite and stay silent. */
const UNSTATED = Number.NaN;

const NO_LOSSES: Forces = { ships: 0, troops: 0 };

function raid(o: Maybe<RawRaid>): RaidOption | null {
  if (!o) return null;
  const { raid_strength, ...rest } = o;
  return {
    ...rest,
    window: o.window ?? null,
    strength: o.strength ?? raid_strength ?? UNSTATED,
    defence: o.defence ?? UNSTATED,
    cut_ticks: o.cut_ticks ?? UNSTATED,
  };
}

function stage(s: Maybe<RawStage>): StageForecast | null {
  if (!s) return null;
  return {
    ...s,
    attacker_losses: s.attacker_losses ?? NO_LOSSES,
    defender_losses: s.defender_losses ?? NO_LOSSES,
    defence_known: s.defence_known ?? true,
    // stage 12: whole rounds of fighting; an older module does not say
    ticks: s.ticks ?? UNSTATED,
  };
}

/** An assault from a build without forecasts: no stages and no summary, which lib/war.ts reads as "no forecast". */
export const EMPTY_FORECAST: BattleForecast = {
  orbit: null,
  surface: null,
  result: "blockade",
  hold_ticks: null,
  summary: "",
  stale: false,
  cut_ticks: null,
};

export function normalizeForecast(f: RawForecast): BattleForecast {
  return {
    ...f,
    orbit: stage(f.orbit),
    surface: stage(f.surface),
    hold_ticks: f.hold_ticks ?? null,
    summary: f.summary ?? "",
    stale: f.stale ?? false,
    cut_ticks: f.cut_ticks ?? null,
  };
}

/** A strike forecast carries `launched` and `landing`; a battle forecast never does. */
export function isRawStrikeForecast(f: RawForecast | RawStrikeForecast): f is RawStrikeForecast {
  return "launched" in f && "landing" in f;
}

export function normalizeStrikeForecast(f: RawStrikeForecast): StrikeForecast {
  return {
    ...f,
    intercepted: f.intercepted ?? Math.max(0, f.launched - f.landing),
    effect: f.effect ?? "",
    stale: f.stale ?? false,
  };
}

export function normalizePreview(p: RawPreview): CommandPreview {
  const f = p.forecast;
  return {
    ...p,
    reason: p.reason ?? null,
    ticks: p.ticks ?? null,
    forecast: !f ? null : isRawStrikeForecast(f) ? normalizeStrikeForecast(f) : normalizeForecast(f),
  };
}

function assault(o: Maybe<RawAssault>): AssaultOption | null {
  if (!o) return null;
  return {
    ...o,
    window: o.window ?? null,
    forces: o.forces ?? { ships: UNSTATED, troops: UNSTATED },
    forecast: o.forecast ? normalizeForecast(o.forecast) : EMPTY_FORECAST,
  };
}

function unit(u: RawUnit): UnitOption {
  return {
    ...u,
    reason: u.reason ?? null,
    queued: u.queued ?? 0,
    remaining_ticks: u.remaining_ticks ?? null,
    supported: u.supported ?? { used: UNSTATED, total: UNSTATED },
  };
}

/**
 * The two seats of a frame from before more players: who "you" and "rival"
 * are as ids. A newer frame never needs it (its ids are all sent).
 */
export interface Seats {
  you: number;
  rival: number;
}

/** The browser always drives seat 1; a two-seat rival is seat 2. */
export const TWO_SEATS: Seats = { you: 1, rival: 2 };

function seatOf(owner: Owner, seats: Seats): number {
  return owner === "you" ? seats.you : seats.rival;
}

function idOf(sent: Maybe<number>, owner: Owner | null, seats: Seats): number | null {
  if (sent !== undefined && sent !== null) return sent;
  return owner ? seatOf(owner, seats) : null;
}

function contest(c: Maybe<RawContest>, seats: Seats): Contest | null {
  if (!c) return null;
  return {
    ...c,
    remaining_ticks: c.remaining_ticks ?? null,
    forces: c.forces ?? null,
    attacker_id: c.attacker_id ?? seatOf(c.attacker, seats),
    hold_ticks: c.hold_ticks ?? null,
    // stage 12: battles in rounds; an older module resolves fights at once and offers no orders
    engagement: c.engagement ?? null,
    options: c.options ?? null,
  };
}

export function normalizeBody(b: RawBody, seats: Seats = TWO_SEATS): Body {
  const owned = b.intel === "owned";
  const owner = b.owner ?? (owned ? "you" : null);
  return {
    ...b,
    owner,
    owner_id: idOf(b.owner_id, owner, seats),
    defence: b.defence ?? null,
    intel_tick: b.intel_tick ?? null,
    last_salvo: b.last_salvo ?? null,
    crippled: b.crippled ?? false,
    in_sensor_range: b.in_sensor_range ?? owned,
    sensor_radius: b.sensor_radius ?? null,
    site: b.site ?? null,
    relay: b.relay ?? null,
    garrison: b.garrison ?? null,
    survey: option(b.survey),
    claim: option(b.claim),
    pacify: option(b.pacify),
    raid: raid(b.raid),
    assault: assault(b.assault),
    infrastructure: b.infrastructure ? b.infrastructure.filter(current).map((i) => ({ ...i, orbital: i.orbital ?? false, recycle: i.recycle ?? null })) : null,
    traits: traits(b.traits),
    mining: b.mining ? b.mining.map((o) => ({ ...o, retool_ticks: o.retool_ticks ?? 0 })) : null,
    retooling_ticks: b.retooling_ticks ?? null,
    forces: b.forces ?? null,
    orbital_slots: b.orbital_slots ?? null,
    units: b.units ? b.units.map(unit) : null,
    contest: contest(b.contest, seats),
    pacifying_ticks: b.pacifying_ticks ?? null,
    destroyed: b.destroyed ?? false,
    arsenal: arsenal(b.arsenal),
    strike: strike(b.strike),
    interception: b.interception ?? null,
    disconnected: b.disconnected ?? false,
    local_stock: b.local_stock ?? null,
    feeds_rival_compute: b.feeds_rival_compute ?? null,
    known_rival_arsenal: b.known_rival_arsenal ?? null,
  };
}

function current(i: RawInfra): i is RawInfra & { kind: Infra["kind"] } {
  return !REMOVED_FAMILIES.has(i.kind);
}

/** An older build's one `richness` was the yield of everything its mines produced. */
function traits(t: Maybe<RawTraits>): Traits | null {
  if (!t) return null;
  if (t.yields) return { ...t, yields: t.yields };
  const r = t.richness ?? "low";
  return { ...t, yields: { common: r, volatiles: r, rare: r } };
}

function arsenal(a: Maybe<RawArsenal>): Arsenal | null {
  if (!a) return null;
  return { ...a, build: { ...a.build, reason: a.build.reason ?? null }, remaining_ticks: a.remaining_ticks ?? null };
}

function strikeOption(o: RawStrikeOption): StrikeOption {
  return { ...o, reason: o.reason ?? null, stale: o.stale ?? false };
}

function strike(s: Maybe<RawStrikeOptions>): StrikeOptions | null {
  if (!s) return null;
  return { cripple: strikeOption(s.cripple), destroy: strikeOption(s.destroy) };
}

function incident(i: RawIncident): Incident {
  return {
    ...i,
    infra: i.infra ?? null,
    agent_note: i.agent_note ?? null,
    responses: (i.responses ?? []).map((r) => ({ ...r, reason: r.reason ?? null })),
  };
}

function outcome(o: Maybe<RawOutcome>, seats: Seats): Outcome | null {
  if (!o) return null;
  return { ...o, winner_id: o.winner_id ?? seatOf(o.winner, seats), worlds: o.worlds ?? [] };
}

function match(m: RawFrame["match"], seats: Seats, rival: boolean, f: RawFrame): Match {
  return {
    mode: m?.mode ?? "opening",
    winning_tier: m?.winning_tier ?? 2,
    outcome: outcome(m?.outcome, seats),
    players: m?.players ?? (rival ? 2 : 1),
    strikes: m?.strikes ?? showsStrikes(f),
  };
}

/** A build that predates `match.strikes`: whether its frame shows any strike machinery. */
function showsStrikes(f: RawFrame): boolean {
  if (f.match?.mode === "full" && f.research?.tracks.some((t) => t.kind === "military")) return true;
  if (f.transits.some((t) => t.kind === "strike")) return true;
  return f.bodies.some((b) => !!b.arsenal || !!b.strike || !!b.infrastructure?.some((i) => i.kind === "strategic_arsenal"));
}

function model(m: RawModel): Model {
  return { ...m, benefits: m.benefits ?? [], next_benefits: m.next_benefits ?? [] };
}

function compute(c: RawCompute): Compute {
  return { ...c, agents: c.agents ?? 0, research: c.research ?? 0 };
}

/** Stage 11: every project, oldest first. An older module's single `active` project becomes a list of one. */
function research(r: Maybe<RawResearch>): Research | null {
  if (!r) return null;
  const projects = r.projects ?? (r.active ? [r.active] : []);
  return { ...r, projects, active: r.active ?? projects[0] ?? null };
}

function training(t: Maybe<RawTrainingRun>): TrainingRun | null {
  return t ? { ...t, kind: t.kind ?? "training", site: t.site ?? null, interruption: t.interruption ?? null } : null;
}

function trainingOption(o: Maybe<RawTrainingOption>): TrainingOption | null {
  if (!o) return null;
  return { ...o, kind: o.kind ?? "training", site: o.site ?? null, cost: o.cost ?? { common: 0, volatiles: 0, rare: 0 } };
}

function rivalTraining(t: Maybe<RawRivalTraining>): RivalTraining | null {
  return t ? { ...t, kind: t.kind ?? "training", site: t.site ?? null, interruption: t.interruption ?? null } : null;
}

function rival(r: Maybe<RawRival>, seats: Seats): Rival | null {
  if (!r) return null;
  return {
    ...r,
    id: r.id ?? seats.rival,
    model: model(r.model),
    training: rivalTraining(r.training),
    // Absent: an engine from before personalities, whose rival played as easy. Null: a human.
    personality: r.personality === undefined ? "easy" : r.personality,
  };
}

/** The roster a two-seat frame describes, in seat order: the viewer, then the rival when there is one. */
function rosterOf(f: RawFrame, bodies: readonly Body[], you: Rival | null, seats: Seats): Player[] {
  const mine = bodies.filter((b) => b.owner === "you" && !b.destroyed);
  const home = mine.find((b) => b.is_home) ?? null;
  const viewer: Player = {
    id: seats.you,
    name: "Sovereign " + seats.you,
    you: true,
    colour: 0,
    personality: null,
    model: { tier: f.model.tier, name: f.model.tier_name },
    worlds: mine.length,
    home: home ? home.id : null,
    training: null,
    defeated: false,
    defeated_tick: null,
  };
  if (!you) return [viewer];
  const them: Player = {
    id: you.id,
    name: you.name,
    you: false,
    colour: 1,
    personality: you.personality,
    model: { tier: you.model.tier, name: you.model.tier_name },
    worlds: you.worlds,
    home: you.home,
    training: you.training,
    defeated: false,
    defeated_tick: null,
  };
  return [viewer, them];
}

function step(s: RawStep): TierStep {
  return { ...s, required_worlds: s.required_worlds ?? 0, requirements: s.requirements ?? [] };
}

/** Fill every field the contract promises; leave every value the sim sent alone. */
export function normalizeFrame(raw: RawFrame | Frame): Frame {
  const f = raw as RawFrame;
  const you = f.you ?? TWO_SEATS.you;
  const seats: Seats = { you, rival: f.rival?.id ?? (you === TWO_SEATS.rival ? TWO_SEATS.you : TWO_SEATS.rival) };
  const bodies = f.bodies.map((b) => normalizeBody(b, seats));
  const r = rival(f.rival, seats);
  return {
    ...f,
    model: model(f.model),
    compute: compute(f.compute),
    training: training(f.training),
    training_option: trainingOption(f.training_option),
    bodies,
    transits: f.transits.map((t) => {
      const owner = t.owner ?? "you";
      return { ...t, owner, owner_id: t.owner_id ?? seatOf(owner, seats), forces: t.forces ?? null, strike: t.strike ?? null };
    }),
    events: f.events.map((e) => ({
      ...e,
      actor: e.actor ?? null,
      actor_id: idOf(e.actor_id, e.actor ?? null, seats),
      target_id: e.target_id ?? null,
      transit: e.transit ?? null,
      agent: e.agent ?? null,
      strike: e.strike ?? null,
      track: e.track ?? null,
      data: e.data ?? null,
    })),
    incidents: f.incidents ? f.incidents.map(incident) : [],
    opening: f.opening ?? null,
    match: match(f.match, seats, !!f.rival, f),
    rival: r,
    agents: f.agents ? f.agents.map((a) => ({ ...a, deploy_order: a.deploy_order ?? null })) : [],
    research: research(f.research),
    path: f.path ? f.path.map(step) : [],
    you,
    players: f.players ? f.players.map((p) => ({ ...p, training: rivalTraining(p.training) })) : rosterOf(f, bodies, r, seats),
    exchange: f.exchange ?? null,
    queue: f.queue ?? [],
  };
}
