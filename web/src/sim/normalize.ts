/**
 * The one place frames are made whole. A wasm build older than the contract
 * leaves the skirmish fields out entirely; this fills every one of them with
 * the value the contract gives for "not applicable" (null, false, "you"), so
 * the rest of the UI can read the contract as written and never has to ask
 * whether a field exists.
 *
 * It never changes a value the sim did send, and never infers anything the
 * sim did not say: a missing owner is the player's own intel, nothing more.
 */
import type {
  Body,
  ExpeditionOption,
  Frame,
  GameEvent,
  LaunchWindow,
  Match,
  Rival,
  Transit,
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

export type RawFrame = Omit<Frame, "bodies" | "transits" | "events" | "match" | "rival" | "opening"> & {
  bodies: RawBody[];
  transits: RawTransit[];
  events: RawEvent[];
  opening?: Maybe<Frame["opening"]>;
  match?: Maybe<Partial<Match>>;
  rival?: Maybe<Rival>;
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

/** Fill every field the contract promises; leave every value the sim sent alone. */
export function normalizeFrame(raw: RawFrame | Frame): Frame {
  const f = raw as RawFrame;
  return {
    ...f,
    bodies: f.bodies.map(normalizeBody),
    transits: f.transits.map((t) => ({ ...t, owner: t.owner ?? "you" })),
    events: f.events.map((e) => ({ ...e, actor: e.actor ?? null })),
    opening: f.opening ?? null,
    match: match(f.match),
    rival: f.rival ?? null,
  };
}
