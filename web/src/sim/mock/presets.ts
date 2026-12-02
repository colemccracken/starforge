/**
 * Dev presets: script the mock into each important UI state so it can be
 * viewed and screenshotted without playing for minutes. Reached with
 * `?state=<name>` or from the dev panel (backtick key).
 */
import type { Forces, MatchMode } from "../contract";
import type { MockSim, MockState } from "./mock";
import { SK } from "./skirmish";

export interface PresetInfo {
  name: string;
  label: string;
  note: string;
  mode: MatchMode;
  /** The dev panel's heading. */
  group: "opening" | "skirmish" | "mind" | "war" | "full";
}

const OPENING_PRESETS: readonly Omit<PresetInfo, "mode" | "group">[] = [
  { name: "opening", label: "Opening", note: "Tick 0 on Helios" },
  { name: "probe", label: "Probe in flight", note: "Survey probe en route" },
  { name: "reveal", label: "Reveal beat", note: "Probe lands in 1 s" },
  { name: "surveyed", label: "Surveyed world", note: "Neighbour surveyed, selected" },
  { name: "claiming", label: "Claim in flight", note: "Colony package en route" },
  { name: "arrival", label: "Arrival beat", note: "Colony lands in 1 s" },
  { name: "colony", label: "Colony", note: "Two worlds, relay lit" },
  { name: "upgrading", label: "Mid-upgrade", note: "Datacenter upgrading on Helios" },
  { name: "bottleneck", label: "Bottleneck", note: "Capacity 80, energy 40" },
  { name: "ready", label: "Ready to train", note: "Throughput 80, training enabled" },
  { name: "training", label: "Training", note: "Run in progress" },
  { name: "stalled", label: "Stalled", note: "Energy degraded mid-run" },
  { name: "complete", label: "Completion beat", note: "Run completes in 3 s" },
  { name: "endcard", label: "End card", note: "Opening finished" },
  { name: "damaged", label: "Damaged", note: "Degraded datacenter, repair" },
];

const SKIRMISH_PRESETS: readonly Omit<PresetInfo, "mode" | "group">[] = [
  { name: "sk-start", label: "Match start", note: "Skirmish, tick 0 on Helios" },
  { name: "sk-contested", label: "Contested", note: "Rival sighted; a rival colony package heads for a world you want" },
  { name: "sk-remnant", label: "Remnant site", note: "Remnant world with the dormant array, pacify offered" },
  { name: "sk-rival-run", label: "Rival run ?", note: "Rival run announced, progress unknown" },
  { name: "sk-rival-known", label: "Rival run known", note: "Rival homeworld surveyed; its winning run, progress known" },
  { name: "sk-window", label: "Launch window", note: "A launch window about to open" },
  { name: "sk-raid-inbound", label: "Raid inbound", note: "A rival raid closing on your colony" },
  { name: "sk-relay-cut", label: "Relay cut", note: "Your colony's relay cut, training stalled" },
  { name: "sk-hostile", label: "Raid / assault", note: "Raid and assault offered against a rival world" },
  { name: "sk-won-model", label: "Won: model", note: "Result card" },
  { name: "sk-lost-model", label: "Lost: model", note: "Result card" },
  { name: "sk-won-conquest", label: "Won: conquest", note: "Result card" },
  { name: "sk-lost-conquest", label: "Lost: conquest", note: "Result card" },
];

/** The mind, in a skirmish at Analytical or above. */
const MIND_PRESETS: readonly Omit<PresetInfo, "mode" | "group">[] = [
  { name: "mind-agents", label: "Agents ready", note: "Analytical; agents available, none deployed" },
  { name: "mind-suspended", label: "Agent suspended", note: "Five agents deployed; a cut relay suspends the last one" },
  { name: "mind-research", label: "Researching", note: "A research project in progress" },
  { name: "mind-paused", label: "Research paused", note: "Research paused by a throughput shortfall" },
  { name: "mind-contest", label: "Training stalled", note: "Training, agents and research compete; a cut relay stalls training and everything behind it" },
  { name: "mind-tierup", label: "Tier-up beat", note: "The run to Strategic completes in 3 s" },
];

/** The war, in a skirmish at Analytical with shipyard, works and forces on both sides. */
const WAR_PRESETS: readonly Omit<PresetInfo, "mode" | "group">[] = [
  { name: "war-start", label: "Rival choice", note: "Start screen: choose the rival's personality" },
  { name: "war-slots-full", label: "Orbit full", note: "Homeworld's three berths taken; another orbital install refused" },
  { name: "war-building", label: "Building units", note: "Warships and ground forces queued at the homeworld" },
  { name: "war-compose-win", label: "Composer: wins", note: "Fleet composer: an attack that lands and begins a hold" },
  { name: "war-compose-lose", label: "Composer: loses", note: "Fleet composer: an attack lost in orbit" },
  { name: "war-compose-stale", label: "Composer: stale", note: "Fleet composer against an old survey" },
  { name: "war-fleet", label: "Fleets in flight", note: "Your attack fleet en route, and a reinforcement" },
  { name: "war-incoming", label: "Incoming attack", note: "A rival fleet closing on your colony" },
  { name: "war-blockading", label: "You blockade", note: "Your fleet holds orbit at a rival colony" },
  { name: "war-holding", label: "You hold", note: "Your troops are down at a rival colony; the hold runs" },
  { name: "war-besieged", label: "Besieged", note: "The rival holds your colony; the hold runs" },
  { name: "war-relief", label: "Relief arriving", note: "Your colony blockaded; your relief lands in seconds" },
  { name: "war-captured", label: "Just captured", note: "A rival colony just taken: damaged and settling" },
  { name: "war-collapse", label: "Your collapse", note: "Your capital fell; the countdown runs" },
  { name: "war-rival-collapse", label: "Rival collapse", note: "You took the rival's capital; its countdown runs" },
  { name: "war-relocating", label: "Relocating", note: "Your capital moving to a colony during your collapse" },
  { name: "war-won-conquest", label: "Won: conquest", note: "Result card after the rival's collapse ran out" },
  { name: "war-lost-conquest", label: "Lost: conquest", note: "Result card after your collapse ran out" },
];

const FULL_PRESETS: readonly Omit<PresetInfo, "mode" | "group">[] = [
  { name: "full-start", label: "Full match", note: "Full match, tick 0" },
  { name: "full-complex", label: "Complex built", note: "Transcendent, ascension complex built, ascension offered" },
  { name: "full-ascending", label: "Ascending", note: "Your ascension running" },
  { name: "full-interrupted", label: "Interrupted", note: "Your ascension interrupted: the site's relay is cut" },
  { name: "full-rival-asc", label: "Rival ascends", note: "Rival ascension announced, its site revealed" },
  { name: "full-won", label: "Won: ascension", note: "Result card" },
  { name: "full-lost", label: "Lost: ascension", note: "Result card" },
];

export const PRESETS: readonly PresetInfo[] = [
  ...OPENING_PRESETS.map((p) => ({ ...p, mode: "opening" as const, group: "opening" as const })),
  ...SKIRMISH_PRESETS.map((p) => ({ ...p, mode: "skirmish" as const, group: "skirmish" as const })),
  ...MIND_PRESETS.map((p) => ({ ...p, mode: "skirmish" as const, group: "mind" as const })),
  ...WAR_PRESETS.map((p) => ({ ...p, mode: "skirmish" as const, group: "war" as const })),
  ...FULL_PRESETS.map((p) => ({ ...p, mode: "full" as const, group: "full" as const })),
];

export interface PresetResult {
  select: number | null;
  /** Show the end card immediately rather than playing the beat. */
  showEndCard?: boolean;
  /** Play the rival-run announcement on arrival. */
  announce?: boolean;
  /** Open the mind drawer on this tab. */
  mind?: "agents" | "research";
  /** Open the fleet composer with this order. */
  composer?: { origin?: number; target?: number; forces?: Forces };
  /** Show the start screen in this mode instead of play. */
  start?: MatchMode;
  /** The player's capital relocation under way (the game remembers it from the order). */
  relocation?: { body: number; ticks: number; done: number };
}

export const PRESET_SEED = 482913;

export function applyPreset(sim: MockSim, name: string, seed = PRESET_SEED): PresetResult {
  if (name.startsWith("sk-")) return applySkirmish(sim, name, seed);
  if (name.startsWith("mind-")) return applyMind(sim, name, seed);
  if (name.startsWith("war-")) return applyWar(sim, name, seed);
  if (name.startsWith("full-")) return applyFull(sim, name, seed);
  sim.newGame(seed);
  const st = () => sim.debugState;
  const home = st().bodies.find((b) => b.is_home)!;
  const neighbour =
    st().bodies.find((b) => b.orbit.parent === null && b.orbit.radius === 428) ??
    st().bodies.find((b) => !b.is_home && b.orbit.parent === null)!;
  const rich = () => sim.grant({ common: 600, volatiles: 200, rare: 60 });
  const intel = () => st().bodies.find((b) => b.id === neighbour.id)!.intel;
  const transitTo = (kind: "survey" | "claim") =>
    st().transits.find((t) => t.kind === kind && t.destination === neighbour.id);
  const upgrade = (infra: "datacenter" | "energy_producer" | "mining_site") =>
    sim.command({ type: "upgrade", body: home.id, infra });
  const projectDone = (infra: string) =>
    !st().bodies.find((b) => b.id === home.id)!.infra.find((f) => f.kind === infra)?.project;

  const order = PRESETS.map((p) => p.name);
  const at = order.indexOf(name);
  const reach = (n: string) => at >= order.indexOf(n);
  const result: PresetResult = { select: null };
  if (at < 0 || name === "opening") return result;

  // survey
  sim.command({ type: "survey", target: neighbour.id });
  result.select = neighbour.id;
  if (name === "probe") {
    sim.step(6);
    return result;
  }
  const surveyArrive = transitTo("survey")!.arrive_tick;
  if (name === "reveal") {
    sim.step(surveyArrive - st().tick - 1);
    return result;
  }
  sim.runUntil(() => intel() !== "obscured", 200);
  sim.step(1);
  if (name === "surveyed") return result;

  // claim
  sim.command({ type: "claim", target: neighbour.id });
  if (name === "claiming") {
    sim.step(8);
    return result;
  }
  const claimArrive = transitTo("claim")!.arrive_tick;
  if (name === "arrival") {
    sim.step(claimArrive - st().tick - 1);
    return result;
  }
  sim.runUntil(() => intel() === "owned", 300);
  sim.step(2);
  if (name === "colony") return result;

  if (name === "damaged") {
    rich();
    sim.setCondition(home.id, "datacenter", "degraded");
    sim.step(1);
    result.select = home.id;
    return result;
  }

  // the bottleneck: capacity first
  rich();
  upgrade("datacenter");
  result.select = home.id;
  if (name === "upgrading") {
    sim.step(9);
    return result;
  }
  sim.runUntil(() => projectDone("datacenter"), 200);
  sim.step(1);
  if (name === "bottleneck") return result;

  // fix it
  rich();
  upgrade("energy_producer");
  sim.runUntil(() => projectDone("energy_producer"), 200);
  sim.step(1);
  if (name === "ready") return result;

  sim.command({ type: "start_training" });
  if (reach("training") && name === "training") {
    sim.step(38);
    return result;
  }
  if (name === "stalled") {
    sim.step(55);
    sim.setCondition(home.id, "energy_producer", "degraded");
    sim.step(2);
    return result;
  }
  if (name === "complete") {
    sim.setTrainingProgress(97);
    return result;
  }
  // endcard
  sim.setTrainingProgress(99);
  sim.step(1);
  result.showEndCard = true;
  return result;
}

// ------------------------------------------------------------------ skirmish

type SkPreset = (typeof SKIRMISH_PRESETS)[number]["name"];

/**
 * A mid-game position most skirmish presets start from: three worlds each,
 * a few of the inner worlds surveyed, two minutes in, the rival held still
 * for a while so the scene stays put long enough to look at.
 */
function midgame(sim: MockSim) {
  const st = () => sim.debugState;
  const find = (pred: (b: MockState["bodies"][number]) => boolean) => st().bodies.find(pred)!;
  const home = find((b) => b.is_home);
  const theirs = find((b) => !!b.rival_home);
  const inner = st()
    .bodies.filter((b) => b.orbit.parent === null && b.orbit.radius < 500)
    .sort((a, b) => a.orbit.radius - b.orbit.radius);
  const at = (r: number) => inner.find((b) => b.orbit.radius === r) ?? inner[0]!;
  const myMoon = find((b) => b.orbit.parent === home.id);
  const theirMoon = find((b) => b.orbit.parent === theirs.id);
  const colony = at(285); // an ice world: compute
  const forge = at(315); // a volcanic world: energy
  // the barren world beside home: five worlds, the engine's gate for the winning run
  const neighbour = find((b) => b.kind === "barren_world" && b.orbit.parent === null && b.orbit.radius === 680 && Math.abs(b.orbit.phase_mdeg - home.orbit.phase_mdeg) < 20000);
  sim.debugQuietRival(360);
  for (const id of [myMoon.id, colony.id, forge.id, neighbour.id]) sim.debugGive(id, "you");
  for (const id of [theirMoon.id, at(75).id, at(255).id]) sim.debugGive(id, "rival");
  sim.debugLevel(home.id, "energy_producer", 2);
  sim.debugLevel(home.id, "datacenter", 2);
  sim.debugLevel(colony.id, "datacenter", 3);
  sim.debugLevel(forge.id, "energy_producer", 2);
  for (const b of inner) if (b.orbit.radius <= 225 && !b.owner && b.intel === "obscured") b.intel = "surveyed";
  sim.grant({ common: 900, volatiles: 300, rare: 120 });
  sim.step(120);
  return { home, theirs, colony, forge, inner, at, st };
}

function applySkirmish(sim: MockSim, name: string, seed: number): PresetResult {
  sim.newGame(seed, "skirmish");
  const preset = name as SkPreset;
  if (preset === "sk-start") return { select: null };

  const m = midgame(sim);
  const view = (id: number) => sim.frame(sim.debugState.next_event).bodies.find((b) => b.id === id)!;
  const rivalWorlds = () => m.st().bodies.filter((b) => b.owner === "rival");
  const nearestRival = (to: number) => {
    const f = sim.frame(sim.debugState.next_event);
    const p = f.bodies.find((b) => b.id === to)!;
    return rivalWorlds().sort((a, b) => Math.abs(a.orbit.radius - p.orbit.radius) - Math.abs(b.orbit.radius - p.orbit.radius))[0]!;
  };

  switch (preset) {
    case "sk-contested": {
      // a world you have surveyed and can see, with the rival's colony package closing on it
      const candidates = m.inner.filter((b) => !b.owner && !b.traits.remnant && b.intel === "surveyed");
      for (const w of candidates) {
        if (!view(w.id).in_sensor_range) continue;
        const t = sim.debugLaunch("claim", nearestRival(w.id).id, w.id, 46, "rival", 30);
        if (sim.frame(sim.debugState.next_event).transits.some((x) => x.id === t.id)) {
          sim.step(1);
          return { select: w.id };
        }
        sim.debugState.transits = sim.debugState.transits.filter((x) => x.id !== t.id);
      }
      sim.step(1);
      return { select: candidates[0]?.id ?? null };
    }
    case "sk-remnant": {
      const w = m.st().bodies.find((b) => b.traits.remnant && b.site)!;
      w.intel = "surveyed";
      sim.step(1);
      return { select: w.id };
    }
    case "sk-rival-run":
      sim.debugRivalRun(2, 40);
      sim.step(1);
      return { select: null, announce: true };
    case "sk-rival-known":
      m.theirs.intel = "surveyed";
      sim.debugRivalTier(2);
      sim.debugRivalRun(3, 48);
      sim.step(1);
      return { select: m.theirs.id, announce: true };
    case "sk-window": {
      // Neither this mock's window search nor the engine's finds a window in a
      // skirmish system as it stands (its worlds move too slowly for waiting to
      // save a fifth of the trip), so the window is staged: a claim on the
      // farthest unheld surveyed world gets cheaper in 24 s.
      const f = sim.frame(sim.debugState.next_event);
      const target = f.bodies
        .filter((b) => !b.owner && b.claim?.enabled)
        .sort((a, b) => b.claim!.ticks - a.claim!.ticks)[0];
      if (!target) return { select: null };
      sim.debugWindow(target.id, "claim", Math.round(target.claim!.ticks * 0.62), 25);
      sim.step(1);
      return { select: target.id };
    }
    case "sk-raid-inbound": {
      sim.debugLaunch("raid", nearestRival(m.colony.id).id, m.colony.id, 44, "rival", 26);
      sim.step(1);
      return { select: m.colony.id };
    }
    case "sk-relay-cut": {
      // training on the strength of the colony; then the rival's raid lands and cuts it out
      sim.debugLevel(m.colony.id, "datacenter", 5);
      sim.debugLevel(m.forge.id, "energy_producer", 5);
      sim.debugLevel(m.home.id, "datacenter", 1);
      sim.debugLevel(m.home.id, "energy_producer", 1);
      sim.command({ type: "start_training" });
      sim.step(40);
      sim.debugLaunch("raid", nearestRival(m.colony.id).id, m.colony.id, 30, "rival", 29);
      sim.step(4);
      return { select: m.colony.id };
    }
    case "sk-hostile": {
      const w = rivalWorlds().find((b) => !b.rival_home && b.orbit.parent === null) ?? rivalWorlds()[0]!;
      w.intel = "surveyed";
      sim.step(1);
      return { select: w.id };
    }
    case "sk-won-model":
      sim.debugState.tier = 3;
      sim.debugRivalTier(2);
      sim.debugOutcome("you", "model");
      return { select: null, showEndCard: true };
    case "sk-lost-model":
      sim.debugState.tier = 2;
      sim.debugRivalTier(3);
      sim.debugOutcome("rival", "model");
      return { select: null, showEndCard: true };
    case "sk-won-conquest":
      m.theirs.intel = "owned";
      m.theirs.owner = "you";
      // taken, so no longer anyone's seat
      m.theirs.capital = false;
      sim.debugOutcome("you", "conquest");
      return { select: m.theirs.id, showEndCard: true };
    case "sk-lost-conquest":
      sim.debugOutcome("rival", "conquest");
      return { select: m.home.id, showEndCard: true };
    default:
      return { select: null };
  }
}

// ---------------------------------------------------------------------- mind

type MindPreset = (typeof MIND_PRESETS)[number]["name"];

/** The skirmish midgame, at Analytical, with throughput to spare and materials for research. */
function mindgame(sim: MockSim) {
  const m = midgame(sim);
  sim.debugTier(2);
  sim.debugRivalTier(2);
  sim.debugLevel(m.colony.id, "datacenter", 5);
  sim.debugLevel(m.forge.id, "energy_producer", 5);
  sim.debugLevel(m.home.id, "datacenter", 5);
  sim.debugLevel(m.home.id, "energy_producer", 4);
  sim.grant({ common: 1600, volatiles: 600, rare: 700 });
  sim.debugQuietRival(600);
  sim.step(1);
  return m;
}

function applyMind(sim: MockSim, name: string, seed: number): PresetResult {
  sim.newGame(seed, "skirmish");
  const preset = name as MindPreset;
  const m = mindgame(sim);
  switch (preset) {
    case "mind-agents":
      return { select: null, mind: "agents" };
    case "mind-suspended":
      // five running; then a raid cuts the colony out and the last one deployed is shed
      sim.debugDeploy(["maintenance_overseer", "research_director", "scout_director", "logistics_coordinator", "battle_coordinator"]);
      sim.step(2);
      sim.debugCut(m.colony.id, 300);
      sim.step(1);
      return { select: m.colony.id, mind: "agents" };
    case "mind-research":
      sim.debugTrack("power_systems", 1);
      sim.debugDeploy(["scout_director"]);
      sim.command({ type: "start_research", track: "datacenter_systems" });
      sim.step(28);
      return { select: null, mind: "research" };
    case "mind-paused":
      // every agent and a project fit, until two datacenters wear down: research is shed first
      sim.debugDeploy(["research_director", "maintenance_overseer", "economic_optimizer", "logistics_coordinator", "scout_director", "battle_coordinator"]);
      sim.command({ type: "start_research", track: "extraction_and_industry" });
      sim.step(30);
      sim.setCondition(m.colony.id, "datacenter", "degraded");
      sim.setCondition(m.home.id, "datacenter", "degraded");
      sim.step(2);
      return { select: m.colony.id, mind: "research" };
    case "mind-contest": {
      // the run to Strategic, two agents and a project share the compute; then a raid cuts the colony out
      sim.debugTier(2);
      sim.debugRun(3, 30);
      sim.debugDeploy(["maintenance_overseer", "scout_director"]);
      sim.debugResearch("power_systems", 22);
      sim.step(4);
      sim.debugCut(m.colony.id, 40);
      sim.step(2);
      return { select: m.colony.id };
    }
    case "mind-tierup":
      sim.debugDeploy(["maintenance_overseer", "scout_director"]);
      sim.debugRun(3, SK.training[3]!.required_ticks - 3);
      sim.step(1);
      return { select: null };
    default:
      return { select: null };
  }
}

// ----------------------------------------------------------------------- war

type WarPreset = (typeof WAR_PRESETS)[number]["name"];

/**
 * The mind midgame gone to war: Analytical, a shipyard ring, military works
 * and a defence lattice at home (all three berths taken), four warships and
 * six ground forces stationed there; the rival's capital and nearest colony
 * surveyed and garrisoned; the standard rival.
 */
function wargame(sim: MockSim) {
  const m = mindgame(sim);
  const st = m.st;
  sim.debugPersonality("standard");
  sim.debugLevel(m.home.id, "shipyard_ring", 1);
  sim.debugLevel(m.home.id, "military_works", 1);
  sim.debugLevel(m.home.id, "defense_lattice", 1);
  sim.debugForces(m.home.id, { ships: 4, troops: 6 });
  const near = st()
    .bodies.filter((b) => b.owner === "rival" && !b.rival_home && b.orbit.parent === null)
    .sort((a, b) => Math.abs(a.orbit.radius - m.home.orbit.radius) - Math.abs(b.orbit.radius - m.home.orbit.radius));
  const target = near[0] ?? m.theirs;
  target.intel = "surveyed";
  m.theirs.intel = "surveyed";
  sim.debugForces(target.id, { ships: 1, troops: 2 });
  sim.debugForces(m.theirs.id, { ships: 3, troops: 5 });
  sim.debugLevel(m.theirs.id, "defense_lattice", 1);
  // surveyed just now: forecasts against them are current, not stale
  sim.debugSee(target.id);
  sim.debugSee(m.theirs.id);
  sim.grant({ common: 2400, volatiles: 1200, rare: 1200 });
  sim.debugQuietRival(900);
  sim.step(1);
  return { ...m, target };
}

function applyWar(sim: MockSim, name: string, seed: number): PresetResult {
  sim.newGame(seed, "skirmish");
  const preset = name as WarPreset;
  if (preset === "war-start") return { select: null, start: "skirmish" };
  const m = wargame(sim);
  const frame = () => sim.frame(sim.debugState.next_event);
  const view = (id: number) => frame().bodies.find((b) => b.id === id)!;
  const nearestRival = (to: number) => {
    const p = view(to);
    return m
      .st()
      .bodies.filter((b) => b.owner === "rival")
      .sort((a, b) => Math.abs(a.orbit.radius - p.orbit.radius) - Math.abs(b.orbit.radius - p.orbit.radius))[0]!;
  };
  /** Fall at a world: a hold about to end, then run it out. */
  const fall = (id: number, attacker: "you" | "rival") => {
    sim.debugContest(id, attacker, "hold", { ships: 3, troops: 3 }, 1);
    sim.step(2);
  };
  switch (preset) {
    case "war-slots-full":
      return { select: m.home.id };
    case "war-building":
      // room under the support the structures give: a queue never runs past it
      sim.debugForces(m.home.id, { ships: 1, troops: 3 });
      sim.debugQueue(m.home.id, "warship", 3, 12);
      sim.debugQueue(m.home.id, "ground_force", 2);
      sim.step(1);
      return { select: m.home.id };
    case "war-compose-win":
      return { select: m.target.id, composer: { origin: m.home.id, target: m.target.id, forces: { ships: 4, troops: 6 } } };
    case "war-compose-lose":
      sim.debugForces(m.theirs.id, { ships: 5, troops: 5 });
      sim.debugSee(m.theirs.id);
      sim.step(1);
      return { select: m.theirs.id, composer: { origin: m.home.id, target: m.theirs.id, forces: { ships: 4, troops: 6 } } };
    case "war-compose-stale": {
      // a rival world out of sensor range, last seen a while ago
      const far = m.st().bodies.find((b) => b.owner === "rival" && !view(b.id).in_sensor_range) ?? m.theirs;
      far.intel = "surveyed";
      sim.debugSeen(far.id, { ships: 1, troops: 1, lattice: 0, fixed: 26 }, 240);
      sim.step(1);
      return { select: far.id, composer: { origin: m.home.id, target: far.id, forces: { ships: 3, troops: 5 } } };
    }
    case "war-fleet":
      sim.command({ type: "send_fleet", origin: m.home.id, target: m.target.id, ships: 3, troops: 5 });
      sim.command({ type: "send_fleet", origin: m.home.id, target: m.colony.id, ships: 1, troops: 1 });
      sim.step(40);
      return { select: null };
    case "war-incoming":
      // one ship and one ground force moved out to the colony earlier
      sim.debugForces(m.home.id, { ships: 3, troops: 5 });
      sim.debugForces(m.colony.id, { ships: 1, troops: 1 });
      sim.debugFleet(nearestRival(m.colony.id).id, m.colony.id, { ships: 3, troops: 4 }, 200, "rival", 168);
      sim.step(1);
      return { select: null, announce: true };
    case "war-blockading":
      sim.debugContest(m.target.id, "you", "blockade", { ships: 3, troops: 0 });
      sim.debugForces(m.target.id, { ships: 0, troops: 2 });
      sim.step(1);
      return { select: m.target.id };
    case "war-holding":
      sim.debugContest(m.target.id, "you", "hold", { ships: 3, troops: 4 });
      sim.debugForces(m.target.id, { ships: 0, troops: 0 });
      sim.step(1);
      return { select: m.target.id };
    case "war-besieged":
      sim.debugContest(m.colony.id, "rival", "hold", { ships: 2, troops: 3 });
      sim.step(1);
      return { select: m.colony.id };
    case "war-relief":
      sim.debugContest(m.colony.id, "rival", "blockade", { ships: 2, troops: 0 });
      sim.debugFleet(m.home.id, m.colony.id, { ships: 3, troops: 2 }, 200, "you", 192);
      sim.debugForces(m.home.id, { ships: 1, troops: 4 });
      sim.step(1);
      return { select: m.colony.id };
    case "war-captured":
      fall(m.target.id, "you");
      sim.step(4);
      return { select: m.target.id };
    case "war-collapse":
      sim.debugForces(m.home.id, { ships: 0, troops: 0 });
      fall(m.home.id, "rival");
      sim.step(12);
      return { select: null };
    case "war-rival-collapse":
      fall(m.theirs.id, "you");
      sim.step(8);
      return { select: m.theirs.id };
    case "war-relocating": {
      sim.debugForces(m.home.id, { ships: 0, troops: 0 });
      fall(m.home.id, "rival");
      sim.step(6);
      sim.command({ type: "relocate_capital", body: m.colony.id });
      sim.step(30);
      const total = sim.preview({ type: "relocate_capital", body: m.colony.id });
      const ticks = total.ok ? total.preview.ticks ?? 88 : 88;
      return { select: m.colony.id, relocation: { body: m.colony.id, ticks, done: 30 } };
    }
    case "war-won-conquest":
      fall(m.theirs.id, "you");
      sim.step(20);
      sim.debugCollapse("rival", m.theirs.id, 1);
      sim.step(2);
      return { select: m.theirs.id, showEndCard: true };
    case "war-lost-conquest":
      sim.debugForces(m.home.id, { ships: 0, troops: 0 });
      fall(m.home.id, "rival");
      sim.step(20);
      sim.debugCollapse("you", m.home.id, 1);
      sim.step(2);
      return { select: m.home.id, showEndCard: true };
    default:
      return { select: null };
  }
}

// ---------------------------------------------------------------------- full

type FullPreset = (typeof FULL_PRESETS)[number]["name"];

/**
 * A late full match: both minds at Transcendent, six worlds of yours, the
 * compute research done and the ascension complex built on the ice world.
 */
function lategame(sim: MockSim) {
  const m = midgame(sim);
  const st = sim.debugState;
  // two more worlds of yours, built up
  const extra = m.inner.filter((b) => !b.owner && !b.traits.remnant && b.orbit.radius > 120).slice(0, 2);
  for (const b of extra) {
    sim.debugGive(b.id, "you");
    sim.debugLevel(b.id, "energy_producer", 2);
    sim.debugLevel(b.id, "datacenter", 1);
  }
  for (const [id, e, d] of [
    [m.home.id, 3, 3],
    [m.colony.id, 1, 4],
    [m.forge.id, 4, 1],
  ] as const) {
    sim.debugLevel(id, "energy_producer", e);
    sim.debugLevel(id, "datacenter", d);
  }
  sim.debugTrack("power_systems", 2);
  sim.debugTrack("datacenter_systems", 2);
  sim.debugTrack("reliability_systems", 1);
  sim.debugTrack("sensors_and_intelligence", 1);
  sim.debugComplex(m.colony.id);
  sim.debugTier(4);
  sim.debugRivalTier(4);
  sim.debugDeploy(["maintenance_overseer", "economic_optimizer"]);
  sim.grant({ common: 3000, volatiles: 2000, rare: 2200 });
  sim.debugQuietRival(900);
  for (const b of st.bodies) if (b.owner === "rival" && !b.rival_home && b.orbit.parent === null) b.intel = "surveyed";
  sim.step(1);
  return m;
}

function applyFull(sim: MockSim, name: string, seed: number): PresetResult {
  sim.newGame(seed, "full");
  const preset = name as FullPreset;
  if (preset === "full-start") return { select: null };
  const m = lategame(sim);
  // a complex needs a datacenter, so never a gas giant
  const rivalSite = () =>
    m.st().bodies.find((b) => b.owner === "rival" && !b.rival_home && b.orbit.parent === null && b.kind !== "gas_giant") ?? m.theirs;
  switch (preset) {
    case "full-complex":
      return { select: m.colony.id };
    case "full-ascending":
      sim.command({ type: "start_training" });
      sim.step(140);
      return { select: m.colony.id };
    case "full-interrupted":
      sim.command({ type: "start_training" });
      sim.step(96);
      sim.debugCut(m.colony.id, 52);
      sim.step(2);
      return { select: m.colony.id };
    case "full-rival-asc": {
      const site = rivalSite();
      sim.debugTier(3);
      sim.debugRivalAscension(site.id, 60);
      sim.step(1);
      return { select: site.id, announce: true };
    }
    case "full-won":
      sim.debugTier(5);
      sim.debugOutcome("you", "model");
      return { select: m.colony.id, showEndCard: true };
    case "full-lost": {
      const site = rivalSite();
      sim.debugRivalTier(5);
      sim.debugOutcome("rival", "model");
      return { select: site.id, showEndCard: true };
    }
    default:
      return { select: null };
  }
}
