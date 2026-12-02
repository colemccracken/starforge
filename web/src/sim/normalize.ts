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
 * overdrive or incidents, and no strike salvos in flight. `disconnected` is
 * false unless the sim says otherwise: an older engine's cut world does not
 * run on its own, so the UI must not say it does (the cut relay still shows
 * through `relay` and `connected`). A forecast without the explicit raid and
 * relief results keeps its old result and no `cut_ticks`; lib/war.ts reads
 * both. Agents have no deploy order, events no agent and runs no
 * interruption: the readers fall back to what they did before.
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
  Match,
  Model,
  Overdrive,
  ProjectOption,
  RaidOption,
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
type RawStage = Optional<StageForecast, "attacker_losses" | "defender_losses">;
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
type RawOverdrive = Optional<Overdrive, "reason">;
type RawResponse = Optional<IncidentResponse, "reason">;
export type RawIncident = Omit<Incident, "infra" | "agent_note" | "responses"> & {
  infra?: Maybe<string>;
  agent_note?: Maybe<string>;
  responses?: Maybe<RawResponse[]>;
};
type RawUnit = Optional<UnitOption, "remaining_ticks" | "supported" | "queued" | "reason">;
type RawContest = Optional<Contest, "remaining_ticks" | "forces">;
type RawInfra = Optional<Infra, "orbital">;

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
  | WarBodyKeys
  | FrictionBodyKeys;

type WarBodyKeys = "is_capital" | "forces" | "orbital_slots" | "units" | "contest" | "relocate" | "pacifying_ticks";
type FrictionBodyKeys =
  | "destroyed"
  | "arsenal"
  | "strike"
  | "interception"
  | "disconnected"
  | "local_stock"
  | "overdrive"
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
  is_capital?: Maybe<boolean>;
  forces?: Maybe<Forces>;
  orbital_slots?: Maybe<Body["orbital_slots"]>;
  units?: Maybe<RawUnit[]>;
  contest?: Maybe<RawContest>;
  relocate?: Maybe<Body["relocate"]>;
  pacifying_ticks?: Maybe<number>;
  destroyed?: Maybe<boolean>;
  arsenal?: Maybe<RawArsenal>;
  strike?: Maybe<RawStrikeOptions>;
  interception?: Maybe<number>;
  disconnected?: Maybe<boolean>;
  local_stock?: Maybe<Body["local_stock"]>;
  overdrive?: Maybe<RawOverdrive>;
  feeds_rival_compute?: Maybe<boolean>;
  known_rival_arsenal?: Maybe<boolean>;
};

export type RawTransit = Optional<Transit, "owner" | "forces" | "strike">;
export type RawEvent = Optional<GameEvent, "actor" | "transit" | "agent">;
export type RawAgent = Optional<Agent, "deploy_order">;

type Optional<T, K extends keyof T> = Omit<T, K> & { [P in K]?: Maybe<T[P]> };

export type RawModel = Optional<Model, "benefits" | "next_benefits">;
export type RawCompute = Optional<Compute, "agents" | "research">;
export type RawTrainingRun = Optional<TrainingRun, "kind" | "site" | "interruption">;
export type RawTrainingOption = Optional<TrainingOption, "kind" | "site" | "cost">;
export type RawRivalTraining = Optional<RivalTraining, "kind" | "site" | "interruption">;
export type RawRival = Omit<Rival, "model" | "training" | "personality" | "collapse"> & {
  model: RawModel;
  training: Maybe<RawRivalTraining>;
  personality?: Maybe<Rival["personality"]>;
  collapse?: Maybe<Rival["collapse"]>;
};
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
  | "collapse"
  | "path"
  | "incidents"
> & {
  bodies: RawBody[];
  transits: RawTransit[];
  events: RawEvent[];
  incidents?: Maybe<RawIncident[]>;
  opening?: Maybe<Frame["opening"]>;
  match?: Maybe<Partial<Match>>;
  rival?: Maybe<RawRival>;
  model: RawModel;
  compute: RawCompute;
  training: Maybe<RawTrainingRun>;
  training_option: Maybe<RawTrainingOption>;
  agents?: Maybe<RawAgent[]>;
  research?: Maybe<Frame["research"]>;
  collapse?: Maybe<Frame["collapse"]>;
  path?: Maybe<RawStep[]>;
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
  return { ...s, attacker_losses: s.attacker_losses ?? NO_LOSSES, defender_losses: s.defender_losses ?? NO_LOSSES };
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

function contest(c: Maybe<RawContest>): Contest | null {
  if (!c) return null;
  return { ...c, remaining_ticks: c.remaining_ticks ?? null, forces: c.forces ?? null };
}

export function normalizeBody(b: RawBody): Body {
  const owned = b.intel === "owned";
  return {
    ...b,
    owner: b.owner ?? (owned ? "you" : null),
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
    infrastructure: b.infrastructure ? b.infrastructure.map((i) => ({ ...i, orbital: i.orbital ?? false })) : null,
    is_capital: b.is_capital ?? false,
    forces: b.forces ?? null,
    orbital_slots: b.orbital_slots ?? null,
    units: b.units ? b.units.map(unit) : null,
    contest: contest(b.contest),
    relocate: b.relocate ?? null,
    pacifying_ticks: b.pacifying_ticks ?? null,
    destroyed: b.destroyed ?? false,
    arsenal: arsenal(b.arsenal),
    strike: strike(b.strike),
    interception: b.interception ?? null,
    disconnected: b.disconnected ?? false,
    local_stock: b.local_stock ?? null,
    overdrive: b.overdrive ? { ...b.overdrive, reason: b.overdrive.reason ?? null } : null,
    feeds_rival_compute: b.feeds_rival_compute ?? null,
    known_rival_arsenal: b.known_rival_arsenal ?? null,
  };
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

function match(m: RawFrame["match"]): Match {
  return {
    mode: m?.mode ?? "opening",
    winning_tier: m?.winning_tier ?? 2,
    outcome: m?.outcome ?? null,
  };
}

function model(m: RawModel): Model {
  return { ...m, benefits: m.benefits ?? [], next_benefits: m.next_benefits ?? [] };
}

function compute(c: RawCompute): Compute {
  return { ...c, agents: c.agents ?? 0, research: c.research ?? 0 };
}

function training(t: Maybe<RawTrainingRun>): TrainingRun | null {
  return t ? { ...t, kind: t.kind ?? "training", site: t.site ?? null, interruption: t.interruption ?? null } : null;
}

function trainingOption(o: Maybe<RawTrainingOption>): TrainingOption | null {
  if (!o) return null;
  return { ...o, kind: o.kind ?? "training", site: o.site ?? null, cost: o.cost ?? { common: 0, volatiles: 0, rare: 0 } };
}

function rival(r: Maybe<RawRival>): Rival | null {
  if (!r) return null;
  const t = r.training;
  return {
    ...r,
    model: model(r.model),
    training: t ? { ...t, kind: t.kind ?? "training", site: t.site ?? null, interruption: t.interruption ?? null } : null,
    personality: r.personality ?? "easy",
    collapse: r.collapse ?? null,
  };
}

function step(s: RawStep): TierStep {
  return { ...s, required_worlds: s.required_worlds ?? 0, requirements: s.requirements ?? [] };
}

/** Fill every field the contract promises; leave every value the sim sent alone. */
export function normalizeFrame(raw: RawFrame | Frame): Frame {
  const f = raw as RawFrame;
  return {
    ...f,
    model: model(f.model),
    compute: compute(f.compute),
    training: training(f.training),
    training_option: trainingOption(f.training_option),
    bodies: f.bodies.map(normalizeBody),
    transits: f.transits.map((t) => ({ ...t, owner: t.owner ?? "you", forces: t.forces ?? null, strike: t.strike ?? null })),
    events: f.events.map((e) => ({ ...e, actor: e.actor ?? null, transit: e.transit ?? null, agent: e.agent ?? null })),
    incidents: f.incidents ? f.incidents.map(incident) : [],
    opening: f.opening ?? null,
    match: match(f.match),
    rival: rival(f.rival),
    agents: f.agents ? f.agents.map((a) => ({ ...a, deploy_order: a.deploy_order ?? null })) : [],
    research: f.research ?? null,
    collapse: f.collapse ?? null,
    path: f.path ? f.path.map(step) : [],
  };
}
