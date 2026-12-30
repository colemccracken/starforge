/**
 * Starforge sim <-> UI contract.
 *
 * This file is the single source of truth for the boundary between the Rust
 * simulation (compiled to WebAssembly from `crates/starforge-wasm`) and the
 * browser UI. The Rust side serializes exactly these shapes (snake_case
 * fields, snake_case string enums). Change this file first, then both sides.
 *
 * ## WebAssembly ABI
 *
 * The module is built for `wasm32-unknown-unknown` with no wasm-bindgen and
 * needs NO imports (instantiate with `{}`). It exports:
 *
 *   memory                               linear memory
 *   sf_alloc(len: u32) -> u32            allocate `len` bytes, returns pointer
 *   sf_free(ptr: u32, len: u32)          free a buffer from sf_alloc / sf_call
 *   sf_call(ptr: u32, len: u32) -> u32   run one request; returns response pointer
 *   sf_last_len() -> u32                 byte length of the last sf_call response
 *
 * A call: write the UTF-8 JSON `Request` into a buffer from `sf_alloc`, call
 * `sf_call`, read `sf_last_len()` bytes of UTF-8 JSON `Response` at the
 * returned pointer, then `sf_free` both buffers. The module holds one game
 * session at a time. Re-read `memory.buffer` after every call (it can grow).
 *
 * All numbers are integers. Nothing here is floating point.
 *
 * ## Matches
 *
 * Two modes share this contract. The opening is the solo tutorial slice. A
 * skirmish is the player against one scripted rival (later: one to three, or
 * none at all, a solo game: see `NewGame` and `Match.players`); see
 * `docs/rivals-and-worlds-proposal.md`. Every frame is the player's
 * fog-of-war view: nothing about the rival appears here unless the player is
 * entitled to know it.
 *
 * A body's `kind` is its role, and the rules that go with the role show up in
 * the numbers: `Infra.max_level`, `Infra.effect`, `Infra.upgrade` (null when a
 * family cannot be built on that kind) and the option costs.
 *
 * ## Stage 10 (the owner's playtest)
 *
 * Removed outright, in every ruleset: overdrive; the capital (no capital, no
 * collapse countdown, no relocation, no command nexus). A player is out when their
 * original homeworld is captured or destroyed. Their remaining colonies
 * become neutral. The last player holding their homeworld wins by conquest.
 * The exchange belongs to the player.
 *
 * Added: mining focus (`Traits.yields`, `Body.mining`, `set_mining`) and
 * recycling (`Infra.recycle`, `recycle`). Survey probes cover a route in
 * roughly a quarter of the time a colony package takes (no shape change).
 *
 * 10C: worlds orbit the star about three times faster (`Orbit.period_ticks`
 * carries it), starting phases are spread over the whole circle by the seed,
 * and relays just work: every owned world has its uplink from the moment it
 * is claimed or captured. `relay_uplink` is no longer an installation family
 * (never in `Body.infrastructure`, never counted in `orbital_slots.used`);
 * `Body.relay` stays, since a raid can still cut it for a while.
 *
 * Snapshots from before stage 10 are refused by `load` with `invalid_snapshot`
 * and the message "This save is from an earlier version of the game."
 */

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

export type Request =
  /** Parse a system name or decimal seed without changing the current game. */
  | { op: "resolve_seed"; input: string }
  /** Start a fresh match. Replaces any current session. `mode` defaults to "opening". */
  | NewGame
  /** Restore a session from a snapshot string produced by `save`. */
  | { op: "load"; snapshot: string }
  /** Serialize the current session. */
  | { op: "save" }
  /** Advance the simulation by `ticks` (>= 1). */
  | { op: "step"; ticks: number }
  /** Read the player's current frame. `events_from` is the first event index wanted. */
  | { op: "frame"; events_from: number }
  /** Issue a player command; it applies immediately (before the next tick). */
  | { op: "command"; command: Command }
  | PreviewRequest
  /** Stage 13: the rules of a mode, read from the engine's own tables. Needs no game; changes nothing. */
  | RulesRequest
  /** Stage 13: how a fleet against a world would go, by the engine's battle kernel. Needs no game; changes nothing. */
  | BattleForecastRequest
  /** Stage 13: how a salvo against a world would go. Needs no game; changes nothing. */
  | StrikeForecastRequest;

/**
 * new_game gains the rival's personality. Defaults to "easy".
 *
 * new_game gains `rivals`: one to three opponents, each with a personality.
 * `rival` (one opponent) remains as shorthand for `rivals: [rival]`.
 *
 * Stage 9, the solo game: an EMPTY `rivals` is valid in `full` and
 * `skirmish` and means one seat (the player) and no bots.
 *   - `rivals` absent and `rival` absent: one rival, as before.
 *   - `rivals: []`: solo. `rival` is ignored when `rivals` is given.
 *   - `opening` still refuses `rivals` (it is already a solo fixture).
 *   - One to three rivals: exactly as before.
 * An engine from before stage 9 refuses or ignores the empty list and plays
 * one rival; `match.players` says which (the client probes for it).
 */
export type NewGame = {
  op: "new_game";
  /** A system name, an exact decimal string, or a safe integer. */
  seed: number | string;
  mode?: "opening" | "skirmish" | "full";
  rival?: Personality;
  rivals?: Personality[];
};

export type Personality = "easy" | "standard" | "aggressor";

/**
 * A dry run. Returns what issuing `command` right now would cost, how long it
 * would take and, for a fleet, how the sim expects it to go given only what
 * the player knows. Changes nothing. Works for every command.
 */
export type PreviewRequest = { op: "preview"; command: Command };
export type PreviewResponse = { ok: true; preview: CommandPreview } | { ok: false; code: string; message: string };

export interface CommandPreview {
  enabled: boolean;
  /** Why it cannot be issued; null when enabled. */
  reason: string | null;
  cost: Resources;
  /** Travel or build time in ticks, when the command has one. */
  ticks: number | null;
  /**
   * send_fleet, raid and assault against a held world only. launch_strike
   * uses the StrikeForecast shape instead of BattleForecast.
   */
  forecast: BattleForecast | StrikeForecast | null;
  /**
   * Engine addition (optional): plain text about a direct fleet order, such as
   * a withdrawal from a blockade or a flyby of a neutral world.
   */
  detail?: string | null;
  /** Engine addition (optional): a launch window for this order's origin. */
  window?: LaunchWindow | null;
}

/** How the sim expects an attack to go, from the attacker's knowledge at this moment. Deterministic: no dice. */
export interface BattleForecast {
  /** The fight for orbit. Null when the target has no orbital defenders known. */
  orbit: StageForecast | null;
  /** The landing. Null when the fleet carries no ground forces or would not win orbit. */
  surface: StageForecast | null;
  /**
   * Where it ends: "repelled_in_orbit", "blockade" (orbit won, no landing or
   * landing not attempted), "repelled_on_surface", "capture" (a colony changes
   * hands on landing), or "occupation" (the homeworld hold begins).
   *
   * Two more values so the UI need not infer them (replaces behaviour: a raid
   * that lands no longer reports "blockade", and a relief that succeeds no
   * longer reports "occupation"):
   *  - "relay_cut": a raid lands and cuts the relay for the time in `cut_ticks`.
   *  - "relieved": a relief fleet wins back the world (orbit, and the surface if occupied).
   *  - "blockade_broken": a relief fleet wins back orbit but occupiers remain ashore.
   */
  result:
    | "repelled_in_orbit"
    | "blockade"
    | "repelled_on_surface"
    | "capture"
    | "occupation"
    | "relay_cut"
    | "relieved"
    | "blockade_broken"
    /** Engine addition: a stage whose defence the player has never observed. */
    | "unknown";
  /** Occupation only: ticks the attacker must hold before the world changes hands. */
  hold_ticks: number | null;
  /** Raids only: how long the relay stays cut if the raid lands. */
  cut_ticks: number | null;
  /** One line in plain language, with the numbers. */
  summary: string;
  /** True when the defender's numbers are from an old survey and may be stale. */
  stale: boolean;
}

export interface StageForecast {
  attack: number;
  defence: number;
  attacker_wins: boolean;
  /** Units each side is expected to lose in this stage. */
  attacker_losses: Forces;
  defender_losses: Forces;
  /**
   * Whether the defence figure is something the player has actually observed.
   * When false the UI says "unknown", not zero (replaces behaviour: an
   * unobserved defence is no longer forecast as 0 with confidence;
   * `BattleForecast.stale` stays for "observed, but old").
   */
  defence_known: boolean;
  /**
   * Stage 12: how long the engine expects this stage's fighting to last, in
   * ticks (whole rounds; 0 when there is nothing to fight). Older modules leave
   * it out: normalize gives NaN ("not stated").
   */
  ticks: number;
}

/** Exact target so that a delayed order or cancellation cannot affect a different level or project. */
export type QueuedOrder =
  | { type: "upgrade"; body: number; infra: InfraKind; level: number }
  | { type: "research"; track: TrackKind; technology: string };

export type Command =
  /** Wait for materials or throughput. Pay only at start. */
  | { type: "queue"; order: QueuedOrder }
  | { type: "cancel_queued"; order: QueuedOrder }
  /** Send a survey probe to a body. The sim picks the fastest owned origin. */
  | { type: "survey"; target: number }
  /** Send a colony package to claim a surveyed neutral body. */
  | { type: "claim"; target: number }
  /** Build (level 0 -> 1) or upgrade (+1 level) an infrastructure family on an owned body. */
  | { type: "upgrade"; body: number; infra: InfraKind }
  /** Repair a degraded or offline infrastructure family on an owned body. */
  | { type: "repair"; body: number; infra: InfraKind }
  /** Begin the training run toward the next model tier. */
  | { type: "start_training" }
  /** Skirmish: send a pacification force to clear the remnant from a surveyed world. */
  | { type: "pacify"; target: number }
  /** Skirmish: send a raid to cut the relay uplink of a surveyed rival colony. */
  | { type: "raid"; target: number }
  /** Skirmish: send an assault to take a surveyed rival world. Taking a player's homeworld puts them out. */
  | { type: "assault"; target: number }
  /** Activate an agent. It reserves its throughput from free throughput while active. */
  | { type: "deploy_agent"; agent: AgentKind }
  /** Retire an active agent, freeing its throughput at once. */
  | { type: "retire_agent"; agent: AgentKind }
  /** Start one uncompleted project by ID. Omitting technology selects the track default. */
  | { type: "start_research"; track: TrackKind; technology?: string }
  /**
   * Abandon a research project. Progress is lost; materials are not refunded.
   * Use technology for an exact match. A track alone must match just one project.
   * Omit both selectors only when a single project is in progress.
   */
  | { type: "cancel_research"; track?: TrackKind; technology?: string }
  /** Abandon the active training run. Progress is lost; materials are not refunded. */
  | { type: "cancel_training" }
  /** Queue `count` units at a world with the right structure (shipyard ring for warships, military works for ground forces). */
  | { type: "build_unit"; body: number; unit: UnitKind; count: number }
  /** Cancel everything queued (not yet started) for that unit at that world. */
  | { type: "cancel_units"; body: number; unit: UnitKind }
  /**
   * Send forces from one of the player's worlds to any surveyed or owned
   * world: to reinforce it, or to attack it if a rival holds it. Ground
   * forces need at least one warship along to carry and cover them.
   */
  | { type: "send_fleet"; origin: number; target: number; ships: number; troops: number }
  /** Begin building one strategic warhead at a world with a strategic arsenal. Long lead time, high cost. */
  | { type: "build_warhead"; body: number }
  /** Abandon the warhead under construction there. Nothing is refunded. */
  | { type: "cancel_warhead"; body: number }
  /**
   * Launch `warheads` from an arsenal at a surveyed or owned-by-rival world.
   * "cripple" wrecks what is built there; "destroy" kills the world for good
   * and needs any level 4 Military project.
   */
  | { type: "launch_strike"; origin: number; target: number; warheads: number; yield: StrikeYield }
  /**
   * Stage 10: tear a built installation down to nothing and get part of its
   * cost back (`Infra.recycle` says what and how long). The berth or surface
   * site frees, and the refund lands, when the teardown ends.
   */
  | RecycleCommand
  /**
   * Stage 10: point a world's mine at a material. Free and decided at once,
   * but (stage 12) the mine then retools and produces nothing for
   * `MiningOption.retool_ticks`; switching again during a retool restarts it.
   */
  | SetMiningCommand
  /** Stage 12: either party to a battle at this world fights steady or presses from the next round. */
  | { type: "set_stance"; body: number; stance: Stance }
  /** Stage 12, attacker: break off the battle or siege at this world under one parting volley and fall back (`Contest.options.retreat`). */
  | { type: "retreat"; body: number }
  /** Stage 12, attacker holding orbit with troops aboard after a failed landing: commit them to the surface. */
  | { type: "land"; body: number }
  /** Answer an open incident with one of its offered responses. */
  | { type: "respond_incident"; incident: number; response: string }
  /** Trade one material for another through the player's exchange, at the punitive rate in Frame.exchange. */
  | { type: "exchange"; give: Material; get: Material; amount: number };

export type Material = "common" | "volatiles" | "rare";

export type RecycleCommand = { type: "recycle"; body: number; infra: InfraKind };
export type SetMiningCommand = { type: "set_mining"; body: number; material: Material };

export type StrikeYield = "cripple" | "destroy";

/**
 * `assault { target }` remains as a shorthand: the sim assembles the strongest
 * fleet it can from the fastest suitable origin and sends it (replaces
 * behaviour: it is no longer an abstract strength comparison).
 * `raid { target }` remains the cheap strike on a relay, but is now judged
 * against the target's ORBITAL defence (defence lattice and stationed
 * warships), not its ground garrison (replaces behaviour).
 */

export type UnitKind = "warship" | "ground_force";

/**
 * "opening": one player, no rival, ends when the model reaches Analytical.
 * "skirmish": the player against one scripted rival in one system. The rival
 * runs inside the sim; `step` advances both sides.
 * "full": the long match. The same systems as a skirmish, but the model path
 * ends in the ascension sequence (winning_tier 5) instead of at Strategic.
 */
export type MatchMode = "opening" | "skirmish" | "full";

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

export type Failure = { ok: false; code: string; message: string };

export type Response<T = object> = ({ ok: true } & T) | Failure;

export type PlanetFocus = "habitable" | "ice" | "asteroid_belt" | "volcanic";
export type StarKind = "red_dwarf" | "orange_dwarf" | "yellow_dwarf" | "yellow_white";

/** Orbital distances use the same units as Body.orbit.radius. */
export interface SystemStar {
  kind: StarKind;
  habitable_inner: number;
  habitable_outer: number;
}

/** Public map settings shared by all seats. Older saves may have just an archetype.
 * Orbit speed is a percentage of the normal rate around the star. The engine
 * already applies it to period_ticks. Moons keep their local orbital periods. */
export type SystemSettings = (
  | { spacing: number; planet_focus: PlanetFocus; orbit_speed_percent: number }
  | { archetype: string }
) & {
  /** Saves generated before stellar zones retain their original orbits. */
  star?: SystemStar;
  home_moons: number;
};

/** Static opening assessment. Solo compares both potential starts.
 * Timings cover survey, any required pacification and claim from home at base speed. */
export type MapParity = SystemSettings & {
  attempts: number;
  fallback: boolean;
  passed: boolean;
  window_ticks: number;
  sample_step: number;
  matched_starts: boolean;
  checks: {
    metric: string;
    /** Worst time per seat across launch samples, in player order. */
    seat_ticks: number[];
    /** Largest difference at the same launch tick. */
    max_gap: number;
    gap_limit: number;
    time_limit: number | null;
  }[];
};

/** Decimal text preserves all 64 bits, even when Frame.seed exceeds JS precision. */
export interface SystemIdentity {
  seed: string;
  name: string;
  /** Main-sequence spectral type, from F0 through M9. */
  spectral_class: string;
}

export type NewGameResponse = Response<{ system?: SystemIdentity; parity?: MapParity }>;
export type LoadResponse = Response<{ system?: SystemIdentity; parity?: MapParity }>;
export type SaveResponse = Response<{ snapshot: string }>;
export type StepResponse = Response<{ tick: number }>;
export type FrameResponse = Response<{ frame: Frame }>;
export type CommandResponse = Response;

// ---------------------------------------------------------------------------
// Frame: everything the UI needs to draw one moment of the game
// ---------------------------------------------------------------------------

export interface Frame {
  /** Your waiting orders, oldest first. An order that fits can pass one that still has to wait. */
  queue: QueuedOrder[];
  /** Current simulation tick. One tick is one second of game time at 1x speed. */
  tick: number;
  /** The seed this match was generated from. */
  seed: number;
  model: Model;
  /** Empire-wide stockpiles shared across relay-connected worlds. */
  stockpiles: Resources;
  /** Net stockpile change per tick across connected worlds. */
  income: Resources;
  compute: Compute;
  /** The active training run, if any. */
  training: TrainingRun | null;
  /** What starting the next training run would take. Null at the final tier or while one is running. */
  training_option: TrainingOption | null;
  /** Every body in the system, in stable id order. */
  bodies: Body[];
  /** The player's expeditions currently in flight. */
  transits: Transit[];
  /** Player-visible events with index >= the request's `events_from`, oldest first. */
  events: GameEvent[];
  /** Pass this as `events_from` on the next frame request. */
  next_event_index: number;
  /** Progress through the opening. Null in a skirmish. */
  opening: Opening | null;
  /** Which match this is, what wins it, and the result once decided. */
  match: Match;
  /** What the player knows about the rival. Null in the opening and in a solo game. */
  rival: Rival | null;
  /** Every agent role, deployed or not. Empty where agents do not exist (the opening). */
  agents: Agent[];
  /** Research state. Null where research does not exist (the opening). */
  research: Research | null;
  /** Requirements for every model step still ahead, in order, ending at the winning tier. */
  path: TierStep[];
  /** Open incidents on the player's worlds, oldest first. */
  incidents: Incident[];

  // --- More players ---

  /** The viewing player's id. */
  you: number;
  /** Every player in the match, the viewer included, in seat order. What is listed is what is public or known to the viewer. */
  players: Player[];
  /*
   * `Frame.rival` keeps its shape and now means the undefeated opponent
   * closest to winning (ties broken by lowest id), so a two-seat UI keeps
   * working. It gains `id`.
   */
  /**
   * Material exchange offers, or null where the exchange does not exist (the
   * opening). The exchange is the player's, not a place's (stage 10): it
   * draws on the connected pool, or the richest colony's local stores when
   * every relay is cut.
   */
  exchange: ExchangeOffer[] | null;
}

export interface Player {
  id: number;
  /**
   * "Sovereign N" for bots and unjoined seats. In a hosted match a human's
   * joined name (trimmed, at most 24 characters, no control characters) from
   * the moment they join, in every seat's frames and in sentences. In a match
   * of more than two seats no sim sentence says "the rival" for a specific
   * player: it uses this name. Two-seat matches keep the duel's wording.
   */
  name: string;
  you: boolean;
  /** Stable colour slot for this player in this match: 0 is always the viewer; opponents take 1, 2, 3 in seat order. */
  colour: number;
  /** Null for a human player. */
  personality: Personality | null;
  /** Public: every player's model tier. */
  model: { tier: number; name: string };
  /** Worlds the viewer knows this player holds (the viewer's own count is exact). */
  worlds: number;
  /** Their homeworld's body id once the viewer has found it; the viewer's own always. Losing this world eliminates the seat. */
  home: number | null;
  /** Their announced training run or ascension, as RivalTraining; null when none is known. Null for the viewer (see Frame.model). */
  training: RivalTraining | null;
  /** Out of the match: their homeworld has been taken or destroyed. */
  defeated: boolean;
  defeated_tick: number | null;
}

export interface ExchangeOffer {
  give: Material;
  get: Material;
  /** Units of `give` paid per one unit of `get`. */
  rate: number;
  /** Most of `get` the player can buy right now. */
  max: number;
  enabled: boolean;
  reason: string | null;
}

export interface TierStep {
  tier: number;
  name: string;
  kind: "training" | "ascension";
  required_throughput: number;
  required_ticks: number;
  required_worlds: number;
  cost: Resources;
  /** Any other requirement, one plain-language line each (e.g. "A level 3 connected datacenter"). */
  requirements: string[];
}

export interface Forces {
  /** Line warships: fight for orbit, carry and cover ground forces, blockade. */
  ships: number;
  /** Ground forces: take and hold the surface. */
  troops: number;
}

export interface Match {
  mode: MatchMode;
  /** The model tier that wins the match (2 in the opening, 3 in a skirmish). */
  winning_tier: number;
  /** Null while the match is undecided. The sim stops advancing once set. */
  outcome: Outcome | null;
  /**
   * The number of players the match started with: 2 to 4 at a table, 1 in a
   * solo game (stage 9) and in the opening.
   *
   * A solo frame is a whole frame like any other: `frame.players` has one
   * entry (you), `frame.rival` is null, every per-rival list is empty (never
   * missing), and the only outcome is `{ winner: "you", path: "model",
   * winner_id: you, worlds: [{ id: you, worlds: n }] }`; there is no way to
   * lose. Nothing that needs another player fires (strikes, hostile fleets,
   * intel on rivals, conquest); options that only make
   * sense against another player are absent as in a mode without them, or
   * present and disabled with a `reason`. No sim sentence (events, reasons,
   * blockers) mentions a rival, an enemy, another sovereign or a table.
   * Neutral-world play is unchanged: surveying, claiming, pacifying,
   * incidents, agents, research, the exchange, tiers and ascension.
   */
  players: number;
  /** Whether strategic strikes exist in this mode. Where false, `Body.interception`, `Body.strike` and `Body.arsenal` are null. */
  strikes: boolean;
}

export interface Outcome {
  winner: Owner;
  /**
   * "model": reached the winning tier. "conquest": the last player still
   * holding their original homeworld. Solo games end only by model victory.
   */
  path: "model" | "conquest";
  tick: number;
  /** The winner's player id. */
  winner_id: number;
  /**
   * Each player's world count at the moment the match ended, by player id, so
   * the result card can tell the story. A defeated player's count is always 0,
   * the viewer included (their worlds are remnants); survivors count the
   * worlds held at the end tick.
   */
  worlds: { id: number; worlds: number }[];
}

/** A side in the match, always from the player's point of view. */
export type Owner = "you" | "rival";

/**
 * The rival as the player is allowed to know it. Tier, world count and
 * whether a run is in progress are public. Run progress and the homeworld's
 * identity need intel the engine states in its report (stage 10: any of that
 * player's worlds surveyed or in sensor range).
 */
export interface Rival {
  /** The player id of this opponent. */
  id: number;
  name: string;
  model: Model;
  /** Worlds the rival holds. */
  worlds: number;
  /** Body id of the rival homeworld once the player has surveyed or sighted it. */
  home: number | null;
  /** The rival's announced training run, if one is in progress. */
  training: RivalTraining | null;
  /** Public: the player chose it. Null for a hosted human rival. */
  personality: Personality | null;
}

/**
 * `progress_ticks`, `required_ticks` and `stalled` are now always known for a
 * run toward the match's winning tier and for an ascension (the winning run is
 * public); for earlier runs they stay null until the engine's intel rule is
 * met (stage 10: any of that player's worlds surveyed or in sensor range).
 */
export interface RivalTraining {
  kind: "training" | "ascension";
  /** The site of a rival ascension is public. Null for ordinary runs. */
  site: number | null;
  target_tier: number;
  target_name: string;
  /** Known only once the rival homeworld is surveyed; null otherwise. */
  progress_ticks: number | null;
  required_ticks: number | null;
  stalled: boolean | null;
  /** Why a public run is not progressing, in the sim's words; null while it progresses. */
  interruption: string | null;
}

export interface Resources {
  common: number;
  volatiles: number;
  rare: number;
}

export interface Model {
  /** 1 Foundation, 2 Analytical, 3 Strategic, 4 Transcendent. 5 (Superintelligent) ends a full match. */
  tier: number;
  tier_name: string;
  /** What the current tier grants, one short line each, in the sim's words. */
  benefits: string[];
  /** What the next tier would add; empty at the top tier. */
  next_benefits: string[];
}

/**
 * The compute economy. Energy and datacenter capacity are pooled across
 * relay-connected worlds; throughput is the lesser of the two.
 * Invariant: upkeep + training + agents + research + free == throughput.
 *
 * Training, agents and research all draw on the same free throughput. When
 * throughput falls short the sim sheds load in a fixed order, last first:
 * research pauses, then agents suspend (most recently deployed first), then
 * training stalls. Upkeep is never shed. Everything resumes by itself.
 */
export interface Compute {
  energy: number;
  capacity: number;
  throughput: number;
  /** Which side is holding throughput down. "balanced" when equal. */
  limiter: "energy" | "capacity" | "balanced";
  /** Throughput the sovereign model consumes just to stay active. */
  upkeep: number;
  /** Throughput reserved by the active training run (0 if none). */
  training: number;
  /** Throughput reserved by active, running agents. */
  agents: number;
  /** Throughput reserved by every research project that is running (paused ones reserve none). */
  research: number;
  /** Unreserved throughput. */
  free: number;
}

/**
 * The ascension sequence is the final run of a full match: it is offered as
 * the training option once the model is Transcendent and runs through these
 * same shapes with `kind: "ascension"`. It is public, reveals its site, stops
 * progressing while throughput is short or the site's relay is cut, and is
 * lost if the site is captured.
 */
export interface TrainingRun {
  /** "ascension" for the final sequence; "training" otherwise. */
  kind: "training" | "ascension";
  /** Ascension only: the body whose ascension complex the sequence channels through. */
  site: number | null;
  target_tier: number;
  target_name: string;
  progress_ticks: number;
  required_ticks: number;
  required_throughput: number;
  /** True while throughput has fallen below the requirement; progress is frozen. */
  stalled: boolean;
  /** Why the run is not progressing, in the sim's words; null while it progresses. */
  interruption: string | null;
}

export interface TrainingOption {
  kind: "training" | "ascension";
  /** Materials consumed when the run starts. */
  cost: Resources;
  /** Ascension only: the body holding the ascension complex; null if none exists yet. */
  site: number | null;
  target_tier: number;
  target_name: string;
  required_throughput: number;
  /** Free throughput counted toward the requirement right now. */
  available_throughput: number;
  required_ticks: number;
  required_worlds: number;
  owned_worlds: number;
  enabled: boolean;
  /** Human-readable reasons it cannot start, empty when enabled. */
  blockers: string[];
}

// ---------------------------------------------------------------------------
// Agents and research
// ---------------------------------------------------------------------------

export type AgentKind =
  | "maintenance_overseer"
  | "economic_optimizer"
  | "logistics_coordinator"
  | "scout_director"
  | "research_director"
  | "battle_coordinator";

/** A deployable role that reserves throughput while it runs. There is no cap but throughput. */
export interface Agent {
  kind: AgentKind;
  name: string;
  /** Deployed by the player (whether or not it is currently running). */
  active: boolean;
  /** Deployed but shed for lack of throughput; it does nothing until throughput returns. */
  suspended: boolean;
  /** Throughput it reserves while running. */
  throughput: number;
  /** What it does at the current model tier, with the sim's numbers. */
  effect: string;
  /** What it would do at the next model tier; null at the top tier or when no different. */
  next_effect: string | null;
  /** Whether it can be deployed now. `enabled` is false when already active. */
  deploy: Availability;
  /** The order it was deployed in, so the UI can say which is shed first (highest first). Null when not deployed. */
  deploy_order: number | null;
}

export interface Availability {
  enabled: boolean;
  /** Why not; null when enabled. */
  reason: string | null;
}

export type TrackKind = "economy" | "training" | "inference" | "defense" | "military";

/**
 * Distinct technologies can run in parallel, including within a track. Completing one project in an age
 * opens the next age of the track and leaves all earlier projects available.
 * Each project reserves its own throughput while it runs. Throughput is served upkeep, the training run, agents (in
 * deployment order), then research projects in the order they were started.
 * A project that cannot be served pauses by itself, keeps its progress and
 * resumes when throughput returns; the others carry on.
 */
export interface Research {
  /** Every project in progress, oldest first. Empty when none. Older modules send only `active`; normalize fills this from it. */
  projects: ResearchProject[];
  /** Kept for one stage for older clients: the oldest project, or null. New code reads `projects`. */
  active: ResearchProject | null;
  /** Every track available in this ruleset, in a stable order. */
  tracks: ResearchTrack[];
}

export interface ResearchTrack {
  kind: TrackKind;
  name: string;
  /** The first project on an unresearched track starts here. */
  min_level: number;
  level: number;
  max_level: number;
  /** Every unfinished project, including earlier ages. The engine quotes availability separately. */
  options: ResearchOption[];
  /** Legacy levels that include an alternate project. */
  choice_levels: number[];
  /** Completed technology IDs, including multiple projects per age. */
  completed: string[];
  /** Combined benefits of all completed projects on this track. */
  effect: string | null;
  /** Default project for callers omitting a technology ID. */
  next: ResearchOption | null;
}

/** One independently purchasable project. */
export interface ResearchChoice {
  id: string;
  name: string;
  /** Incremental effect of this choice. */
  effect: string;
}

/** Live quote for an unfinished project. Disabled projects include a reason. */
export interface ResearchOption extends ResearchChoice {
  /** The current blocker permits queueing. Omitted otherwise. */
  queueable?: boolean;
  level: number;
  cost: Resources;
  /** Productive ticks needed (ticks during which it holds its throughput). */
  ticks: number;
  /** Throughput it reserves while running. */
  throughput: number;
  enabled: boolean;
  reason: string | null;
}

export interface ResearchProject {
  track: TrackKind;
  technology: string;
  name: string;
  target_level: number;
  progress_ticks: number;
  required_ticks: number;
  throughput: number;
  /** True while shed for lack of throughput; progress is frozen. */
  paused: boolean;
}

export type BodyKind =
  | "habitable_planet"
  | "barren_world"
  | "volcanic_world"
  | "ice_world"
  | "moon"
  | "asteroid_cluster"
  | "gas_giant";

/**
 * What the player knows about a body.
 *  - obscured: position and rough class only
 *  - surveyed: traits known, no live activity
 *  - owned:    full live detail
 */
export type Intel = "obscured" | "surveyed" | "owned";

/**
 * Circular orbit. Position at tick t, in orbital units, relative to the
 * parent (the star at the origin when `parent` is null):
 *
 *   angle_mdeg = (phase_mdeg + 360000 * t / period_ticks) mod 360000
 *   x = radius * cos(angle), y = radius * sin(angle)
 *
 * The UI may evaluate this with fractional t for smooth motion.
 */
export interface Orbit {
  /** Body id of the parent, or null for bodies orbiting the star. */
  parent: number | null;
  /** Orbit radius in orbital units (the outermost star orbit is roughly 1000). */
  radius: number;
  /** Angle at tick 0, in millidegrees [0, 360000). */
  phase_mdeg: number;
  /** Ticks per full revolution. */
  period_ticks: number;
}

export type Level3 = "low" | "medium" | "high";

export interface Traits {
  /**
   * Stage 10: how well this world yields each material. Every world yields
   * every material at least "low". Known once surveyed or owned.
   */
  yields: { common: Level3; volatiles: Level3; rare: Level3 };
  /** Deprecated (stage 10): the best of `yields`, kept for one stage. Never read it; show `yields`. */
  richness?: Level3;
  /** Energy potential: drives output per energy producer level. */
  energy_potential: Level3;
  /** Build capacity: drives datacenter capacity per level and build speed. */
  build_capacity: Level3;
  /** Environmental hazard: slower construction, faster wear. */
  hazard: boolean;
  /**
   * A hostile remnant holds this world. It cannot be claimed until pacified
   * (never, in the opening). Cleared to false once a pacification lands.
   */
  remnant: boolean;
}

export interface Body {
  id: number;
  /** The bare name ("Frost"). The site is in Body.site and never appended to the name (replaces behaviour). */
  name: string;
  kind: BodyKind;
  orbit: Orbit;
  intel: Intel;
  /** True for the player's homeworld: losing it eliminates them. */
  is_home: boolean;
  /** Known once surveyed or owned. */
  traits: Traits | null;
  /** Owned bodies only: linked to the empire relay network. */
  connected: boolean | null;
  /** Owned bodies only: this world's contribution per tick. */
  output: BodyOutput | null;
  /** Owned bodies only: every infrastructure family that exists or can be built here. */
  infrastructure: Infra[] | null;
  /** Survey action, when this body can be surveyed (not yet surveyed, not owned). */
  survey: ExpeditionOption | null;
  /** Claim action, when this body is surveyed and unowned. */
  claim: ExpeditionOption | null;

  // --- Skirmish fields. In the opening: owner is "you" or null, the rest null/false. ---

  /**
   * Who holds this world as far as the player knows: "you" for owned worlds;
   * "rival" once the player has surveyed it or it is in sensor range; null
   * when unowned or unknown. A rival world keeps `intel` "obscured" or
   * "surveyed"; only the player's own worlds are "owned".
   */
  owner: Owner | null;
  /** True when within sensor range of a world the player owns (always true for owned worlds). */
  in_sensor_range: boolean;
  /** Sensor radius in orbital units around this world. Owned worlds only. */
  sensor_radius: number | null;
  /** The singular site on this world. Known once surveyed or owned; null when none or unknown. */
  site: Site | null;
  /**
   * Relay uplink state. Owned worlds, and rival worlds the player has
   * surveyed. Built in from the moment a world is claimed or captured (stage
   * 10C: nothing to build); a raid can still cut it for a while.
   */
  relay: Relay | null;
  /** Defence against raids and assaults. Owned worlds, and rival or remnant worlds the player has surveyed. */
  garrison: number | null;
  /** Pacify action, when this body is surveyed and held by a remnant. */
  pacify: ExpeditionOption | null;
  /** Raid action, when this body is a surveyed rival world, including its homeworld. */
  raid: RaidOption | null;
  /** Assault action, when this body is a surveyed rival world. */
  assault: AssaultOption | null;

  // --- War ---

  /**
   * Forces stationed here. The player's own are exact. A rival's are shown
   * while the world is in sensor range, or as of the last survey; null when
   * unknown or none.
   */
  forces: Forces | null;
  /** Orbital slots: how many installations this world can hold in orbit and how many are used. Known once surveyed or owned. */
  orbital_slots: { total: number; used: number } | null;
  /** Owned worlds: the units that can be built here. Empty when the world has no shipyard or military works. */
  units: UnitOption[] | null;
  /** An unresolved blockade or invasion at this world, when the player can see it. */
  contest: Contest | null;
  /** Ticks left in Recovery after capture. The saved field name is retained for compatibility. */
  pacifying_ticks: number | null;

  // --- Escalation and friction ---

  /** A dead world: destroyed by a strategic strike. It stays on the map; nothing can be built, claimed or mined there. */
  destroyed: boolean;
  /** Owned worlds with a strategic arsenal: its stock and the warhead being built. Null elsewhere. */
  arsenal: Arsenal | null;
  /** A rival's world the player could strike: the option for each yield. Null when the player has no arsenal or the world is not a legal target. */
  strike: StrikeOptions | null;
  /**
   * How many warheads this world's defences can stop in one salvo, as far as
   * the player knows (their own exactly; a rival's from sensors or the last
   * survey). Null when unknown.
   */
  interception: number | null;
  /**
   * True while the world is cut off from its owner's network (relay cut or
   * blockaded). A disconnected world runs on its own: see `local_stock`.
   */
  disconnected: boolean;
  /**
   * Materials held on a disconnected world. While cut off it banks its own
   * extraction here and pays for its own queues from here; on reconnection the
   * remainder joins the pool; on capture it goes to the captor. Null while connected.
   */
  local_stock: Resources | null;
  /** Whether a rival world is known to feed the rival's compute pool right now (surveyed or in sensor range); null when unknown or not a rival world. */
  feeds_rival_compute: boolean | null;
  /** Engine addition (optional): the player has seen that this rival world has a strategic arsenal. Null when unknown or not a rival world. */
  known_rival_arsenal?: boolean | null;

  // --- More players and playtest additions ---

  /** Which player holds it. Null exactly when `owner` is null. */
  owner_id: number | null;
  /**
   * What an attacker would have to beat here, after every bonus: the player's
   * own worlds exactly; a rival's as last known. Null when unknown.
   */
  defence: {
    orbital: number;
    surface: number;
    /** Last defence observation when a newer salvo updated only interception. Otherwise use intel_tick. */
    observed_tick?: number;
  } | null;
  /**
   * Latest sensor reading, survey or public salvo impact. Null without a
   * reading and equal to the frame tick while in view. For forces and
   * defences, use defence.observed_tick when present.
   */
  intel_tick: number | null;

  // --- Stage 7 ---

  /**
   * The last strategic salvo to arrive at this world. Public, like the launch:
   * every player sees it once it has arrived. Null when none has.
   *
   * Rule (replaces behaviour): when a salvo arrives, every player's knowledge
   * of that world's interception is refreshed to what the salvo met
   * (`interception`, `intel_tick`), because the result is public. A failed
   * salvo therefore teaches the attacker what they are up against.
   */
  last_salvo: SalvoResult | null;
  /**
   * True while damage from a cripple strike is still unrepaired here (at least
   * one building it knocked offline has not been repaired). Known to the owner
   * always, to others while in view or as last surveyed.
   */
  crippled: boolean;

  // --- Stage 10 ---

  /**
   * Owned worlds with a mining site (level >= 1): one option per material,
   * always three, in the order common, volatiles, rare. Null otherwise. A new
   * mine starts on the world's best material. `BodyOutput.income` reflects
   * the current focus.
   */
  mining: MiningOption[] | null;

  // --- Stage 12 ---

  /** Ticks of retooling left on this world's mine; null while it produces. `output.income` reads zero meanwhile. */
  retooling_ticks: number | null;
}

export interface MiningOption {
  material: Material;
  /** Whole-number income per tick this world's mine would give if it worked this material, at its current level and condition. */
  income: Resources;
  /** True for the material being worked now. */
  active: boolean;
  enabled: boolean;
  reason: string | null;
  /** Stage 12: ticks the mine would produce nothing if switched to this now; 0 for the active material. A new mine does not retool. */
  retool_ticks: number;
}

export interface SalvoResult {
  tick: number;
  /** Player id of the launcher. */
  by_id: number;
  yield: "cripple" | "destroy";
  launched: number;
  intercepted: number;
  landed: number;
  /** What it did: "stopped", "crippled", "destroyed" or "disarmed" (the target was no longer a rival's). */
  result: "stopped" | "crippled" | "destroyed" | "disarmed";
}

export interface UnitOption {
  unit: UnitKind;
  name: string;
  /** Cost and build time per unit. */
  cost: Resources;
  ticks: number;
  /** Combat strength per unit, after the owner's research and agents. */
  strength: number;
  enabled: boolean;
  reason: string | null;
  /** Units queued here, including the one in progress. */
  queued: number;
  /** Ticks until the unit in progress completes; null when nothing is building. */
  remaining_ticks: number | null;
  /** How many units of this kind the owner's structures can support, and how many exist (stationed, in flight and queued). */
  supported: { used: number; total: number };
}

/**
 * A fight in progress at a world.
 *  - "orbit_battle" (stage 12): arriving warships fight the world's stationed
 *    warships and lattice in rounds. The world stays connected and its orbital
 *    installations work until orbit falls.
 *  - "surface_battle" (stage 12): orbit is won and troops are fighting the
 *    ground forces and military works in rounds.
 *  - "blockade": the attacker holds orbit. The relay is cut for as long as they do.
 *  - "hold": the attacker also holds the surface and is taking the world. When
 *    `remaining_ticks` reaches zero the world changes hands, damaged.
 * The defender ends a blockade by winning back orbit, and a hold by winning
 * back orbit and then the surface.
 *
 * Relief (stage 12): an owner's fleet arriving to break a blockade or hold
 * fights an orbit battle as the engagement's ATTACKER, so during it
 * `attacker_id` is the world's owner, `forces` the relief fleet, and the hold's
 * `remaining_ticks` may keep running.
 */
export interface Contest {
  attacker: Owner;
  stage: "orbit_battle" | "surface_battle" | "blockade" | "hold";
  remaining_ticks: number | null;
  /** The attacker's forces at the world, as far as the player can see. */
  forces: Forces | null;
  /** Which player is attacking. */
  attacker_id: number;
  /** The full length of the hold, so the UI can draw progress. Null in a blockade. */
  hold_ticks: number | null;
  /** Stage 12: the battle being fought, during "orbit_battle" and "surface_battle"; null otherwise. */
  engagement: Engagement | null;
  /** Stage 12: the viewer's own orders here right now; null when the viewer is not a party. */
  options: ContestOptions | null;
}

export type Stance = "steady" | "press";

/**
 * Stage 12: a battle fought in rounds (`round_ticks` apart). Each round both
 * sides lose units in proportion to the other's strength; fixed defences fire
 * every round and are never damaged; the defender holds ties. "press" deals
 * more and takes more, from the next round. Reinforcements, finished units and
 * finished defence levels count from the next round.
 */
export interface Engagement {
  /** Where the fighting is. */
  stage: "orbit" | "surface";
  /** Ticks until the next round resolves, and the length of a round. */
  next_round_ticks: number;
  round_ticks: number;
  /** Rounds fought so far in this stage. */
  rounds: number;
  attacker: EngagementSide;
  defender: EngagementSide;
  /** What the engine expects if nobody intervenes: who wins this stage and in how many ticks. */
  forecast: { winner: "attacker" | "defender"; ticks: number };
  /** What the last round cost each side, in units. Null before the first round. */
  last_round: { attacker_lost: number; defender_lost: number } | null;
}

export interface EngagementSide {
  /** Player id. */
  id: number;
  /** Units of the kind this stage is fought with (warships in orbit, ground forces on the surface) still fighting. */
  units: number;
  /** Units at the start of this stage, to draw losses against. */
  units_at_start: number;
  /** Total strength this round, including fixed defences and bonuses. */
  strength: number;
  /** Of that, fixed defences (lattice or ground site). 0 for the attacker. */
  fixed: number;
  stance: Stance;
}

export interface ContestOptions {
  /** Attacker: leave under one parting volley. Names the world the fleet falls back to and the trip. Null for the defender. */
  retreat: { enabled: boolean; reason: string | null; destination: number | null; ticks: number | null } | null;
  /** Either party: the stance in force and whether it can be changed now. */
  stance: { current: Stance; enabled: boolean; reason: string | null };
  /** Attacker holding orbit with troops aboard after a failed landing: land them. Null otherwise. */
  land: { enabled: boolean; reason: string | null } | null;
}

/**
 * A one-off feature found on at most one or two worlds per system.
 *  - dormant_array: a pre-built level 3 datacenter, held by a remnant
 *  - deep_vein:     triple rare output from mining here
 *  - tidal_furnace: energy output here swings with orbital position
 */
export type SiteKind = "dormant_array" | "deep_vein" | "tidal_furnace";

export interface Site {
  kind: SiteKind;
  /** Tidal furnace only: energy output right now as a percent of nominal (e.g. 50 to 150). Null for other sites. */
  output_pct: number | null;
  /** Engine addition (optional): the site's effect, in the sim's words (e.g. the mode's own vein multiplier). */
  description?: string;
}

export interface Relay {
  /** "cut": a raid has taken the uplink down; the world is out of its owner's pooled compute. */
  status: "online" | "cut";
  /** Ticks until a cut relay restores itself. Null when online or unknown. */
  restore_ticks: number | null;
}

export interface BodyOutput {
  energy: number;
  capacity: number;
  income: Resources;
}

export type InfraKind =
  | "mining_site"
  | "energy_producer"
  | "datacenter"
  | "shipyard_ring"
  | "military_works"
  | "ascension_complex"
  /** The surface family that builds and launches warheads. */
  | "strategic_arsenal"
  // Orbital installations. `shipyard_ring` above is orbital too.
  | "defense_lattice"
  | "compute_platform"
  | "solar_array";

export type Condition = "operational" | "degraded" | "offline";

export interface Infra {
  kind: InfraKind;
  /** The first build starts at its unlock tier. */
  min_level: number;
  /** 0 means not built yet. */
  level: number;
  max_level: number;
  /** Null when level is 0. */
  condition: Condition | null;
  /** What this family produces now, and at the next level. Null where not applicable. */
  effect: InfraEffect | null;
  /** Build / upgrade to the next level. Null when at max level or not offered in this ruleset. */
  upgrade: ProjectOption | null;
  /** Repair. Null unless degraded or offline. */
  repair: ProjectOption | null;
  /** Work in progress on this family, if any. */
  project: Project | null;
  /** Whether it is an orbital installation (takes an orbital slot). */
  orbital: boolean;
  /** Engine addition (optional): the installation's effect, in plain words. */
  description?: string | null;
  /** Engine addition (optional): ticks until an incident outage here ends; null when none. */
  outage_ticks?: number | null;
  /**
   * Stage 10: present on every built installation the player owns (level
   * >= 1), orbital or surface; null when level is 0, not the player's, or the
   * family can never be recycled. After recycling the family is back at
   * level 0 with its `upgrade` (build) option offered again, and an orbital
   * berth is free.
   */
  recycle: RecycleOption | null;
}

/** Stage 10: tear an installation down to nothing and get part of its cost back. */
export interface RecycleOption {
  /** What comes back: a fixed share (about half) of everything spent building it to its current level. */
  refund: Resources;
  /** Teardown time; 0 when immediate. The berth or surface site frees, and the refund lands, when it ends. */
  ticks: number;
  enabled: boolean;
  /** Why not (work in progress here, the world is under attack, it hosts a running ascension, ...); null when enabled. */
  reason: string | null;
}

/** One line describing an infrastructure family's output, e.g. energy 40 -> 80. */
export interface InfraEffect {
  stat: "energy" | "capacity" | "common" | "volatiles" | "rare";
  current: number;
  /** Value after the next upgrade; equals `current` at max level. */
  next: number;
  /** World income per tick after upgrading a mine under current conditions.
   * Omitted at the cap and on older engines. */
  next_income?: Resources;
  /** Extra capacity when adding solar, or energy when adding compute, from Orbital Mesh. */
  paired_gain?: number;
}

export interface ProjectOption {
  /** An unlocked build or upgrade short of materials can wait for them. */
  queueable?: boolean;
  cost: Resources;
  ticks: number;
  enabled: boolean;
  /** Why it is disabled; null when enabled. */
  reason: string | null;
}

export interface Project {
  /** "recycle" (stage 10) while a teardown takes time. */
  kind: "upgrade" | "repair" | "recycle";
  remaining_ticks: number;
  total_ticks: number;
}

export interface ExpeditionOption {
  cost: Resources;
  /** Travel time in ticks if launched now. Colonies and fleets match orbital velocity. Survey probes fly past without braking. */
  ticks: number;
  /** Body id the expedition would launch from. */
  origin: number;
  enabled: boolean;
  /** Why it is disabled; null when enabled. */
  reason: string | null;
  /**
   * The best launch time within the look-ahead horizon, when waiting beats
   * launching now ("23 s now, 14 s in 2 min"). Null when now is best, or in
   * the opening.
   */
  window: LaunchWindow | null;
}

export interface LaunchWindow {
  /** Travel time in ticks if launched at the best moment. */
  best_ticks: number;
  /** Ticks from now until that moment. */
  wait_ticks: number;
}

/** Body.raid becomes a RaidOption: an ExpeditionOption plus what decides it. */
export interface RaidOption extends ExpeditionOption {
  /** Strength of the raid the player would send now. */
  strength: number;
  /** The target's orbital defence as last known. The raid lands when strength exceeds it. */
  defence: number;
  /** How long the relay would stay cut if it lands, in ticks. */
  cut_ticks: number;
}

/**
 * Body.assault (AssaultOption) keeps `strength` and `defence` (now the orbital
 * attack of the fleet the shorthand would send, and the target's orbital
 * defence as last known) and gains the fleet and its forecast. It stays
 * enabled when the forecast is a defeat (the player may know something the
 * survey does not), but the forecast says so plainly.
 */
export interface AssaultOption extends ExpeditionOption {
  /** Strength of the force the player would send now. */
  strength: number;
  /** The target's defence as last known to the player. */
  defence: number;
  /** The forces the shorthand would send, from `origin`. */
  forces: Forces;
  forecast: BattleForecast;
}

/** Strikes in flight are public: every player sees them, with yield and warhead count. */
export interface Transit {
  id: number;
  kind: "survey" | "claim" | "pacify" | "raid" | "assault" | "fleet" | "strike";
  /** Whose expedition this is. Rival transits appear only while inside the player's sensor range. */
  owner: Owner;
  origin: number;
  destination: number;
  /** Orbital paths use these endpoint ticks, including the destination’s motion until arrival. */
  depart_tick: number;
  arrive_tick: number;
  /** The forces aboard a fleet: the player's own exactly; a rival's while inside sensor range. */
  forces: Forces | null;
  /** A strategic salvo's yield and warhead count. Null for every other kind. */
  strike: { yield: StrikeYield; warheads: number } | null;
  /** Which player sent it. */
  owner_id: number;
}

// ---------------------------------------------------------------------------
// Strategic strikes
// ---------------------------------------------------------------------------

export interface Arsenal {
  warheads: number;
  /** Most the arsenal can hold at its level. */
  capacity: number;
  /** The next warhead. `enabled` false with a reason when one is already building or the arsenal is full. */
  build: ProjectOption;
  /** Ticks until the warhead under construction is ready; null when none is building. */
  remaining_ticks: number | null;
}

export interface StrikeOptions {
  cripple: StrikeOption;
  destroy: StrikeOption;
}

export interface StrikeOption {
  /** Body the salvo would launch from. */
  origin: number;
  /** Flight time in ticks. The launch is announced to every player, with its target and arrival time. */
  ticks: number;
  /** Fewest warheads that get through, given what the player knows of the target's interception. */
  warheads_needed: number;
  /** Warheads available at `origin`. */
  warheads_available: number;
  /** What it would do if it lands, in plain language with numbers. */
  effect: string;
  enabled: boolean;
  reason: string | null;
  /** True when the interception figure is from an old survey. */
  stale: boolean;
}

/** CommandPreview.forecast for launch_strike uses this shape instead of BattleForecast. */
export interface StrikeForecast {
  launched: number;
  intercepted: number;
  /** Warheads expected to land. Zero means the salvo is stopped. */
  landing: number;
  effect: string;
  stale: boolean;
}

// ---------------------------------------------------------------------------
// Incidents (driven by wear and damage; overdrive is gone, stage 10)
// ---------------------------------------------------------------------------

export type IncidentKind =
  | "reactor_fault"
  | "cooling_failure"
  | "mine_collapse"
  | "relay_drift"
  | "labour_unrest"
  | "cascade_outage";

export interface Incident {
  id: number;
  kind: IncidentKind;
  body: number;
  /** The building it concerns, if any. */
  infra: string | null;
  title: string;
  /** What is happening and why it happened here (wear, damage), in plain language. */
  text: string;
  /** Ticks left to answer before the sim applies `default_response`. */
  remaining_ticks: number;
  /** Two or three ways to answer. */
  responses: IncidentResponse[];
  /** The id of the response applied if the player does nothing (always the one that costs no materials). */
  default_response: string;
  /** Set when an agent will answer for the player, and how: e.g. "The Maintenance Overseer will repair it in 4 s." */
  agent_note: string | null;
  /** Engine addition (optional): ticks until the agent answers; null when no agent will. */
  agent_response_ticks?: number | null;
}

export interface IncidentResponse {
  id: string;
  label: string;
  /** The consequence in plain language with numbers. */
  effect: string;
  cost: Resources;
  enabled: boolean;
  reason: string | null;
  /** Engine addition (optional): how long this answer takes the installation offline, in ticks; null when it does not. */
  outage_ticks?: number | null;
}

export type EventTone = "info" | "good" | "warn" | "bad";

export type EventKind =
  | "survey_launched"
  | "survey_arrived"
  | "claim_launched"
  | "claim_arrived"
  | "claim_failed"
  | "project_started"
  | "project_completed"
  | "condition_changed"
  | "training_started"
  | "training_stalled"
  | "training_resumed"
  | "training_completed"
  // Skirmish
  | "pacify_launched"
  | "pacify_arrived"
  | "raid_launched"
  | "raid_arrived"
  | "raid_repelled"
  | "relay_cut"
  | "relay_restored"
  | "assault_launched"
  | "assault_arrived"
  | "assault_repelled"
  | "world_captured"
  | "world_lost"
  | "rival_sighted"
  | "rival_claimed"
  | "rival_incoming"
  | "rival_training_started"
  | "rival_training_stalled"
  | "rival_training_completed"
  | "match_won"
  | "match_lost"
  // Agents, research, ascension
  | "agent_deployed"
  | "agent_retired"
  | "agent_suspended"
  | "agent_resumed"
  | "agent_acted"
  | "research_started"
  | "research_paused"
  | "research_resumed"
  | "research_completed"
  | "research_cancelled"
  | "training_cancelled"
  | "ascension_started"
  | "ascension_interrupted"
  | "ascension_resumed"
  | "rival_ascension_started"
  | "rival_ascension_interrupted"
  | "rival_research_completed"
  // War
  | "unit_built"
  | "fleet_launched"
  | "fleet_arrived"
  | "orbit_won"
  | "orbit_lost"
  | "blockade_started"
  | "blockade_lifted"
  | "landing_won"
  | "landing_lost"
  | "occupation_started"
  | "occupation_broken"
  | "rival_fleet_sighted"
  // Escalation and friction
  | "warhead_built"
  | "strike_launched"
  | "rival_strike_launched"
  | "strike_intercepted"
  | "strike_landed"
  /** Engine addition: a salvo arrived at a world that is no longer a rival's and did nothing. */
  | "strike_disarmed"
  | "world_crippled"
  | "world_destroyed"
  | "incident_opened"
  | "incident_resolved"
  | "incident_defaulted"
  | "world_disconnected"
  | "world_reconnected"
  | "local_stock_delivered"
  // More players
  /**
   * Public: a player is out, at once, when their homeworld falls.
   * `actor_id` is the defeated player; `target_id` the player who took their
   * homeworld, or null if it was destroyed.
   */
  | "player_defeated"
  /** Public: fighting between two OTHER players that the viewer can see (in sensor range). */
  | "foreign_world_captured"
  | "exchange_made"
  // Playtest additions
  /** A voluntary withdrawal from a siege (`occupation_broken` now means only that the defender's side drove the occupiers out). */
  | "siege_withdrawn"
  /** Engine addition: a repeat advisory that a relay feeding a rival's compute has been located. */
  | "training_relay_located"
  // Stage 10
  /** An installation was torn down: `body`, `infra`; the refund is in the sentence. */
  | "infra_recycled"
  /** A world's mine changed material: `body`; the material is in `data`. */
  | "mining_changed"
  // Stage 12: battles in rounds. `data` carries the stage, and on rounds the losses.
  | "battle_started"
  /** One per round, public to both parties and to anyone who can see the world. */
  | "battle_round"
  | "battle_reinforced"
  /** The attacker broke off (after one parting volley, reported as a battle_round). */
  | "battle_retreat"
  | "stance_changed";

/**
 * Structured detail on some events (engine addition): the material on
 * `mining_changed`; the stage, and the round's losses on `battle_round`, on
 * battle events.
 */
export type EventData = { material: Material } | { stage: "orbit" | "surface"; relief?: boolean; attacker_lost?: number; defender_lost?: number };

/**
 * Event hygiene (replaces behaviour):
 *  - `occupation_broken` now means only that the DEFENDER'S side drove the
 *    occupiers out. A voluntary withdrawal emits `siege_withdrawn`.
 *  - On every war event `actor` / `actor_id` is the side that ACTED and `target_id` the side it was done to.
 *  - `tone` is from the viewer's point of view: good when it favours them,
 *    bad when it hurts them, info otherwise.
 *  - Arrival and battle events carry `transit` (the fleet's craft id).
 *  - `rival_sighted` for a colony is emitted once per world per viewer.
 *  - Event and reason sentences do not state durations in ticks; durations
 *    are in fields, and the UI renders clocks.
 */
export interface GameEvent {
  index: number;
  tick: number;
  kind: EventKind;
  tone: EventTone;
  /** Related body, if any. */
  body: number | null;
  /** Related infrastructure family, if any. */
  infra: InfraKind | null;
  /** Whose action this was, when it matters ("rival" for anything the rival did). Null for neutral events. */
  actor: Owner | null;
  /** Plain-language fallback line. The UI may write its own copy per kind. */
  text: string;
  /** The craft it is about, so the UI can group repeats. */
  transit: number | null;
  /** The agent that acted, for agent_* events; null otherwise. */
  agent: string | null;
  /** Which player acted. Null exactly when `actor` is null. */
  actor_id: number | null;
  /** A second player the event concerns (the defender of a world that fell, the target of a strike); null otherwise. */
  target_id: number | null;
  /** Engine addition (optional): a duration the event speaks of (a cut, an outage), in ticks; null when none. */
  duration_ticks?: number | null;
  /** The salvo's numbers on strike events (launched on launch; all four on arrival). Null on other events. `transit` is set on every strike event, launch included. */
  strike: { yield: "cripple" | "destroy"; launched: number; intercepted: number | null; landed: number | null } | null;
  /** The research track a research_* event concerns, or null otherwise. */
  track: TrackKind | null;
  /** Structured detail (see EventData); null when the event has none. */
  data: EventData | null;
}

/** The opening's guided thread. Steps complete in order; `current` is the first incomplete one. */
export type OpeningStep =
  | "survey_a_world"
  | "claim_a_world"
  | "raise_throughput"
  | "start_training"
  | "complete_training";

export interface Opening {
  /** The step the player should work on now, or null when the opening is complete. */
  current: OpeningStep | null;
  completed: OpeningStep[];
  /** True once the model reaches Analytical. */
  finished: boolean;
}

// ---------------------------------------------------------------------------
// Stage 13: the rules and the calculators, read from the engine
// ---------------------------------------------------------------------------
//
// Stateless queries: they accept a mode and work before or during a game,
// leaving the current save and event cursor alone. Every rule number the page
// states in words comes from `rules`; nothing is typed into the copy when the
// engine supplies it. All times are ticks.

export type RulesRequest = { op: "rules"; mode: MatchMode };
export type RulesResponse = { ok: true; rules: GuideRules } | { ok: false; code: string; message: string };

/** One side of a forecast battle. */
export interface Combatant extends Forces {
  /** Completed Military research level, or zero. */
  military?: number;
  /** Exact researched project IDs, overriding the legacy level shorthand. */
  military_projects?: string[];
  /** Legacy levels where this side took the other Military project. */
  military_alternatives?: number[];
  /** Model tier of an active Battle Coordinator; null or absent for none. */
  coordinator_tier?: number | null;
  /** The order in the first defended stage; a later engagement starts steady. */
  stance: Stance;
}

export type BattleForecastRequest = {
  op: "forecast_battle";
  mode: MatchMode;
  attacker: Combatant;
  /**
   * `cut_off` means a prior raid disconnected the world before the fleet arrived.
   * Omitted `homeworld` defaults to true for older calculator requests.
   */
  world: Combatant & { homeworld?: boolean; lattice: number; ground_site: number; cut_off: boolean };
};

export type StrikeForecastRequest = {
  op: "forecast_strike";
  payload_fabrication?: boolean;
  mode: MatchMode;
  warheads: number;
  yield: StrikeYield;
  world: { lattice: number; ground_site: number; ships: number; blockaded: boolean };
};

export interface ForecastStageSide {
  /** Total at the start, fixed defences included, before stances. */
  strength: number;
  /** The part of `strength` installations supply. */
  fixed: number;
  /** Embarked troops lost with their escorts included. */
  losses: Forces;
}

export interface BattleForecastResult {
  /** Chronological; undefended stages are left out. */
  stages: { stage: "orbit" | "surface"; winner: "attacker" | "defender"; attacker: ForecastStageSide; defender: ForecastStageSide; rounds: number; ticks: number }[];
  result: "repelled_in_orbit" | "blockade" | "landing_repelled" | "capture" | "occupation";
  attacker_left: Forces;
  defender_left: Forces;
  /** Only a homeworld has a hold after a successful landing. */
  hold_ticks: number | null;
  /** The serial production bill and the empire-wide support levels it needs. */
  build: { cost: Resources; ticks: number; shipyard_levels: number; works_levels: number };
}

export interface StrikeForecastResult {
  intercepted: number;
  landed: number;
  result: "stopped" | "crippled" | "destroyed";
  needed_to_cripple: number;
  /** Total to launch against these defences, interceptions included. */
  needed_to_destroy: number;
  build: { cost: Resources; ticks: number; arsenal_levels: number };
}

export type BattleForecastResponse = { ok: true; forecast: BattleForecastResult } | { ok: false; code: string; message: string };
export type StrikeForecastResponse = { ok: true; forecast: StrikeForecastResult } | { ok: false; code: string; message: string };

export interface GuideTier {
  tier: number;
  name: string;
  benefits: string[];
  upkeep: number;
  /** Percentage added to connected energy generation and datacenter capacity. */
  efficiency_percent: number;
  /** What reaching this tier takes; Foundation has none. */
  training: null | { cost: Resources; throughput: number; ticks: number; connected_worlds: number; datacenter_level: number; complex: boolean };
}

/** One entry of the tech tree: a stable id (command, family or track spelling; research ends `_1`/`_2`; training is `train_N`). */
export interface GuideUnlockBase {
  id: string;
  /** Model tier needed to use it. */
  tier: number;
  /** Parent ids, not counting the tier itself or contextual blockers. */
  requires: string[];
  /** Available with no rival seats. */
  solo: boolean;
}

export interface GuideInstallation extends GuideUnlockBase {
  kind: "installation";
  placement: "orbital" | "surface";
  max_level: number;
  /** By world kind; zero forbids the family there. */
  world_caps: Partial<Record<BodyKind, number>>;
  /** Same-world working datacenter level needed (the strategic arsenal). */
  datacenter_level: number | null;
  /** Per upgrade at standard capacity, no hazard or bonuses. */
  levels: { level: number; cost: Resources; cost_multiplier: number; ticks: number }[];
  /** The family's effect per working level; keys depend on the family. */
  effect: Record<string, number>;
}

export interface GuideUnit extends GuideUnlockBase {
  kind: "unit";
  name: string;
  factory: string;
  cost: Resources;
  ticks: number;
  strength: number;
  /** Support per working factory level. */
  support: number;
}

export interface GuideResearch extends GuideUnlockBase {
  kind: "research";
  /** A separate row for every independently purchasable project. */
  track: string;
  specialization: boolean;
  name: string;
  level: number;
  ticks: number;
  throughput: number;
  cost: Resources;
  bonuses: Record<string, number>;
  /** Additional benefits of this project. */
  description: string;
  /** Incremental effect of this project, independent of previous choices. */
  gain: string;
}

export interface GuideAgent extends GuideUnlockBase {
  kind: "agent";
  name: string;
  throughput: number;
  effect_by_tier: number[];
  /** Scout Director only; index zero is Foundation. */
  probe_ticks_by_tier: (number | null)[] | null;
}

export type GuideUnlock =
  | GuideInstallation
  | GuideUnit
  | GuideResearch
  | GuideAgent
  | (GuideUnlockBase & { kind: "training"; target_tier: number })
  | (GuideUnlockBase & { kind: "order"; cost?: Resources; ticks?: number; rate?: number; command?: "launch_strike"; landed?: number; description?: string });

export interface GuideRules {
  mode: MatchMode;
  tick_seconds: number;
  tiers: GuideTier[];
  unlocks: GuideUnlock[];
  /** Orbital units/tick². Base, speed and tick limits apply to auxiliary missions. Only non-orbital scenarios use probe_min and probe_divisor. */
  travel: { acceleration: number; probe_acceleration: number; base: number; speed: number; min: number; max: number; probe_divisor: number; probe_min: number };
  navigation: null | { attack_warning: number; fleet_signature: number; window_min: number; window_percent: number; window_horizon: number; window_sample: number };
  battle: null | {
    round_ticks: number;
    damage_percent: number;
    rout_ratio: number;
    min_escort: number;
    min_volley_loss: number;
    tie_winner: "defender";
    stances: { id: Stance; fire_percent: number; exposure_percent: number }[];
    hold_ticks: number;
    /** Recovery after capture. The engine retains its original wire names. */
    pacification_ticks: number;
    pacification_output_percent: number;
    pacification_strength_divisor: number;
    pacification_ground_defence: number;
  };
  /** A successful raid consumes the ascension run's exposure bonus. */
  raid: null | { cost: Resources; strength: number; cut_ticks: number; ascension_strength: number | null };
  /** Ground interception rounds up, ship interception rounds down. */
  strike: null | {
    cost: Resources;
    ticks: number;
    capacity_per_level: number;
    warning_ticks: number;
    travel_multiplier: number;
    lattice_per_level: number;
    ground_level_interval: number;
    intercepting_ground_levels: number[];
    ships_per_intercept: number;
    cripple_landed: number;
    destroy_landed: number;
    cripple_survivor_divisor: number;
    offline_repair_percent: number;
  };
  sensors: null | { base: number; track: string; agent: string };
  /** Trait modifiers low to high; world kinds not listed are at 100%. */
  production: {
    energy_percent: [number, number, number];
    capacity_percent: [number, number, number];
    world_modifiers: Partial<Record<BodyKind, { energy_percent: number; capacity_percent: number; claim_percent: number }>>;
  };
  mining: { base_half_units: { low: number; medium: number; high: number; home: number }; units_divisor: number; off_focus_percent: number; retool_ticks: number; deep_vein_multiplier: number };
  recycling: { refund_percent: number; ticks: number };
  /** Base incident prices and durations for research comparisons. */
  incidents: null | { response_ticks: number; shutdown_ticks: number; shutdown_cost: Resources; cascade_ticks: number };
  /** Pairs are warships and ground forces. */
  bots: null | { easy_muster_tick: number; easy_lattice_level: number; easy_force: [number, number]; aggressor_force: [number, number]; aggressor_limit: [number, number] };
  solo: { rivals: 0; conquest: false; strikes: false };
}
