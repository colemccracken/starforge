/**
 * Mock mind: agents, research, tier benefits and the allocation of free
 * throughput, after content/ruleset.skirmish.yaml / ruleset.full.yaml
 * (`balance.mind`) and the engine's `allocate_mind`. The sentences are the
 * engine's, so the UI can be judged against the words it will really show.
 * The UI never imports this file.
 */
import type { AgentKind, Resources, TrackKind } from "../contract";

export interface AgentRule {
  kind: AgentKind;
  name: string;
  throughput: number;
  /** By model tier 1..4 (tier 5 uses the last). 0 means not yet available. */
  strength: readonly [number, number, number, number];
}

export const AGENTS: readonly AgentRule[] = [
  { kind: "maintenance_overseer", name: "Maintenance Overseer", throughput: 32, strength: [0, 35, 50, 65] },
  { kind: "economic_optimizer", name: "Economic Optimizer", throughput: 20, strength: [0, 80, 100, 120] },
  { kind: "logistics_coordinator", name: "Logistics Coordinator", throughput: 54, strength: [0, 15, 25, 35] },
  { kind: "scout_director", name: "Scout Director", throughput: 24, strength: [0, 50, 75, 100] },
  { kind: "research_director", name: "Research Director", throughput: 64, strength: [0, 50, 75, 100] },
  { kind: "battle_coordinator", name: "Battle Coordinator", throughput: 82, strength: [0, 20, 35, 50] },
];

export function agentRule(kind: AgentKind): AgentRule {
  return AGENTS.find((a) => a.kind === kind)!;
}

export function agentStrength(rule: AgentRule, tier: number): number {
  return rule.strength[Math.min(4, Math.max(1, tier)) - 1]!;
}

export function scoutInterval(strength: number): number {
  return Math.max(1, Math.floor(1200 / Math.max(1, strength)));
}

export function agentEffect(kind: AgentKind, strength: number): string {
  if (strength === 0) return "Unlocks at Analytical.";
  switch (kind) {
    case "maintenance_overseer":
      return `Reduces wear by ${strength}%. Orders repairs at the normal material cost.`;
    case "economic_optimizer":
      return `Adds ${strength}% construction work each tick on connected worlds.`;
    case "logistics_coordinator":
      return `Shortens flights and new relay outages by ${strength}%.`;
    case "scout_director":
      return `Extends sensors by ${strength} units and sends a paid probe to the nearest unsurveyed world every ${scoutInterval(strength)} ticks.`;
    case "research_director":
      return `Adds ${strength}% research progress while the project has compute.`;
    case "battle_coordinator":
      return `Adds ${strength}% to garrison and assault strength.`;
  }
}

export interface TrackRule {
  kind: TrackKind;
  name: string;
  /** The track's value at each level (level 1 first). */
  values: readonly number[];
}

/** The eight tracks every match with a mind offers; a full match adds strategic ordnance (ORDNANCE). */
export const TRACKS: readonly TrackRule[] = [
  { kind: "power_systems", name: "Power Systems", values: [28, 48] },
  { kind: "datacenter_systems", name: "Datacenter Systems", values: [28, 48] },
  { kind: "reliability_systems", name: "Reliability Systems", values: [15, 30] },
  { kind: "extraction_and_industry", name: "Extraction and Industry", values: [35, 65] },
  { kind: "propulsion_and_logistics", name: "Propulsion and Logistics", values: [12, 22] },
  { kind: "sensors_and_intelligence", name: "Sensors and Intelligence", values: [65, 130] },
  { kind: "orbital_warfare", name: "Orbital Warfare", values: [25, 50] },
  { kind: "planetary_warfare", name: "Planetary Warfare", values: [25, 50] },
];

/** Full matches only: the ninth track, which needs Strategic and unlocks arsenals (level 1) and the destroy yield (level 2). */
export const ORDNANCE: TrackRule = { kind: "strategic_ordnance", name: "Strategic Ordnance", values: [1, 2] };

export function trackRule(kind: TrackKind): TrackRule | undefined {
  return kind === ORDNANCE.kind ? ORDNANCE : TRACKS.find((t) => t.kind === kind);
}

export function trackEffect(kind: TrackKind, n: number): string {
  switch (kind) {
    case "power_systems":
      return `Energy production increases by ${n}%.`;
    case "datacenter_systems":
      return `Datacenter capacity increases by ${n}%.`;
    case "reliability_systems":
      return `Wear and new relay outages decrease by ${n}%.`;
    case "extraction_and_industry":
      return `Mine output increases by ${n}%.`;
    case "propulsion_and_logistics":
      return `Expeditions take ${n}% less time.`;
    case "sensors_and_intelligence":
      return `Sensor range increases by ${n} orbital units.`;
    case "orbital_warfare":
      return `Assault strength increases by ${n}%.`;
    case "planetary_warfare":
      return `Garrison strength increases by ${n}%.`;
    case "strategic_ordnance":
      return n >= 2 ? "Destroy a world with two penetrating warheads." : "Build strategic arsenals and launch crippling salvos.";
  }
}

export interface LevelRule {
  tier: number;
  ticks: number;
  throughput: number;
  cost: Resources;
}

/** Research levels, shared by every track. */
export const LEVELS: readonly LevelRule[] = [
  { tier: 2, ticks: 75, throughput: 55, cost: { common: 240, volatiles: 90, rare: 175 } },
  { tier: 3, ticks: 135, throughput: 105, cost: { common: 520, volatiles: 195, rare: 340 } },
];

/** Materials consumed when a run toward the keyed tier starts. */
export const TRAINING_COSTS: Record<number, Resources> = {
  2: { common: 220, volatiles: 75, rare: 80 },
  3: { common: 1050, volatiles: 640, rare: 900 },
  4: { common: 1700, volatiles: 880, rare: 1450 },
  5: { common: 2200, volatiles: 1700, rare: 1920 },
};

/** Power and capacity bonus by model tier (percent). */
export function efficiency(tier: number): number {
  return [0, 0, 8, 12][Math.min(4, Math.max(1, tier)) - 1]!;
}

export const COMPLEX_DATACENTER = 4;
export const ASCENSION_RAID_STRENGTH = 52;
export const FOUNDATION_DATACENTER_CAP = 2;
export const ASCENSION_COMPLEX_COST: Resources = { common: 1200, volatiles: 420, rare: 500 };
export const ASCENSION_COMPLEX_TICKS = 160;

export function benefits(tier: number): string[] {
  switch (tier) {
    case 1:
      return ["Survey, settle, build and train."];
    case 2:
      return ["Deploy agents and research level 1 technologies.", `Build datacenters above level ${FOUNDATION_DATACENTER_CAP}.`];
    case 3:
      return [`Power and capacity increase by ${efficiency(3)}%.`, "Stronger agents and level 2 research."];
    case 4:
      return [
        `Power and capacity increase by ${efficiency(4)}%. Agents operate at full strength.`,
        `Build an ascension complex at a level ${COMPLEX_DATACENTER} datacenter and begin ascension.`,
      ];
    case 5:
      return ["Completing ascension wins the match."];
    default:
      return [];
  }
}

export interface AllocationInput {
  /** Throughput after upkeep. */
  budget: number;
  training: { required: number; held: boolean } | null;
  /** Deployed agents in deployment order. */
  agents: readonly number[];
  /** Research projects' reservations, in the order they were started (stage 11: any number, one per track). */
  research: { projects: readonly number[]; site: boolean };
}

export interface Allocation {
  training: number;
  /** The run cannot progress: too little throughput, or held back by its site or worlds. */
  trainingStalled: boolean;
  agents: number;
  suspended: boolean[];
  /** Throughput held by the projects that run. */
  research: number;
  /** Per project, in start order. */
  researchPaused: boolean[];
  free: number;
}

/**
 * The engine's service order: training first, then agents in the order they
 * were deployed, then research projects in the order they were started. Once
 * training or an agent does not fit, everything after it is shed too, so the
 * last deployed agent and research go first. Each project is then served by
 * itself: one that does not fit pauses, and a later, smaller one may still run.
 */
export function allocate(input: AllocationInput): Allocation {
  let free = Math.max(0, input.budget);
  let blocked = false;
  let training = 0;
  let trainingStalled = false;
  if (input.training) {
    const enough = free >= input.training.required;
    blocked = !enough;
    trainingStalled = !enough || input.training.held;
    if (enough) {
      training = input.training.required;
      free -= training;
    }
  }
  let agents = 0;
  const suspended: boolean[] = [];
  for (const need of input.agents) {
    blocked ||= free < need;
    if (!blocked) {
      free -= need;
      agents += need;
    }
    suspended.push(blocked);
  }
  let research = 0;
  const researchPaused: boolean[] = [];
  for (const need of input.research.projects) {
    const paused = blocked || !input.research.site || free < need;
    if (!paused) {
      free -= need;
      research += need;
    }
    researchPaused.push(paused);
  }
  return { training, trainingStalled, agents, suspended, research, researchPaused, free };
}
