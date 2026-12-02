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
 * skirmish is the player against one scripted rival; see
 * `docs/rivals-and-worlds-proposal.md`. Every frame is the player's
 * fog-of-war view: nothing about the rival appears here unless the player is
 * entitled to know it.
 *
 * A body's `kind` is its role, and the rules that go with the role show up in
 * the numbers: `Infra.max_level`, `Infra.effect`, `Infra.upgrade` (null when a
 * family cannot be built on that kind) and the option costs.
 */

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

export type Request =
  /** Start a fresh match. Replaces any current session. `mode` defaults to "opening". */
  | { op: "new_game"; seed: number; mode?: MatchMode }
  /** Restore a session from a snapshot string produced by `save`. */
  | { op: "load"; snapshot: string }
  /** Serialize the current session. */
  | { op: "save" }
  /** Advance the simulation by `ticks` (>= 1). */
  | { op: "step"; ticks: number }
  /** Read the player's current frame. `events_from` is the first event index wanted. */
  | { op: "frame"; events_from: number }
  /** Issue a player command; it applies immediately (before the next tick). */
  | { op: "command"; command: Command };

export type Command =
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
  /** Skirmish: send an assault to take a surveyed rival world. Taking the rival homeworld wins. */
  | { type: "assault"; target: number }
  /** Activate an agent. It reserves its throughput from free throughput while active. */
  | { type: "deploy_agent"; agent: AgentKind }
  /** Retire an active agent, freeing its throughput at once. */
  | { type: "retire_agent"; agent: AgentKind }
  /** Begin the next level of a research track. One project at a time. */
  | { type: "start_research"; track: TrackKind }
  /** Abandon the active research project. Progress is lost; materials are not refunded. */
  | { type: "cancel_research" }
  /** Abandon the active training run. Progress is lost; materials are not refunded. */
  | { type: "cancel_training" };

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

export type NewGameResponse = Response;
export type LoadResponse = Response;
export type SaveResponse = Response<{ snapshot: string }>;
export type StepResponse = Response<{ tick: number }>;
export type FrameResponse = Response<{ frame: Frame }>;
export type CommandResponse = Response;

// ---------------------------------------------------------------------------
// Frame: everything the UI needs to draw one moment of the game
// ---------------------------------------------------------------------------

export interface Frame {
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
  /** What the player knows about the rival. Null in the opening. */
  rival: Rival | null;
  /** Every agent role, deployed or not. Empty where agents do not exist (the opening). */
  agents: Agent[];
  /** Research state. Null where research does not exist (the opening). */
  research: Research | null;
}

export interface Match {
  mode: MatchMode;
  /** The model tier that wins the match (2 in the opening, 3 in a skirmish). */
  winning_tier: number;
  /** Null while the match is undecided. The sim stops advancing once set. */
  outcome: Outcome | null;
}

export interface Outcome {
  winner: Owner;
  /** "model": reached the winning tier. "conquest": took the other homeworld. */
  path: "model" | "conquest";
  tick: number;
}

/** A side in the match, always from the player's point of view. */
export type Owner = "you" | "rival";

/**
 * The rival as the player is allowed to know it. Tier, world count and
 * whether a run is in progress are public. Run progress and the homeworld's
 * identity need a survey of the rival homeworld.
 */
export interface Rival {
  name: string;
  model: Model;
  /** Worlds the rival holds. */
  worlds: number;
  /** Body id of the rival homeworld once the player has surveyed or sighted it. */
  home: number | null;
  /** The rival's announced training run, if one is in progress. */
  training: RivalTraining | null;
}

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
  /** Throughput reserved by the active research project while it is running. */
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
}

export interface Availability {
  enabled: boolean;
  /** Why not; null when enabled. */
  reason: string | null;
}

export type TrackKind =
  | "power_systems"
  | "datacenter_systems"
  | "reliability_systems"
  | "extraction_and_industry"
  | "propulsion_and_logistics"
  | "sensors_and_intelligence"
  | "orbital_warfare"
  | "planetary_warfare"
  | "strategic_ordnance";

export interface Research {
  /** The project in progress, if any. One at a time. */
  active: ResearchProject | null;
  /** Every track available in this ruleset, in a stable order. */
  tracks: ResearchTrack[];
}

export interface ResearchTrack {
  kind: TrackKind;
  name: string;
  level: number;
  max_level: number;
  /** What the track gives at its current level; null at level 0. */
  effect: string | null;
  /** The next level, or null at max level. */
  next: ResearchOption | null;
}

export interface ResearchOption {
  cost: Resources;
  /** Productive ticks needed (ticks during which it holds its throughput). */
  ticks: number;
  /** Throughput it reserves while running. */
  throughput: number;
  /** What completing it gives, with numbers. */
  effect: string;
  enabled: boolean;
  reason: string | null;
}

export interface ResearchProject {
  track: TrackKind;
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
  /** Extraction richness: drives materials income from mining. */
  richness: Level3;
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
  name: string;
  kind: BodyKind;
  orbit: Orbit;
  intel: Intel;
  /** True for the player's homeworld. */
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
  /** Relay uplink state. Owned worlds, and rival worlds the player has surveyed. */
  relay: Relay | null;
  /** Defence against raids and assaults. Owned worlds, and rival or remnant worlds the player has surveyed. */
  garrison: number | null;
  /** Pacify action, when this body is surveyed and held by a remnant. */
  pacify: ExpeditionOption | null;
  /** Raid action, when this body is a surveyed rival colony (never the rival homeworld). */
  raid: ExpeditionOption | null;
  /** Assault action, when this body is a surveyed rival world. */
  assault: AssaultOption | null;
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
  | "command_nexus"
  | "mining_site"
  | "energy_producer"
  | "datacenter"
  | "relay_uplink"
  | "shipyard_ring"
  | "military_works"
  | "ground_defense_site"
  | "ascension_complex";

export type Condition = "operational" | "degraded" | "offline";

export interface Infra {
  kind: InfraKind;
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
}

/** One line describing an infrastructure family's output, e.g. energy 40 -> 80. */
export interface InfraEffect {
  stat: "energy" | "capacity" | "common" | "volatiles" | "rare";
  current: number;
  /** Value after the next upgrade; equals `current` at max level. */
  next: number;
}

export interface ProjectOption {
  cost: Resources;
  ticks: number;
  enabled: boolean;
  /** Why it is disabled; null when enabled. */
  reason: string | null;
}

export interface Project {
  kind: "upgrade" | "repair";
  remaining_ticks: number;
  total_ticks: number;
}

export interface ExpeditionOption {
  cost: Resources;
  /** Travel time in ticks if launched now. */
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

/** An assault adds the numbers that decide it: it succeeds when strength exceeds defence. */
export interface AssaultOption extends ExpeditionOption {
  /** Strength of the force the player would send now. */
  strength: number;
  /** The target's defence as last known to the player. */
  defence: number;
}

export interface Transit {
  id: number;
  kind: "survey" | "claim" | "pacify" | "raid" | "assault";
  /** Whose expedition this is. Rival transits appear only while inside the player's sensor range. */
  owner: Owner;
  origin: number;
  destination: number;
  depart_tick: number;
  arrive_tick: number;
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
  | "rival_research_completed";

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
