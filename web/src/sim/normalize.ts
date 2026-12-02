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
 */
import type {
  Body,
  Compute,
  ExpeditionOption,
  Frame,
  GameEvent,
  LaunchWindow,
  Match,
  Model,
  Rival,
  RivalTraining,
  Transit,
  TrainingOption,
  TrainingRun,
  AssaultOption,
} from "./contract";

type Maybe<T> = T | null | undefined;

type RawOption = Omit<ExpeditionOption, "window"> & { window?: Maybe<LaunchWindow> };
type RawAssault = Omit<AssaultOption, "window"> & { window?: Maybe<LaunchWindow> };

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
  | "claim";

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
  raid?: Maybe<RawOption>;
  assault?: Maybe<RawAssault>;
};

export type RawTransit = Omit<Transit, "owner"> & { owner?: Maybe<Transit["owner"]> };
export type RawEvent = Omit<GameEvent, "actor"> & { actor?: Maybe<GameEvent["actor"]> };

type Optional<T, K extends keyof T> = Omit<T, K> & { [P in K]?: Maybe<T[P]> };

export type RawModel = Optional<Model, "benefits" | "next_benefits">;
export type RawCompute = Optional<Compute, "agents" | "research">;
export type RawTrainingRun = Optional<TrainingRun, "kind" | "site">;
export type RawTrainingOption = Optional<TrainingOption, "kind" | "site" | "cost">;
export type RawRivalTraining = Optional<RivalTraining, "kind" | "site">;
export type RawRival = Omit<Rival, "model" | "training"> & { model: RawModel; training: Maybe<RawRivalTraining> };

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
> & {
  bodies: RawBody[];
  transits: RawTransit[];
  events: RawEvent[];
  opening?: Maybe<Frame["opening"]>;
  match?: Maybe<Partial<Match>>;
  rival?: Maybe<RawRival>;
  model: RawModel;
  compute: RawCompute;
  training: Maybe<RawTrainingRun>;
  training_option: Maybe<RawTrainingOption>;
  agents?: Maybe<Frame["agents"]>;
  research?: Maybe<Frame["research"]>;
};

function option(o: Maybe<RawOption>): ExpeditionOption | null {
  if (!o) return null;
  return { ...o, window: o.window ?? null };
}

function assault(o: Maybe<RawAssault>): AssaultOption | null {
  if (!o) return null;
  return { ...o, window: o.window ?? null };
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
    raid: option(b.raid),
    assault: assault(b.assault),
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
  return t ? { ...t, kind: t.kind ?? "training", site: t.site ?? null } : null;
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
    training: t ? { ...t, kind: t.kind ?? "training", site: t.site ?? null } : null,
  };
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
    transits: f.transits.map((t) => ({ ...t, owner: t.owner ?? "you" })),
    events: f.events.map((e) => ({ ...e, actor: e.actor ?? null })),
    opening: f.opening ?? null,
    match: match(f.match),
    rival: rival(f.rival),
    agents: f.agents ?? [],
    research: f.research ?? null,
  };
}
