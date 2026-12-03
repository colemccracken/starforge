/**
 * Dev presets: script the mock into each important UI state so it can be
 * viewed and screenshotted without playing for minutes. Reached with
 * `?state=<name>` or from the dev panel (backtick key).
 */
import type { Forces, MatchMode, Material, Personality, StrikeYield } from "../contract";
import type { MockSim, MockState } from "./mock";
import { SK } from "./skirmish";

export interface PresetInfo {
  name: string;
  label: string;
  note: string;
  mode: MatchMode;
  /** The dev panel's heading. */
  group: "opening" | "skirmish" | "mind" | "war" | "full" | "escalation" | "friction" | "table" | "solo" | "stage10";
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
  { name: "mind-parallel", label: "Research in parallel", note: "Four projects started; three run, the newest paused for want of throughput" },
  { name: "mind-contest", label: "Training stalled", note: "Training, agents and research compete; a cut relay stalls training and everything behind it" },
  { name: "mind-tierup", label: "Tier-up beat", note: "The run to Strategic completes in 3 s" },
];

/** The war, in a skirmish at Analytical with shipyard, works and forces on both sides. */
const WAR_PRESETS: readonly Omit<PresetInfo, "mode" | "group">[] = [
  { name: "war-start", label: "Rival choice", note: "Start screen: choose the rival's personality" },
  { name: "war-slots-full", label: "Orbit full", note: "Homeworld's three berths taken; another orbital install refused, recycling offered" },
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
  { name: "war-won-conquest", label: "Won: conquest", note: "Result card: you took the rival's last world" },
  { name: "war-lost-conquest", label: "Lost: conquest", note: "Result card: the rival took your last world" },
  // stage 12: battles in rounds
  { name: "war-battle-orbit", label: "Battle: orbit", note: "Your 7 warships against a rival colony's 5 and its lattice (70 against 72), two rounds in: steady loses, press would win" },
  { name: "war-battle-surface", label: "Battle: surface", note: "Orbit won at a rival colony; your 5 ground forces against 4 and a ground defence site (60 against 60), a round in" },
  { name: "war-battle-defend", label: "Battle: defend", note: "A rival fleet of 6 against your colony's 4 warships and lattice (60 against 62), two rounds in: you hold unless it presses" },
  { name: "war-battle-relief", label: "Battle: relief", note: "The rival holds your colony and its hold runs; your relief of 5 fights its 4 escorts in orbit, a round in" },
  { name: "war-landing-wait", label: "Landing waits", note: "You hold orbit at a rival colony after a failed landing; 5 fresh ground forces wait aboard for your order to land (60 against 48)" },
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

const ESCALATION_PRESETS: readonly Omit<PresetInfo, "mode" | "group">[] = [
  { name: "esc-arsenal", label: "Arsenal", note: "Arsenal at home: two warheads racked, a third being built" },
  { name: "esc-compose", label: "Strike: lands", note: "Strike composer: a cripple salvo that gets through current defences" },
  { name: "esc-compose-stopped", label: "Strike: stopped", note: "Strike composer: too few warheads for a fortified colony's interception" },
  { name: "esc-compose-stale", label: "Strike: stale", note: "Strike composer against an old survey" },
  { name: "esc-compose-destroy", label: "Strike: destroy", note: "Strike composer with the destroy yield: permanent, held longest" },
  { name: "esc-salvo-out", label: "Your salvo", note: "Your salvo in flight at a rival colony" },
  { name: "esc-salvo-in", label: "Incoming: answerable", note: "A rival salvo at your homeworld; a lattice upgrade and warships finish in time" },
  { name: "esc-salvo-in-late", label: "Incoming: too late", note: "A rival salvo seconds from your colony; nothing finishes in time" },
  { name: "esc-intercepted", label: "Stopped", note: "A rival salvo stopped by your defences: the small beat" },
  { name: "esc-crippled", label: "Crippled", note: "A rival salvo cripples your colony: the beat, then the wrecked world" },
  { name: "esc-destroyed", label: "Destroyed: beat", note: "Your destroy salvo lands on a rival colony: the beat" },
  { name: "esc-dead", label: "Dead world", note: "A world destroyed long ago, dead on the map and selected" },
];

const FRICTION_PRESETS: readonly Omit<PresetInfo, "mode" | "group">[] = [
  { name: "fr-cutoff", label: "Cut off", note: "Your colony cut off: local stock, local work, the reconnect note" },
  { name: "fr-incident", label: "Incident: open", note: "An incident waiting for your answer" },
  { name: "fr-incident-agent", label: "Incident: Overseer", note: "An incident the Maintenance Overseer is about to answer" },
  { name: "fr-outage", label: "Cascade outage", note: "Continuing went wrong: a datacenter out for 36 ticks" },
  { name: "fr-combined", label: "Siege + incident + salvo", note: "A siege, an open incident and your salvo in flight at once" },
];

/** Three and four seats, the exchange and the stage-6 intel (one is a two-seat case, as the engine allows it only there). */
const TABLE_PRESETS: readonly Omit<PresetInfo, "mode" | "group">[] = [
  { name: "tb-start", label: "Table start", note: "Start screen with three opponents chosen" },
  { name: "tb-midgame", label: "Four seats", note: "A third-party siege in sensor cover, fleets in flight, a far sector never seen" },
  { name: "tb-table", label: "Table open", note: "The four-seat mid-game with the table of players open" },
  { name: "tb-defeated", label: "Rival out", note: "One rival takes another's last world in sensor cover: the defeat beat" },
  { name: "tb-three-party", label: "Three parties", note: "Your fleet closing on a world one rival holds and another besieges" },
  { name: "tb-three-party-compose", label: "Composer: three", note: "Fleet composer against a world under another rival's siege" },
  { name: "tb-you-defeated", label: "You're out", note: "Four seats: your last world fell; the others play on" },
  { name: "tb-won-model", label: "Won: model", note: "Four seats: your winning run completes" },
  { name: "tb-won-sovereign", label: "Won: last standing", note: "Four seats: you take the last rival's last world" },
  { name: "tb-lost-model", label: "Lost: model", note: "Three seats: a rival's winning run completes" },
  { name: "tb-exchange", label: "Exchange", note: "No rare income and nearly out: the exchange open" },
  { name: "tb-exchange-closed", label: "Exchange closed", note: "Below Analytical: the exchange closed" },
  { name: "tb-unknown", label: "Composer: unknown", note: "Two seats: a world the rival claimed unseen; its defence unknown" },
];

/** The game with an empty table (stage 9): you alone with the star. */
const SOLO_PRESETS: readonly Omit<PresetInfo, "mode" | "group">[] = [
  { name: "solo-start", label: "Empty table", note: "Start screen with every rival removed" },
  { name: "solo-fresh", label: "Alone, tick 0", note: "A solo game, first second: the first steps" },
  { name: "solo-midgame", label: "Alone, mid-game", note: "Analytical, five worlds, agents and research, a force pacifying the remnant" },
  { name: "solo-won", label: "Won alone", note: "The ascension completes: the solo result card" },
];

/** Stage 10: mining focus, recycling, defeat at no worlds, and the world card in the states it is measured in. */
const STAGE10_PRESETS: readonly Omit<PresetInfo, "group">[] = [
  { name: "mine-choice", label: "Mine choice", note: "Short of rare with no rare income; the selected volcanic mine works common but yields rare high", mode: "full" },
  { name: "orbit-full", label: "Orbit full", note: "Homeworld's berths all taken; every installation recyclable", mode: "full" },
  { name: "recycle-running", label: "Recycling", note: "The homeworld's defence lattice being torn down: its berth frees when it ends", mode: "full" },
  { name: "last-world-lost", label: "Last world lost", note: "Three seats: one rival took the other's last world in sensor cover; it is out", mode: "skirmish" },
  { name: "card-home", label: "Card: homeworld", note: "A built-up homeworld: every berth, arsenal, factories, forces and a queue", mode: "full" },
  { name: "card-contested", label: "Card: contested", note: "Your colony under a rival hold", mode: "full" },
  { name: "card-neutral", label: "Card: neutral", note: "A surveyed neutral world, claim offered", mode: "full" },
  { name: "mine-retooling", label: "Mine retooling", note: "The selected volcanic mine just switched to rare: it retools, producing nothing, for seven more ticks; every other mine's choices show the retool", mode: "full" },
];
const STAGE10_NAMES: ReadonlySet<string> = new Set(STAGE10_PRESETS.map((p) => p.name));

export const PRESETS: readonly PresetInfo[] = [
  ...OPENING_PRESETS.map((p) => ({ ...p, mode: "opening" as const, group: "opening" as const })),
  ...SKIRMISH_PRESETS.map((p) => ({ ...p, mode: "skirmish" as const, group: "skirmish" as const })),
  ...MIND_PRESETS.map((p) => ({ ...p, mode: "skirmish" as const, group: "mind" as const })),
  ...WAR_PRESETS.map((p) => ({ ...p, mode: "skirmish" as const, group: "war" as const })),
  ...FULL_PRESETS.map((p) => ({ ...p, mode: "full" as const, group: "full" as const })),
  ...ESCALATION_PRESETS.map((p) => ({ ...p, mode: "full" as const, group: "escalation" as const })),
  ...FRICTION_PRESETS.map((p) => ({ ...p, mode: "full" as const, group: "friction" as const })),
  ...TABLE_PRESETS.map((p) => ({ ...p, mode: "skirmish" as const, group: "table" as const })),
  ...SOLO_PRESETS.map((p) => ({ ...p, mode: "full" as const, group: "solo" as const })),
  ...STAGE10_PRESETS.map((p) => ({ ...p, group: "stage10" as const })),
];

export interface PresetResult {
  select: number | null;
  /** Start paused: the state would otherwise be gone within a second (an agent about to answer). */
  pause?: boolean;
  /** Show the end card immediately rather than playing the beat. */
  showEndCard?: boolean;
  /** Play the rival-run announcement on arrival. */
  announce?: boolean;
  /** Open the mind drawer on this tab. */
  mind?: "agents" | "research";
  /** Open the fleet composer with this order. */
  composer?: { origin?: number; target?: number; forces?: Forces };
  /** Open the strike composer at this target. */
  strike?: { origin?: number; target?: number; yield?: StrikeYield };
  /** Ticks to play once adopted, so what they bring (a salvo landing) arrives as it would live. */
  after?: number;
  /** Show the start screen, starting games under these rules (the game's own, "full", unless a preset tests a fixture). */
  start?: MatchMode;
  /** With `start`: the opponents the start screen shows chosen, one personality each. */
  rivals?: Personality[];
  /** Open the full table of players. */
  table?: boolean;
  /** Open the exchange, on this offer when given. */
  exchange?: { give?: Material; get?: Material };
}

export const PRESET_SEED = 482913;

export function applyPreset(sim: MockSim, name: string, seed = PRESET_SEED): PresetResult {
  if (name.startsWith("sk-")) return applySkirmish(sim, name, seed);
  if (name.startsWith("mind-")) return applyMind(sim, name, seed);
  if (name.startsWith("war-")) return applyWar(sim, name, seed);
  if (name.startsWith("full-")) return applyFull(sim, name, seed);
  if (name.startsWith("esc-") || name.startsWith("fr-")) return applyEscalation(sim, name, seed);
  if (name.startsWith("tb-")) return applyTable(sim, name, seed);
  if (name.startsWith("solo-")) return applySolo(sim, name, seed);
  if (STAGE10_NAMES.has(name)) return applyStage10(sim, name, seed);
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
  const surveyArrive = transitTo("survey")!.arrive_tick;
  if (name === "probe") {
    // stage 10: probes are fast; halfway there
    sim.step(Math.max(1, Math.floor((surveyArrive - st().tick) / 2)));
    return result;
  }
  if (name === "reveal") {
    sim.step(surveyArrive - st().tick - 1);
    return result;
  }
  sim.runUntil(() => intel() !== "obscured", 200);
  sim.step(1);
  if (name === "surveyed") return result;

  // claim
  sim.command({ type: "claim", target: neighbour.id });
  const claimArrive = transitTo("claim")!.arrive_tick;
  if (name === "claiming") {
    sim.step(Math.max(1, Math.min(8, Math.floor((claimArrive - st().tick) / 2))));
    return result;
  }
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
  // the barren world on home's side of the next orbit in (stage 10C: anywhere on it): five worlds, the engine's gate for the winning run
  const gap = (b: MockState["bodies"][number]) => {
    const d = Math.abs(b.orbit.phase_mdeg - home.orbit.phase_mdeg) % 360000;
    return Math.min(d, 360000 - d);
  };
  const neighbour = st()
    .bodies.filter((b) => b.kind === "barren_world" && b.orbit.parent === null && b.orbit.radius === 680)
    .sort((a, b) => gap(a) - gap(b))[0]!;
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
      // stage 10: a run's progress shows while any of the rival's worlds is surveyed or in range, so this rival keeps only worlds out of view
      for (const b of m.st().bodies) if (b.owner === "rival" && b.id !== m.theirs.id && view(b.id).in_sensor_range) sim.debugRelease(b.id);
      sim.debugRivalRun(2, 40);
      sim.step(1);
      return { select: null, announce: true };
    case "sk-rival-known":
      // surveyed: the survey also read its defence
      m.theirs.intel = "surveyed";
      sim.debugSee(m.theirs.id);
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
      sim.debugSee(w.id);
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
      // every rival world taken: the rival is out, and you hold the last worlds
      for (const b of rivalWorlds()) sim.debugGive(b.id, "you");
      sim.debugDefeat(2, 1);
      return { select: m.theirs.id, showEndCard: true };
    case "sk-lost-conquest":
      for (const b of m.st().bodies.filter((x) => x.owner === "you")) sim.debugGive(b.id, "rival", { survey: true });
      sim.debugDefeat(1, 2);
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
    case "mind-parallel":
      // stage 11: one project per track, throughput the only limit. A worn datacenter on the
      // colony leaves room for three; the newest pauses by itself and the others carry on
      sim.debugDeploy(["research_director", "battle_coordinator", "logistics_coordinator", "scout_director"]);
      sim.debugResearch("datacenter_systems", 46);
      sim.debugResearch("sensors_and_intelligence", 21);
      sim.debugResearch("extraction_and_industry", 6);
      sim.debugResearch("propulsion_and_logistics", 12);
      sim.setCondition(m.colony.id, "datacenter", "degraded");
      sim.step(2);
      return { select: null, mind: "research" };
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
 * and a defence lattice at home (two of its three berths taken), four
 * warships and six ground forces stationed there; the rival's homeworld and
 * nearest colony surveyed and garrisoned; the standard rival.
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
  const preset = name as WarPreset;
  // the start screen is the one game's: it shows the rival seat as a new game would set it
  if (preset === "war-start") {
    sim.newGame(seed, "full", ["standard"]);
    return { select: null, start: "full", rivals: ["standard"] };
  }
  sim.newGame(seed, "skirmish");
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
  /** Stage 12: a fleet launched long ago that arrives on the next tick (its battle begins then). */
  const arriveNow = (origin: number, target: number, f: { ships: number; troops: number }, owner: "you" | "rival") => {
    sim.debugFleet(origin, target, f, 40, owner, 39);
    sim.step(1);
  };
  /** Rounds fought in the surface battle at a world; 0 while none is fought there. */
  const surfaceRounds = (id: number) => {
    const bt = m.st().bodies.find((b) => b.id === id)!.battle;
    return bt?.stage === "surface" ? bt.rounds : 0;
  };
  switch (preset) {
    case "war-slots-full":
      // stage 10C: the relay takes no berth, so a sensor array fills the third
      sim.debugLevel(m.home.id, "sensor_array", 1);
      sim.step(1);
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
    case "war-won-conquest":
      // stage 10: the rival's other worlds taken long ago; its homeworld, its last, falls now
      sim.debugStrip(2, m.theirs.id, "you");
      fall(m.theirs.id, "you");
      return { select: m.theirs.id, showEndCard: true };
    case "war-lost-conquest":
      sim.debugStrip(1, m.home.id, "rival");
      sim.debugForces(m.home.id, { ships: 0, troops: 0 });
      fall(m.home.id, "rival");
      return { select: m.home.id, showEndCard: true };
    case "war-battle-orbit":
      // stage 12: a near-even fight for orbit; pressing from the next round turns it
      sim.debugHoldFire();
      sim.debugLevel(m.home.id, "shipyard_ring", 2);
      sim.debugLevel(m.target.id, "defense_lattice", 1);
      sim.debugForces(m.target.id, { ships: 5, troops: 3 });
      sim.debugForces(m.home.id, { ships: 0, troops: 2 });
      arriveNow(m.home.id, m.target.id, { ships: 7, troops: 4 }, "you");
      sim.debugRounds(m.target.id, 2);
      return { select: m.target.id };
    case "war-battle-surface":
      // orbit fell in one round; the landing is even, so the defender holds unless you press
      sim.debugHoldFire();
      sim.debugLevel(m.home.id, "shipyard_ring", 2);
      sim.debugLevel(m.target.id, "ground_defense_site", 1);
      sim.debugForces(m.target.id, { ships: 1, troops: 4 });
      sim.debugForces(m.home.id, { ships: 0, troops: 1 });
      arriveNow(m.home.id, m.target.id, { ships: 5, troops: 5 }, "you");
      sim.runUntil(() => surfaceRounds(m.target.id) >= 1, 100);
      return { select: m.target.id };
    case "war-battle-defend":
      // a rival fleet fighting your colony's warships and lattice; the colony stays connected until orbit falls
      sim.debugHoldFire();
      sim.debugLevel(m.colony.id, "defense_lattice", 1);
      sim.debugForces(m.home.id, { ships: 0, troops: 4 });
      sim.debugForces(m.colony.id, { ships: 4, troops: 2 });
      arriveNow(nearestRival(m.colony.id).id, m.colony.id, { ships: 6, troops: 3 }, "rival");
      sim.debugRounds(m.colony.id, 2);
      return { select: m.colony.id };
    case "war-battle-relief":
      // the rival's hold runs on while your relief fights its escorts: the relief is the attacker here
      sim.debugHoldFire();
      sim.debugLevel(m.home.id, "shipyard_ring", 2);
      sim.debugContest(m.colony.id, "rival", "hold", { ships: 4, troops: 3 }, 70);
      sim.debugForces(m.home.id, { ships: 0, troops: 3 });
      arriveNow(m.home.id, m.colony.id, { ships: 5, troops: 3 }, "you");
      sim.debugRounds(m.colony.id, 1);
      return { select: m.colony.id };
    case "war-landing-wait": {
      // the first landing failed against the garrison; fresh troops came up and wait aboard for your order
      sim.debugHoldFire();
      sim.debugLevel(m.home.id, "shipyard_ring", 2);
      sim.debugLevel(m.home.id, "military_works", 2);
      sim.debugForces(m.target.id, { ships: 1, troops: 4 });
      sim.debugForces(m.home.id, { ships: 1, troops: 4 });
      arriveNow(m.home.id, m.target.id, { ships: 4, troops: 2 }, "you");
      const failed = () => m.st().bodies.find((b) => b.id === m.target.id)!.contest?.deferred === true;
      sim.runUntil(failed, 200);
      arriveNow(m.home.id, m.target.id, { ships: 1, troops: 5 }, "you");
      sim.step(1);
      return { select: m.target.id };
    }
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

// --------------------------------------------------------- escalation, friction

type EscalationPreset = (typeof ESCALATION_PRESETS)[number]["name"] | (typeof FRICTION_PRESETS)[number]["name"];

/**
 * The late full match gone strategic: Strategic Ordnance done, a level-two
 * arsenal at home, warships at home and the colony, every rival world
 * surveyed and seen, the standard rival held still, and no incident or
 * rival launch of its own accord.
 */
function escgame(sim: MockSim) {
  const m = lategame(sim);
  const st = m.st;
  sim.debugPersonality("standard");
  sim.debugTrack("strategic_ordnance", 2);
  sim.debugLevel(m.home.id, "shipyard_ring", 1);
  sim.debugLevel(m.home.id, "military_works", 1);
  sim.debugForces(m.home.id, { ships: 2, troops: 4 });
  sim.debugForces(m.colony.id, { ships: 4, troops: 2 });
  sim.debugArsenal(m.home.id, 2, 0);
  m.theirs.intel = "surveyed";
  for (const b of st().bodies) {
    if (b.owner !== "rival") continue;
    b.intel = "surveyed";
    sim.debugSee(b.id);
  }
  sim.debugQuietRival(1200);
  sim.debugCalm(1200);
  sim.grant({ common: 2000, volatiles: 1200, rare: 1600 });
  sim.step(1);
  const frame = () => sim.frame(st().next_event);
  const view = (id: number) => frame().bodies.find((b) => b.id === id)!;
  // a rival colony your sensors cover, and one they do not
  const colonies = st().bodies.filter((b) => b.owner === "rival" && !b.rival_home);
  const near = colonies.find((b) => view(b.id).in_sensor_range) ?? colonies[0]!;
  const far = colonies.find((b) => !view(b.id).in_sensor_range && b.id !== near.id) ?? m.theirs;
  return { ...m, near, far, view };
}

function applyEscalation(sim: MockSim, name: string, seed: number): PresetResult {
  sim.newGame(seed, "full");
  const preset = name as EscalationPreset;
  const m = escgame(sim);
  const flight = (from: number, to: number) => {
    const opt = m.view(to).strike?.cripple;
    return opt && opt.origin === from ? opt.ticks : 160;
  };
  switch (preset) {
    case "esc-arsenal":
      sim.debugArsenal(m.home.id, 1, 2, 60);
      sim.step(1);
      return { select: m.home.id };
    case "esc-compose":
      // lattice 1 and two warships: two stop; three get one through
      sim.debugLevel(m.near.id, "defense_lattice", 1);
      sim.debugForces(m.near.id, { ships: 2, troops: 2 });
      sim.debugSee(m.near.id);
      sim.debugArsenal(m.home.id, 2, 6);
      sim.step(1);
      return { select: m.near.id, strike: { origin: m.home.id, target: m.near.id, yield: "cripple" } };
    case "esc-compose-stopped":
      // a fortified colony stops four (lattice 2, ground defences, two warships); the arsenal holds three
      sim.debugLevel(m.near.id, "defense_lattice", 2);
      sim.debugLevel(m.near.id, "ground_defense_site", 1);
      sim.debugForces(m.near.id, { ships: 2, troops: 3 });
      sim.debugSee(m.near.id);
      sim.debugArsenal(m.home.id, 2, 3);
      sim.step(1);
      return { select: m.near.id, strike: { origin: m.home.id, target: m.near.id, yield: "cripple" } };
    case "esc-compose-stale":
      sim.debugSeen(m.far.id, { ships: 2, troops: 2, lattice: 0, fixed: 26, intercept: 1 }, 420);
      sim.debugArsenal(m.home.id, 2, 4);
      sim.step(1);
      return { select: m.far.id, strike: { origin: m.home.id, target: m.far.id, yield: "cripple" } };
    case "esc-compose-destroy":
      sim.debugForces(m.near.id, { ships: 2, troops: 2 });
      sim.debugSee(m.near.id);
      sim.debugArsenal(m.home.id, 2, 6);
      sim.step(1);
      return { select: m.near.id, strike: { origin: m.home.id, target: m.near.id, yield: "destroy" } };
    case "esc-salvo-out":
      sim.debugArsenal(m.home.id, 2, 2);
      sim.debugSalvo("you", m.home.id, m.near.id, 3, "cripple", flight(m.home.id, m.near.id), 40);
      sim.step(1);
      return { select: null };
    case "esc-salvo-in":
      // the homeworld stops one; a lattice upgrade (16 ticks) and the colony's warships are in time
      sim.debugLevel(m.home.id, "defense_lattice", 1);
      sim.debugForces(m.home.id, { ships: 0, troops: 4 });
      sim.debugSalvo("rival", m.theirs.id, m.home.id, 3, "cripple", 190, 40);
      sim.step(1);
      return { select: null };
    case "esc-salvo-in-late":
      sim.debugForces(m.colony.id, { ships: 0, troops: 2 });
      sim.debugSalvo("rival", m.theirs.id, m.colony.id, 2, "cripple", 150, 142);
      sim.step(1);
      return { select: null };
    case "esc-intercepted":
      // two stop: the lattice and the two warships stationed at home
      sim.debugLevel(m.home.id, "defense_lattice", 1);
      sim.debugForces(m.home.id, { ships: 2, troops: 4 });
      sim.debugSalvo("rival", m.theirs.id, m.home.id, 2, "cripple", 150, 147);
      sim.step(1);
      return { select: null, after: 3 };
    case "esc-crippled":
      sim.debugForces(m.colony.id, { ships: 1, troops: 2 });
      sim.debugSalvo("rival", m.theirs.id, m.colony.id, 2, "cripple", 150, 147);
      sim.step(1);
      return { select: m.colony.id, after: 3 };
    case "esc-destroyed":
      sim.debugForces(m.near.id, { ships: 0, troops: 2 });
      sim.debugSalvo("you", m.home.id, m.near.id, 4, "destroy", 150, 147);
      sim.step(1);
      return { select: m.near.id, after: 3 };
    case "esc-dead":
      sim.debugDestroy(m.near.id, "you");
      sim.step(240);
      return { select: m.near.id };
    case "fr-cutoff": {
      // a raid has cut the colony's relay: it banks its own ice and builds its defences from that stock
      sim.debugIsolate(m.colony.id, { common: 230, volatiles: 60, rare: 110 }, 140);
      sim.step(1);
      sim.command({ type: "upgrade", body: m.colony.id, infra: "ground_defense_site" });
      sim.step(4);
      return { select: m.colony.id };
    }
    case "fr-incident":
      sim.command({ type: "retire_agent", agent: "maintenance_overseer" });
      sim.setCondition(m.forge.id, "energy_producer", "degraded");
      sim.debugIncident(m.forge.id, "energy_producer", "wear", 24, 6);
      sim.step(1);
      return { select: null };
    case "fr-incident-agent":
      sim.debugIncident(m.home.id, "datacenter", "wear", 24, 1);
      sim.step(1);
      return { select: null, pause: true };
    case "fr-outage":
      sim.command({ type: "retire_agent", agent: "maintenance_overseer" });
      sim.debugIncident(m.colony.id, "datacenter", "wear", 1, 23, true);
      sim.step(3);
      return { select: m.colony.id };
    case "fr-combined":
      sim.command({ type: "retire_agent", agent: "maintenance_overseer" });
      sim.debugContest(m.colony.id, "rival", "hold", { ships: 2, troops: 3 }, 70);
      sim.debugIncident(m.forge.id, "mining_site", "wear", 20, 4);
      sim.debugArsenal(m.home.id, 2, 2);
      sim.debugSalvo("you", m.home.id, m.near.id, 3, "cripple", flight(m.home.id, m.near.id), 60);
      sim.step(1);
      return { select: m.colony.id };
    default:
      return { select: null };
  }
}

// --------------------------------------------------------------------- table

type TablePreset = (typeof TABLE_PRESETS)[number]["name"];

const YOU = 1;
/** The opponents at four seats: players 2, 3 and 4. */
const TABLE_RIVALS: readonly Personality[] = ["easy", "standard", "aggressor"];

/**
 * A table mid-game (four seats; three with two rivals), two minutes in:
 * Analytical, your whole sector held but its belt (so no rare income), a
 * shipyard, works, lattice and forces at home; each opponent its moon, gas
 * giant and belt; the tidal furnace at the core, in your sensor cover, held
 * by your next neighbour and surveyed. The highest seat leads at Analytical
 * (the others at Foundation). Opponents make no move and fire nothing for
 * fifteen minutes. The far sectors stay unseen.
 */
function tablegame(sim: MockSim, seed: number, rivals: readonly Personality[] = TABLE_RIVALS) {
  sim.newGame(seed, "skirmish", rivals);
  const st = () => sim.debugState;
  const seats = rivals.length + 1;
  const byId = (id: number) => st().bodies.find((b) => b.id === id)!;
  const homeOf = (player: number) => st().bodies.find((b) => b.home_of === player)!;
  /** A sector's world by family; a sector's worlds carry its homeworld's id ("Frost 3"). */
  const sector = (homeId: number, family: string) => st().bodies.find((b) => b.name === `${family} ${homeId}`)!;
  const home = homeOf(YOU);
  // the sector after yours round the system holds your nearest neighbour
  const next = byId((home.id % seats) + 1);
  const neighbour = next.home_of!;
  const leader = seats;
  // the opponent that besieges the neighbour's furnace: the leader, or the other one if the leader is the neighbour
  const besieger = leader !== neighbour ? leader : leader - 1;
  const others = Array.from({ length: seats - 1 }, (_, i) => i + 2);
  const third = others.find((p) => p !== neighbour && p !== besieger) ?? null;
  const moon = sector(home.id, "Spark");
  const forge = sector(home.id, "Cinder");
  const colony = sector(home.id, "Frost");
  const furnace = st().bodies.find((b) => b.site === "tidal_furnace")!;

  sim.debugQuietRival(900);
  sim.debugHoldFire(900);
  for (const id of [moon.id, sector(home.id, "Cirrus").id, forge.id, colony.id, sector(home.id, "Flint").id]) sim.debugGive(id, YOU);
  for (const p of others) for (const f of ["Spark", "Cirrus", "Amber Belt"]) sim.debugGive(sector(homeOf(p).id, f).id, p);
  sim.debugGive(furnace.id, neighbour, { survey: true });
  sim.debugTier(2);
  for (const p of others) sim.debugRivalTier(p === leader ? 2 : 1, p);
  // throughput for the winning run (510) with room to spare
  for (const [id, e, d] of [
    [home.id, 5, 5],
    [colony.id, 2, 5],
    [forge.id, 5, 3],
    [moon.id, 2, 2],
    [sector(home.id, "Flint").id, 3, 1],
  ] as const) {
    sim.debugLevel(id, "energy_producer", e);
    sim.debugLevel(id, "datacenter", d);
  }
  sim.debugLevel(home.id, "shipyard_ring", 1);
  sim.debugLevel(home.id, "military_works", 1);
  sim.debugLevel(home.id, "defense_lattice", 1);
  sim.debugForces(home.id, { ships: 6, troops: 8 });
  sim.grant({ common: 2400, volatiles: 1200, rare: 600 });
  sim.step(120);
  /** Stage 10C's faster orbits: step until a world is in your cover and stays there `span` ticks; everyone stays held still. */
  const waitCover = (id: number, span: number) => {
    const covered = (from: number) => {
      for (let t = from; t <= from + span; t += 2) if (!sim.debugCovered(id, t)) return false;
      return true;
    };
    let wait = 0;
    while (wait < 1500 && !covered(st().tick + wait)) wait++;
    if (wait === 0) return;
    sim.step(wait);
    sim.debugQuietRival(900);
    sim.debugHoldFire(900);
  };
  // the furnace in cover for a full hold
  waitCover(furnace.id, 110);
  // the furnace's holder under siege: the besieger's landing party holds the surface, the full hold to run
  sim.debugContest(furnace.id, besieger, "hold", { ships: 3, troops: 4 });
  sim.step(1);
  const view = (id: number) => sim.frame(st().next_event).bodies.find((b) => b.id === id)!;
  /** A world falls at once to `attacker`: a hold about to end, run out. */
  const fall = (id: number, attacker: number) => {
    sim.debugContest(id, attacker, "hold", { ships: 3, troops: 4 }, 1);
    sim.step(2);
  };
  /**
   * Stage 10: `player` down to its homeworld, everything else gone to `to`
   * long ago (the furnace siege lifted first, so no world is besieged by its
   * new holder).
   */
  const lastStand = (player: number, to: number) => {
    const f = byId(furnace.id);
    if (f.owner_id === player || f.owner_id === to) f.contest = null;
    sim.debugStrip(player, homeOf(player).id, to);
  };
  return { st, seats, home, next, neighbour, leader, besieger, third, moon, forge, colony, furnace, homeOf, sector, view, fall, lastStand, waitCover };
}

function applyTable(sim: MockSim, name: string, seed: number): PresetResult {
  const preset = name as TablePreset;
  if (preset === "tb-start") {
    sim.newGame(seed, "full", TABLE_RIVALS);
    return { select: null, start: "full", rivals: [...TABLE_RIVALS] };
  }
  if (preset === "tb-unknown") return tableUnknown(sim, seed);
  if (preset === "tb-lost-model") {
    const m = tablegame(sim, seed, ["standard", "aggressor"]);
    // the leader's winning run, announced earlier, three ticks from done
    sim.debugRivalRun(SK.winningTier, SK.training[SK.winningTier]!.required_ticks - 3, false, m.leader);
    sim.runUntil(() => !!m.st().sk?.outcome, 10);
    return { select: null, showEndCard: true };
  }
  const m = tablegame(sim, seed);
  const st = m.st;
  /** A forward colony on the neighbour's moon, which keeps its homeworld in sensor cover (the orbits are faster in stage 10C). */
  const forward = () => {
    const w = m.sector(m.next.id, "Spark");
    sim.debugGive(w.id, YOU);
    sim.step(1);
    return w;
  };
  switch (preset) {
    case "tb-midgame":
    case "tb-table": {
      // your reinforcement on its way to the volcanic world; the third opponent's fleet crossing to the neighbour's belt
      sim.command({ type: "send_fleet", origin: m.home.id, target: m.forge.id, ships: 2, troops: 2 });
      if (m.third !== null) {
        const from = m.sector(m.homeOf(m.third).id, "Cirrus");
        const to = m.sector(m.next.id, "Amber Belt");
        sim.debugFleet(from.id, to.id, { ships: 3, troops: 3 }, 300, m.third, 60);
      }
      sim.step(8);
      return { select: m.furnace.id, ...(preset === "tb-table" ? { table: true } : {}) };
    }
    case "tb-defeated": {
      forward();
      // the neighbour down to its homeworld (the besieger took the rest long ago); the besieger's hold there three ticks from done
      m.lastStand(m.neighbour, m.besieger);
      sim.debugContest(m.next.id, m.besieger, "hold", { ships: 4, troops: 5 }, 4);
      sim.step(1);
      return { select: m.next.id, after: 6 };
    }
    case "tb-three-party": {
      // your fleet launched at the besieged furnace, forty ticks out
      sim.command({ type: "send_fleet", origin: m.home.id, target: m.furnace.id, ships: 5, troops: 6 });
      const t = st().transits.find((x) => x.owner_id === YOU && x.destination === m.furnace.id)!;
      sim.step(Math.max(1, t.arrive_tick - st().tick - 40));
      return { select: m.furnace.id };
    }
    case "tb-three-party-compose":
      return { select: m.furnace.id, composer: { origin: m.home.id, target: m.furnace.id, forces: { ships: 5, troops: 6 } } };
    case "tb-you-defeated":
      m.lastStand(YOU, m.besieger);
      sim.debugForces(m.home.id, { ships: 0, troops: 0 });
      m.fall(m.home.id, m.besieger);
      return { select: m.home.id, showEndCard: true };
    case "tb-won-model":
      sim.debugRun(SK.winningTier, SK.training[SK.winningTier]!.required_ticks - 3);
      sim.runUntil(() => !!st().sk?.outcome, 10);
      return { select: null, showEndCard: true };
    case "tb-won-sovereign": {
      // the neighbour fell to the besieger; you took the other two down to their homeworlds, then those
      const fallen: number[] = [];
      for (const [player, by] of [
        [m.neighbour, m.besieger],
        ...(m.third !== null ? [[m.third, YOU]] : []),
        [m.besieger, YOU],
      ] as const) {
        const seat = m.homeOf(player);
        m.lastStand(player, by);
        m.fall(seat.id, by);
        fallen.push(seat.id);
      }
      return { select: fallen[fallen.length - 1]!, showEndCard: true };
    }
    case "tb-exchange":
      // rare spent down and nothing you hold mines it (every mine on common); common to spare
      for (const b of st().bodies) if (b.owner_id === YOU) sim.debugMine(b.id, "common");
      st().stockpiles.common = 900;
      st().stockpiles.volatiles = 240;
      st().stockpiles.rare = 6;
      sim.step(1);
      return { select: m.home.id, exchange: { give: "common", get: "rare" } };
    case "tb-exchange-closed":
      // stage 10: the exchange is the player's, so a blockade no longer closes it; below Analytical does
      sim.debugTier(1);
      sim.step(1);
      return { select: m.home.id, exchange: { give: "common", get: "rare" } };
    default:
      return { select: null };
  }
}

/**
 * The engine leaves a defence unknown only when a world changes hands out of
 * the viewer's sight after it was surveyed, and it tells the viewer of such a
 * claim only at two seats (at three or four, only sensors do). So: the war
 * mid-game, a neutral world surveyed and seen, then the rival's claim lands
 * out of sensor range.
 */
function tableUnknown(sim: MockSim, seed: number): PresetResult {
  sim.newGame(seed, "skirmish");
  const m = wargame(sim);
  const f = sim.frame(sim.debugState.next_event);
  const unseen = new Set(f.bodies.filter((b) => !b.in_sensor_range).map((b) => b.id));
  const target = m
    .st()
    .bodies.filter((b) => b.owner_id == null && unseen.has(b.id) && !b.traits.remnant && !b.site && b.orbit.parent === null)
    .sort((a, b) => a.orbit.radius - b.orbit.radius)[0];
  if (!target) return { select: null };
  target.intel = "surveyed";
  sim.debugSee(target.id);
  const from = m
    .st()
    .bodies.filter((b) => b.owner === "rival")
    .sort((a, b) => Math.abs(a.orbit.radius - target.orbit.radius) - Math.abs(b.orbit.radius - target.orbit.radius))[0]!;
  sim.debugLaunch("claim", from.id, target.id, 2, "rival");
  sim.step(3);
  return { select: target.id, composer: { origin: m.home.id, target: target.id, forces: { ships: 4, troops: 6 } } };
}

// -------------------------------------------------------------------- solo

type SoloPreset = (typeof SOLO_PRESETS)[number]["name"];

/**
 * A game with an empty table: the full rules, one seat. The mid-game is a
 * few minutes of quiet expansion (five worlds, Analytical, two agents, a
 * research under way) with a pacification force closing on the remnant
 * world, since neutral-world play is all a solo game has to fight.
 */
function applySolo(sim: MockSim, name: string, seed: number): PresetResult {
  const preset = name as SoloPreset;
  sim.newGame(seed, "full", []);
  if (preset === "solo-start") return { select: null, start: "full", rivals: [] };
  if (preset === "solo-fresh") return { select: null };
  const st = () => sim.debugState;
  const home = st().bodies.find((b) => b.is_home)!;
  const inner = st()
    .bodies.filter((b) => b.orbit.parent === null && b.orbit.radius < 500 && !b.traits.remnant)
    .sort((a, b) => a.orbit.radius - b.orbit.radius);
  const moon = st().bodies.find((b) => b.orbit.parent === home.id)!;
  const colony = inner.find((b) => b.kind === "ice_world") ?? inner[0]!;
  const forge = inner.find((b) => b.kind === "volcanic_world") ?? inner[1]!;
  const giant = inner.find((b) => b.kind === "gas_giant") ?? inner[2]!;
  for (const b of [moon, colony, forge, giant]) sim.debugGive(b.id, "you");
  sim.debugLevel(home.id, "energy_producer", 2);
  sim.debugLevel(home.id, "datacenter", 2);
  sim.debugLevel(colony.id, "datacenter", 3);
  sim.debugLevel(forge.id, "energy_producer", 2);
  for (const b of inner) if (b.intel === "obscured" && b.orbit.radius <= 255) b.intel = "surveyed";
  sim.debugTier(2);
  sim.debugDeploy(["maintenance_overseer", "economic_optimizer"]);
  sim.grant({ common: 1400, volatiles: 600, rare: 260 });
  if (preset === "solo-won") {
    // the climb took a while: the card's time is a believable one
    sim.step(1500);
    sim.debugTier(5);
    sim.debugOutcome("you", "model");
    return { select: colony.id, showEndCard: true };
  }
  // the remnant world, surveyed, with a pacification force on its way from home
  const remnant = st().bodies.find((b) => b.traits.remnant)!;
  remnant.intel = "surveyed";
  sim.debugForces(home.id, { ships: 6, troops: 8 });
  sim.command({ type: "start_research", track: "propulsion_and_logistics" });
  sim.step(150);
  const pacify = sim.command({ type: "pacify", target: remnant.id });
  if (!pacify.ok) sim.command({ type: "send_fleet", origin: home.id, target: remnant.id, ships: 4, troops: 6 });
  sim.step(2);
  return { select: remnant.id };
}

// ------------------------------------------------------------------ stage 10

type Stage10Preset = (typeof STAGE10_PRESETS)[number]["name"];

function applyStage10(sim: MockSim, name: string, seed: number): PresetResult {
  const preset = name as Stage10Preset;
  if (preset === "last-world-lost") {
    // three seats: the besieger takes the neighbour's homeworld, its last world, in your sensor cover (a forward colony on its moon)
    const m = tablegame(sim, seed, ["standard", "aggressor"]);
    sim.debugGive(m.sector(m.next.id, "Spark").id, YOU);
    m.lastStand(m.neighbour, m.besieger);
    m.fall(m.next.id, m.besieger);
    sim.step(3);
    return { select: m.next.id };
  }
  sim.newGame(seed, "full");
  switch (preset) {
    case "mine-choice": {
      // nothing you hold mines rare: the volcanic world yields it best but its mine works common; rare is nearly out
      const m = mindgame(sim);
      for (const b of m.st().bodies) if (b.owner === "you") sim.debugMine(b.id, "common");
      sim.debugState.stockpiles.rare = 4;
      sim.step(1);
      return { select: m.forge.id };
    }
    case "orbit-full": {
      const m = wargame(sim);
      sim.debugLevel(m.home.id, "sensor_array", 1);
      sim.step(1);
      return { select: m.home.id };
    }
    case "recycle-running": {
      const m = wargame(sim);
      sim.debugLevel(m.home.id, "sensor_array", 1);
      sim.command({ type: "recycle", body: m.home.id, infra: "defense_lattice" });
      sim.step(3);
      return { select: m.home.id };
    }
    case "card-home": {
      const m = escgame(sim);
      sim.debugLevel(m.home.id, "defense_lattice", 2);
      sim.debugLevel(m.home.id, "compute_platform", 1);
      sim.debugLevel(m.home.id, "ground_defense_site", 2);
      sim.debugLevel(m.home.id, "mining_site", 3);
      sim.debugQueue(m.home.id, "warship", 2, 10);
      sim.debugQueue(m.home.id, "ground_force", 1);
      sim.step(1);
      return { select: m.home.id };
    }
    case "card-contested": {
      const m = escgame(sim);
      sim.debugContest(m.colony.id, "rival", "hold", { ships: 2, troops: 3 }, 70);
      sim.step(1);
      return { select: m.colony.id };
    }
    case "mine-retooling": {
      // stage 12: the forge's mine switched from common to rare three ticks ago; it produces nothing until the retool ends
      const m = mindgame(sim);
      for (const b of m.st().bodies) if (b.owner === "you") sim.debugMine(b.id, "common");
      sim.step(1);
      sim.command({ type: "set_mining", body: m.forge.id, material: "rare" });
      sim.step(3);
      return { select: m.forge.id };
    }
    case "card-neutral": {
      const m = lategame(sim);
      const f = sim.frame(sim.debugState.next_event);
      const w = f.bodies.find((b) => b.owner === null && !b.destroyed && b.intel === "surveyed" && !b.traits?.remnant && b.claim) ?? f.bodies.find((b) => b.owner === null && b.intel === "surveyed");
      if (!w) return { select: m.home.id };
      return { select: w.id };
    }
    default:
      return { select: null };
  }
}
