/**
 * In-game copy. Terse, concrete, a little dry. Plain words for mechanics.
 * Copy explains what the sim reports; it never states a rule the sim does
 * not, so numbers always come from the frame.
 */
import { signal } from "@preact/signals";
import type { Body, EventTone, Frame, GameEvent, Level3, Material, SiteKind, Traits, Transit } from "../sim/contract";
import { INFRA_NAME, fmtDuration } from "./format";
import { deepVein, pressEffect, recycleRefund, roundSeconds, rulesOnScreen } from "./rules";

export type GlossaryKey =
  | "throughput"
  | "energy"
  | "capacity"
  | "upkeep"
  | "training"
  | "free"
  | "limiter"
  | "relay"
  | "tier"
  | "stockpiles"
  | "obscured"
  | "surveyed"
  | "idle"
  | "sensors"
  | "window"
  | "remnant"
  | "garrison"
  | "pacify"
  | "raid"
  | "assault"
  | "rival"
  | "agents"
  | "research"
  | "shed"
  | "ascension"
  | "interception"
  | "salvo"
  | "arsenal"
  | "incident"
  | "cutoff"
  | "exchange"
  | "yields"
  | "recycle"
  | "berth"
  | "battle"
  | "stance"
  | "retreat"
  | "retool";

export const GLOSSARY: Record<GlossaryKey, { term: string; text: string }> = {
  throughput: {
    term: "Throughput",
    text: "Usable AI compute. Always the lesser of energy and datacenter capacity across your relay-connected worlds.",
  },
  energy: {
    term: "Energy",
    text: "Power from energy producers on connected worlds. Datacenters cannot run without it.",
  },
  capacity: {
    term: "Capacity",
    text: "Installed datacenter compute on connected worlds. Idle unless there is energy to run it.",
  },
  upkeep: {
    term: "Upkeep",
    text: "Throughput the sovereign model consumes just to stay running. It comes off the top.",
  },
  training: {
    term: "Training run",
    text: "A long run that reserves throughput to advance the model a tier. Progress freezes whenever throughput falls short.",
  },
  free: {
    term: "Free throughput",
    text: "Throughput not yet committed. Training, agents and research all draw from it.",
  },
  agents: {
    term: "Agents",
    text: "Roles the model runs for you. Each reserves throughput while it runs and does nothing while suspended.",
  },
  research: {
    term: "Research",
    text: "Any number of projects at once, one per track. Each reserves its own throughput while it runs; free throughput is the only limit. A paused project keeps its progress.",
  },
  shed: {
    term: "Shed load",
    text: "When throughput falls short the sim sheds load, last first: research pauses (the newest project first), then agents suspend (newest first), then training stalls. Everything resumes by itself.",
  },
  ascension: {
    term: "Ascension",
    text: "The last run of the game, channelled through an ascension complex. Its site is public; it stops while the site is cut or throughput is short, and ends if the site is taken. Completing it wins.",
  },
  limiter: {
    term: "Limiter",
    text: "The shorter of energy and capacity. Raising the other side does nothing until this one grows.",
  },
  idle: {
    term: "Idle",
    text: "The amount by which the longer side exceeds the limiter. It produces no throughput.",
  },
  relay: {
    term: "Relay network",
    text: "Links your worlds into one economy. Every world is linked from the moment it is yours; only a raid cuts one, for a while.",
  },
  tier: {
    term: "Model tier",
    text: "The generation of your sovereign model. Each tier is reached through a training run.",
  },
  stockpiles: {
    term: "Stockpiles",
    text: "Materials shared by all connected worlds. Mines add to them every second; projects and expeditions draw them down.",
  },
  obscured: {
    term: "Obscured",
    text: "Position and rough class only. Survey to learn its traits.",
  },
  surveyed: {
    term: "Surveyed",
    text: "Traits are known and stay known. Live activity is not visible unless you own it.",
  },
  sensors: {
    term: "Sensor range",
    text: "What your worlds can see. Rival worlds and craft show only inside it, or once surveyed.",
  },
  window: {
    term: "Launch window",
    text: "Worlds move, so travel time changes. Waiting for the window can arrive sooner than leaving now.",
  },
  remnant: {
    term: "Remnant",
    text: "A hostile holdover on a world. It must be pacified before the world can be claimed.",
  },
  garrison: {
    term: "Garrison",
    text: "A world's defence against raids and assaults, as last known.",
  },
  pacify: {
    term: "Pacification",
    text: "A force that clears a remnant from a surveyed world, so it can be claimed.",
  },
  raid: {
    term: "Raid",
    text: "Cuts one rival colony's relay for a while. Its output leaves their network; a run that needed it stalls.",
  },
  assault: {
    term: "Assault",
    text: "Takes a rival world in stages: a battle for orbit, then one for the surface, then a hold the defender can break. A player who loses their last world is out.",
  },
  battle: {
    term: "Battle",
    get text() {
      const s = roundSeconds();
      return `Fought in rounds ${s === null ? "a few seconds" : `${s} seconds`} apart. Each round both sides lose units in proportion to the other's strength; fixed defences fire every round and are never damaged, and the defender holds ties. Units that join count from the next round.`;
    },
  },
  stance: {
    term: "Stance",
    get text() {
      return `How a side fights from the next round. Steady is the default; press ${pressEffect()}. Either side can change it at any time.`;
    },
  },
  retreat: {
    term: "Retreat",
    text: "An attacker leaves a battle at once for a world of its own, taking one parting volley as it goes. A defender's units sent away under fire take the same volley.",
  },
  retool: {
    term: "Retooling",
    text: "A mine that switches material makes nothing while it retools; switching again starts it over. The frame says how long.",
  },
  rival: {
    term: "The rival",
    text: "Another sovereign model in this system. What you know of it comes from sensors and surveys.",
  },
  interception: {
    term: "Interception",
    text: "How many warheads of one salvo a world's defences stop. Yours exactly; a rival's as far as your sensors or last survey know.",
  },
  salvo: {
    term: "Salvo",
    text: "Strategic warheads launched together at one world. Every player sees the launch, its target and when it lands.",
  },
  arsenal: {
    term: "Strategic arsenal",
    text: "Builds strategic warheads one at a time and holds the finished ones until they are launched.",
  },
  exchange: {
    term: "Exchange",
    text: "Trades one material for another at a poor fixed rate. Switching a mine is usually the better way to a material; the exchange is for when you cannot wait.",
  },
  yields: {
    term: "Yields",
    text: "How well a world gives up each material: low, medium or high. Every world yields all three; a mine works one at a time, and you can switch it.",
  },
  recycle: {
    term: "Recycle",
    get text() {
      return `Tear an installation down to nothing: ${recycleRefund()} comes back, and its berth or site is free again.`;
    },
  },
  berth: {
    term: "Berth",
    text: "A place in orbit for one installation. A world has a fixed number.",
  },
  incident: {
    term: "Incident",
    text: "A fault at one of your installations, with a clock. If nobody answers in time, the sim applies the answer that costs nothing.",
  },
  cutoff: {
    term: "Cut off",
    text: "A world out of your network runs on its own: it banks its own extraction and pays for its own orders. On reconnection the rest joins your pool; if it is captured, the captor takes it.",
  },
};

/**
 * The same terms for a game played alone (an empty table), where a line
 * about rivals, captors or attackers would describe something that cannot
 * happen. Only the terms a solo game can show; the rest keep their words.
 */
export const SOLO_GLOSSARY: Partial<Record<GlossaryKey, string>> = {
  ascension:
    "The last run of the game, channelled through an ascension complex. It stops while the site is cut or throughput is short. Completing it wins.",
  sensors: "What your worlds can see now. Elsewhere you know what your last survey or sighting showed.",
  garrison: "A world's defence as last known: what a pacification force must beat.",
  cutoff: "A world out of your network runs on its own: it banks its own extraction and pays for its own orders. On reconnection the rest joins your pool.",
};

/** Whether the game on screen is played alone; set by the game, read by glossary terms. */
export const glossaryAlone = signal(false);

/** A term's explanation: its solo wording when the game on screen is played alone. */
export function glossaryText(k: GlossaryKey, alone: boolean = glossaryAlone.value): string {
  return (alone ? SOLO_GLOSSARY[k] : undefined) ?? GLOSSARY[k].text;
}

/** Tier names, for naming a tier the frame has not reached yet (the winning tier). The frame's own name wins. */
export const TIER_NAME: Record<number, string> = {
  1: "Foundation",
  2: "Analytical",
  3: "Strategic",
  4: "Transcendent",
  5: "Superintelligence",
};

/** A tier's name: the engine's (`rules.tiers`) when the game on screen has rules, else the names it has always had. */
export function tierName(tier: number): string {
  return rulesOnScreen.value?.tiers.find((t) => t.tier === tier)?.name ?? TIER_NAME[tier] ?? `Tier ${tier}`;
}

export const SITE_NAME: Record<SiteKind, string> = {
  dormant_array: "Dormant array",
  deep_vein: "Deep vein",
  tidal_furnace: "Tidal furnace",
};

export const SITE_LINE: Record<SiteKind, string> = {
  dormant_array: "A level 3 datacenter, built long ago and still standing. Whoever holds the world has it.",
  get deep_vein() {
    return `A seam of rare ore. Mining here ${deepVein()}.`;
  },
  tidal_furnace: "The star's pull heats the crust. Energy here rises and falls with the orbit.",
};

export const TIER_LINE: Record<number, string> = {
  1: "Basic automation and low-level analysis.",
  2: "Better optimisation, scouting and research support.",
  3: "Stronger coordination, empire planning and compute efficiency.",
  4: "The last tier before superintelligence.",
};

export type TraitKey = "energy_potential" | "build_capacity";

export const TRAIT_NAME: Record<TraitKey, string> = {
  energy_potential: "Energy potential",
  build_capacity: "Build capacity",
};

/** A world's yield of each material, named as the card's potentials ("Rare potential"), beside energy potential and build capacity. */
export const POTENTIAL_NAME: Record<Material, string> = {
  common: "Common potential",
  volatiles: "Volatiles potential",
  rare: "Rare potential",
};

/** What a world's yield of one material means for a mine there (stage 10: every world yields all three; the mine works one). */
const YIELD_MEANING: Record<Material, Record<Level3, string>> = {
  common: {
    low: "Thin common deposits. A mine working them brings in little.",
    medium: "Workable common deposits.",
    high: "Rich in common materials. A mine here works them well.",
  },
  volatiles: {
    low: "Few volatiles. A mine working them brings in little.",
    medium: "Workable volatiles.",
    high: "Rich in volatiles. A mine here works them well.",
  },
  rare: {
    low: "Rare materials are scarce here. A mine working them brings in little.",
    medium: "Workable rare deposits.",
    high: "Rich in rare materials. A mine here works them well.",
  },
};

export function yieldMeaning(m: Material, level: Level3): string {
  return YIELD_MEANING[m][level];
}

/** The three yields in one line, richest first: "Rich in rare; common and volatiles workable." */
export function yieldsLine(y: Record<Material, Level3>): string {
  const mats: readonly Material[] = ["common", "volatiles", "rare"];
  const at = (l: Level3) => mats.filter((m) => y[m] === l);
  const and = (ms: Material[]) => (ms.length < 2 ? ms.join("") : `${ms.slice(0, -1).join(", ")} and ${ms[ms.length - 1]}`);
  const parts: string[] = [];
  const high = at("high");
  const medium = at("medium");
  const low = at("low");
  if (high.length === 3) return "Rich in all three.";
  if (low.length === 3) return "Thin in all three.";
  if (medium.length === 3) return "Workable in all three.";
  if (high.length) parts.push(`rich in ${and(high)}`);
  if (medium.length) parts.push(`${and(medium)} workable`);
  if (low.length) parts.push(`${and(low)} thin`);
  const line = parts.join("; ");
  return `${line.charAt(0).toUpperCase()}${line.slice(1)}.`;
}

const TRAIT_MEANING: Record<TraitKey, Record<Level3, string>> = {
  energy_potential: {
    low: "Poor for power. Each producer level yields less.",
    medium: "Ordinary energy yield per producer level.",
    high: "Each energy producer level yields more here.",
  },
  build_capacity: {
    low: "Cramped. Less capacity per datacenter level; slow building.",
    medium: "Ordinary datacenter capacity and build speed.",
    high: "More capacity per datacenter level, and quicker building.",
  },
};

export function traitMeaning(key: TraitKey, level: Level3): string {
  return TRAIT_MEANING[key][level];
}

export const HAZARD_LINE = "Hazardous. Construction is slower and infrastructure wears faster.";
export const REMNANT_LINE = "A hostile remnant holds this world. Under these earlier rules it cannot be claimed.";
export const REMNANT_LINE_SKIRMISH = "A hostile remnant holds this world. Pacify it, then claim it.";

/** One line summing up what a surveyed world is good for. */
export function verdict(t: Traits): string {
  if (t.remnant) return "Held by a hostile remnant.";
  const strengths: string[] = [];
  if (t.energy_potential === "high") strengths.push("energy");
  if (t.build_capacity === "high") strengths.push("datacenters");
  // an older engine's frame may lack yields until normalize fills them
  for (const m of ["common", "volatiles", "rare"] as const) if (t.yields?.[m] === "high") strengths.push(`${m} mining`);
  let line: string;
  if (strengths.length === 0) line = "An ordinary world.";
  else if (strengths.length === 1) line = `A strong ${strengths[0]} site.`;
  else line = `Strong for ${strengths.slice(0, -1).join(", ")} and ${strengths[strengths.length - 1]}.`;
  if (t.hazard) line = line.replace(/\.$/, ", but hazardous.");
  return line;
}

export function bodyName(frame: Frame | null, id: number | null): string {
  if (id === null || !frame) return "";
  return frame.bodies.find((b) => b.id === id)?.name ?? "an unknown body";
}

/** End a sim line with a full stop if it lacks one: the engine's texts are bare. */
export function sentence(text: string): string {
  const t = text.trim();
  return !t || /[.!?:]$/.test(t) ? t : `${t}.`;
}

const RIVAL_CRAFT: Record<Transit["kind"], string> = {
  survey: "probe",
  claim: "colony package",
  pacify: "force",
  raid: "raid",
  assault: "assault force",
  fleet: "fleet",
  strike: "salvo",
};

/**
 * Our copy per event kind; falls back to the sim's text where we lack
 * detail. Anything the rival did reads as theirs ("Rival raid ..."), so the
 * log tells the two sides apart at a glance even before its marker.
 */
/**
 * How an event reads for the player: good, bad or plain news.
 *
 * Engines that name players on events (`actor_id`, `target_id`) set the tone
 * from the viewer's side: good for you, bad for you, or plain news between
 * two others. That is trusted as it comes. Older engines (and older saved
 * logs) said only who acted, with the same tone either way round, so their
 * tone is read from the kind and the side, as before.
 */
export function eventTone(
  e: Pick<GameEvent, "kind" | "actor" | "tone" | "body"> & Partial<Pick<GameEvent, "actor_id" | "target_id">>,
  bodies: readonly Pick<Body, "id" | "owner">[] = [],
): EventTone {
  // a battle's rounds and stance orders are quiet: the card and the fold carry them
  if (e.kind === "battle_round" || e.kind === "stance_changed") return "info";
  const named = (e.actor_id !== null && e.actor_id !== undefined) || (e.target_id !== null && e.target_id !== undefined);
  if (named) return e.tone;
  const mine = e.actor === "you";
  const theirs = e.actor === "rival";
  switch (e.kind) {
    case "orbit_won":
    case "landing_won":
    case "blockade_started":
    case "occupation_started":
    case "world_captured":
      return mine ? "good" : theirs ? "bad" : e.tone;
    case "orbit_lost":
    case "landing_lost":
    case "world_lost":
      return mine ? "bad" : theirs ? (e.kind === "world_lost" ? "bad" : "good") : e.tone;
    case "blockade_lifted":
    case "occupation_broken": {
      const body = e.body === null ? undefined : bodies.find((b) => b.id === e.body);
      if (body?.owner === "you") return "good";
      return theirs ? "bad" : "info";
    }
    case "match_lost":
      return "bad";
    case "match_won":
      return "good";
    case "rival_incoming":
      return "warn";
    // escalation: the sim's tone is plain for all of these; who acted says which way it went
    case "rival_strike_launched": {
      const body = e.body === null ? undefined : bodies.find((b) => b.id === e.body);
      return body?.owner === "you" ? "bad" : "warn";
    }
    case "strike_launched":
      return theirs ? "bad" : "info";
    case "strike_intercepted":
      return mine ? "warn" : theirs ? "good" : e.tone;
    case "strike_landed":
    case "world_crippled":
    case "world_destroyed":
      return mine ? "good" : theirs ? "bad" : e.tone;
    case "incident_opened":
    case "incident_defaulted":
    case "world_disconnected":
      return "warn";
    case "world_reconnected":
    case "local_stock_delivered":
      return "good";
    default:
      return e.tone;
  }
}

/** The sim's sentence without the world's name in front ("Antares. 4 intercepted, 4 penetrated." → "4 intercepted, 4 penetrated."). */
export function afterName(text: string, name: string | null): string {
  const t = text.trim();
  if (name && t.startsWith(`${name}.`)) return t.slice(name.length + 1).trim();
  return t;
}

/** "8 warheads launched with cripple yield. Arrival at tick 2912." → 8 and "cripple", when the sim's sentence says so. */
export function launchOf(text: string): { warheads: number; yield: string } | null {
  const m = /(\d+) warheads? launched with (\w+) yield/i.exec(text);
  return m ? { warheads: Number(m[1]), yield: m[2]!.toLowerCase() } : null;
}

/** The players an event line can name: the roster, or none (an older frame, the opening). */
type Named = Partial<Pick<Frame, "players" | "you">>;

function named(frame: Named | null | undefined, id: number | null | undefined): string | null {
  if (id === null || id === undefined || !frame?.players) return null;
  if (id === frame.you) return "you";
  return frame.players.find((p) => p.id === id)?.name ?? null;
}

/** The engine's battle notices (stage 12), and the stage outcomes that now come in the same form. */
const BATTLE_KINDS: ReadonlySet<string> = new Set(["battle_started", "battle_round", "battle_reinforced", "battle_retreat", "stance_changed"]);
const STAGE_KINDS: ReadonlySet<string> = new Set(["orbit_won", "orbit_lost", "landing_won", "landing_lost", "blockade_started", "blockade_lifted", "occupation_started"]);

/** The detail of a battle notice: the sentence without the world's name and "{A} facing {B}." in front. */
export function battleDetail(text: string, name: string | null, a?: string | null, b?: string | null): string {
  let t = afterName(text, name);
  if (a && b && t.startsWith(`${a} facing ${b}.`)) return t.slice(`${a} facing ${b}.`.length).trim();
  const m = /^.*? facing .*?\.\s+(.*)$/.exec(t);
  if (m) t = m[1]!;
  return t.trim();
}

function stageOf(e: Pick<GameEvent, "data">): "orbit" | "surface" | null {
  const d = e.data;
  return d && "stage" in d ? d.stage : null;
}

/** A battle's losses from the event's data, by side: the actor is the attacker on rounds and outcomes. */
export function lossesOf(e: Pick<GameEvent, "data">): { attacker: number; defender: number } | null {
  const d = e.data;
  if (!d || !("stage" in d) || d.attacker_lost === undefined || d.defender_lost === undefined) return null;
  return { attacker: d.attacker_lost, defender: d.defender_lost };
}

function unitsWord(stage: "orbit" | "surface" | null, n: number): string {
  if (stage === "surface") return n === 1 ? "ground force" : "ground forces";
  if (stage === "orbit") return n === 1 ? "warship" : "warships";
  return n === 1 ? "unit" : "units";
}

/**
 * One line per battle notice, from the viewer's side: who attacks whom
 * where, what a round cost, who withdrew where. `null` falls back to the
 * sim's sentence.
 */
function battleLine(e: GameEvent, name: string, body: Pick<Body, "owner_id">, frame: (Named & Partial<Pick<Frame, "rival">>) | null | undefined): string | null {
  const who = (id: number | null | undefined, fallback: string) => named(frame, id) ?? fallback;
  const A = who(e.actor_id, e.actor === "you" ? "you" : "the rival");
  const B = who(e.target_id, e.actor === "you" ? "the rival" : "you");
  const rawA = e.actor_id !== null && e.actor_id !== undefined ? frame?.players?.find((p) => p.id === e.actor_id)?.name ?? null : null;
  const rawB = e.target_id !== null && e.target_id !== undefined ? frame?.players?.find((p) => p.id === e.target_id)?.name ?? null : null;
  const detail = battleDetail(e.text, name, rawA, rawB);
  const stage = stageOf(e);
  const where = stage === "surface" ? "ground" : "orbit";
  const relief = e.actor_id !== null && e.actor_id !== undefined && body.owner_id === e.actor_id;
  const youA = A === "you";
  const poss = (x: string) => (x === "you" ? "your" : `${x}'s`);
  switch (e.kind) {
    case "battle_started":
      if (relief) return `${upFirst(where)} battle at ${name}: ${youA ? "your relief fights" : `${A}'s relief fights`} ${B}.`;
      return `${upFirst(where)} battle at ${name}: ${A} ${youA ? "attack" : "attacks"} ${B}.`;
    case "battle_round": {
      const l = lossesOf(e);
      if (/parting fire/i.test(detail)) {
        const n = l?.attacker ?? null;
        return `Parting fire at ${name}: ${A} lost ${n === null ? "some" : n === 0 ? "nothing" : `${n} ${unitsWord(stage, n)}`} withdrawing.`;
      }
      const round = /Round (\d+)/.exec(detail)?.[1] ?? null;
      if (!l) return null;
      return `${round ? `Round ${round}` : "A round"} at ${name}: ${A} lost ${l.attacker}, ${B} lost ${l.defender}.`;
    }
    case "battle_reinforced": {
      const joined = /^(.*?) joined the battle/i.exec(detail)?.[1] ?? null;
      if (!joined) return null;
      return `${joined} joined ${youA ? "your side" : `${A}'s side`} in the ${where} battle at ${name}.`;
    }
    case "battle_retreat": {
      const w = /^Withdrew (.+) to (.+?)\.?$/.exec(detail);
      if (w) return `${upFirst(A)} withdrew ${w[1]} from ${name} to ${w[2]}.`;
      const ev = /Evacuated under fire, losing (\d+)/.exec(detail);
      if (ev) {
        const n = Number(ev[1]);
        return `${upFirst(A)} sent units away from ${name} under fire${n > 0 ? `, losing ${n} ${unitsWord(stage, n)}` : ""}.`;
      }
      if (/last escort/i.test(detail)) return `${upFirst(poss(A))} fleet at ${name} was lost to parting fire as it withdrew.`;
      return `${upFirst(A)} withdrew from ${name}.`;
    }
    case "stance_changed": {
      const st = /Ordered (\w+)/.exec(detail)?.[1]?.toLowerCase() ?? null;
      if (!st) return null;
      return `${upFirst(A)} ordered ${st === "press" ? "press" : "steady"} at ${name}, from the next round.`;
    }
    case "orbit_won":
      return relief ? `${upFirst(A)} won back orbit over ${name}.` : `${upFirst(A)} took orbit over ${name}.`;
    case "orbit_lost":
      return relief ? `${upFirst(poss(A))} relief was beaten off at ${name}.` : `${upFirst(poss(A))} fleet was beaten off at ${name}.`;
    case "landing_won":
      return relief ? `${upFirst(poss(A))} troops drove the occupiers off ${name}.` : `${upFirst(poss(A))} troops took the surface of ${name}.`;
    case "landing_lost":
      if (/surrendered/i.test(detail)) return `${upFirst(poss(A))} troops on ${name} surrendered when their escorts were lost.`;
      return `${upFirst(poss(A))} landing on ${name} was repelled.`;
    case "blockade_started":
      return `${upFirst(A)} ${youA ? "blockade" : "blockades"} ${name}: its relay and orbital installations are down.`;
    case "blockade_lifted":
      return `Orbit over ${name} is open again.`;
    case "occupation_started":
      return `${upFirst(A)} ${youA ? "occupy" : "occupies"} ${name}: the hold has begun.`;
  }
  return null;
}

/**
 * A battle's folded rounds as one running line: "Orbit battle at Kepler,
 * rounds 1–4: you lost 3, Sovereign 2 lost 5." `e` is the newest round.
 */
export function roundsLine(
  e: GameEvent,
  sum: { count: number; attacker: number; defender: number },
  bodies: readonly Body[],
  frame?: (Named & Partial<Pick<Frame, "rival">>) | null,
): string | null {
  const body = e.body === null ? null : bodies.find((b) => b.id === e.body) ?? null;
  if (!body) return null;
  const A = named(frame, e.actor_id) ?? (e.actor === "you" ? "you" : "the attackers");
  const B = named(frame, e.target_id) ?? (e.actor === "you" ? "the defenders" : "you");
  const last = Number(/Round (\d+)/.exec(e.text)?.[1] ?? Number.NaN);
  const span = Number.isFinite(last) && last >= sum.count ? `rounds ${last - sum.count + 1}–${last}` : `${sum.count} rounds`;
  const where = stageOf(e) === "surface" ? "Ground" : "Orbit";
  return `${where} battle at ${body.name}, ${span}: ${A} lost ${sum.attacker}, ${B} lost ${sum.defender}.`;
}

function upFirst(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/**
 * Our copy per event kind; falls back to the sim's text where we lack
 * detail. Anything an opponent did reads as theirs: "Rival raid ..." in a
 * duel, and at a table by name ("Sovereign 3's raid ..."), from `actor_id`.
 * Durations the sim leaves to `duration_ticks` are put back into the line.
 */
export function eventLine(e: GameEvent, bodies: readonly Body[], frame?: (Pick<Frame, "rival" | "transits" | "match"> & Named) | null): string {
  const body = e.body === null ? null : bodies.find((b) => b.id === e.body) ?? null;
  const name = body?.name ?? null;
  const infra = e.infra ? INFRA_NAME[e.infra] : null;
  const theirs = e.actor === "rival";
  const fallback = sentence(e.text);
  const table = !!frame && Math.max(frame.match.players, frame.players?.length ?? 0) > 2;
  // who did it, at a table: "Sovereign 3"; in a duel the old words stand
  const actor = table && theirs ? named(frame, e.actor_id) : null;
  const target = named(frame, e.target_id);
  const Rival = actor ? `${actor}'s` : "Rival";
  const theRival = actor ?? "the rival";
  const holder = table && body?.owner === "rival" ? named(frame, body.owner_id) : null;
  const dur = e.duration_ticks !== null && e.duration_ticks !== undefined ? fmtDuration(e.duration_ticks) : null;
  // stage 12: the engine's battle notices ("{A} facing {B}. {detail}") are rewritten from the viewer's side
  if (name && body && (BATTLE_KINDS.has(e.kind) || (STAGE_KINDS.has(e.kind) && / facing /.test(e.text)))) {
    const line = battleLine(e, name, body, frame);
    if (line) return line;
  }
  switch (e.kind) {
    case "survey_launched":
      return name ? `Probe launched toward ${name}.` : fallback;
    case "survey_arrived":
      return name ? `Probe arrived at ${name}. Traits revealed.` : fallback;
    case "claim_launched":
      return name ? `Colony package launched toward ${name}.` : fallback;
    case "claim_arrived":
      return name ? `${name} claimed. It joins your network.` : fallback;
    case "project_completed":
      return e.text ? sentence(e.text) : infra && name ? `${infra} on ${name} complete.` : "Project complete.";
    case "training_stalled":
      return "Training stalled. Throughput is below the requirement.";
    case "training_resumed":
      return "Training resumed.";
    case "pacify_launched":
      return name ? `Pacification force launched toward ${name}.` : fallback;
    case "pacify_arrived":
      return name ? `Remnant cleared from ${name}. It can be claimed.` : fallback;
    case "raid_launched":
      return name ? (theirs ? `${Rival} raid launched toward ${name}.` : `Raid launched toward ${name}.`) : fallback;
    case "raid_arrived":
      return name ? (theirs ? `${Rival} raid reached ${name}.` : `Raid reached ${name}.`) : fallback;
    case "raid_repelled":
      // a raid between two others: the sim's own sentence says whose defenders
      if (table && theirs && body?.owner !== "you") return fallback;
      return name ? (theirs ? `${Rival} raid on ${name} repelled.` : `Raid on ${name} repelled.`) : fallback;
    case "relay_cut": {
      if (!name) return fallback;
      const time = dur ? ` for ${dur}` : "";
      // one opponent raiding another: the sim's sentence, with the time
      if (table && theirs && body?.owner !== "you") return `${holder ? `${holder}'s relay on ${name}` : `The relay on ${name}`} cut${time}${actor ? ` by ${actor}` : ""}.`;
      return body?.owner === "rival"
        ? `${name}'s relay cut${time}. It is out of ${holder ? `${holder}'s` : "the rival's"} network.`
        : `Relay on ${name} cut${time}. It is out of your network.`;
    }
    case "relay_restored":
      if (!name) return fallback;
      return body?.owner === "rival" ? `${name}'s relay restored to ${holder ?? "the rival"}.` : `Relay on ${name} restored.`;
    case "assault_launched":
      return name ? (theirs ? `${Rival} assault force launched toward ${name}.` : `Assault force launched toward ${name}.`) : fallback;
    case "assault_arrived":
      return name ? (theirs ? `${Rival} assault force landed on ${name}.` : `Assault force landed on ${name}.`) : fallback;
    case "assault_repelled":
      return name ? (theirs ? `${Rival} assault on ${name} repelled.` : `Assault on ${name} repelled.`) : fallback;
    case "world_captured":
      if (!name) return fallback;
      // at a table one opponent can take a world from another
      if (actor) return `${actor} took ${name}${target && target !== "you" ? ` from ${target}` : ""}.`;
      return `${name} taken.`;
    case "world_lost":
      return name ? `${name} lost to ${theRival}.` : fallback;
    case "rival_sighted":
      // the engine's own words say what was sighted (a colony, an expedition, a relay worth raiding)
      if (name && frame?.rival?.home === e.body && /colony|homeworld/i.test(e.text)) return `${actor ? `${actor}'s homeworld` : "Rival homeworld"} found: ${name}.`;
      if (actor && e.text) return `${actor}: ${fallback}`;
      return e.text ? fallback : name ? `Rival sighted near ${name}.` : "Rival sighted.";
    case "rival_claimed":
      return name ? `${upFirst(theRival)} claimed ${name}.` : fallback;
    case "rival_incoming": {
      // the engine's line carries the raid's strength against your defence: keep it
      if (e.text) return actor ? `${actor}: ${fallback}` : fallback;
      if (!name) return fallback;
      const craft = frame?.transits.find((t) => t.owner === "rival" && t.destination === e.body);
      return `${Rival} ${craft ? RIVAL_CRAFT[craft.kind] : "craft"} inbound on ${name}.`;
    }
    case "rival_training_stalled":
      return `${actor ? `${actor}'s` : "The rival's"} training has stalled.`;
    case "ascension_interrupted":
    case "rival_ascension_interrupted":
    case "ascension_started":
    case "rival_ascension_started":
    case "ascension_resumed":
      // the sim's sentence names the site and why; nothing to add
      return fallback;
    // ---- escalation and friction ----
    case "warhead_built":
      return name ? `Warhead ready at ${name}.` : fallback;
    case "strike_launched":
    case "rival_strike_launched": {
      if (!name) return fallback;
      // the numbers the sim sends with the event; only an engine that sends none has its sentence read
      const l = e.strike ? { warheads: e.strike.launched, yield: e.strike.yield } : launchOf(e.text);
      const what = l ? `${l.warheads} ${l.warheads === 1 ? "warhead" : "warheads"}, ${l.yield} yield` : null;
      if (theirs || e.kind === "rival_strike_launched") {
        const yours = body?.owner === "you";
        return `${Rival} strike launched at ${yours ? "your world " : ""}${name}${what ? `: ${what}` : ""}.`;
      }
      return `Strike launched at ${name}${what ? `: ${what}` : ""}.`;
    }
    case "strike_intercepted": {
      if (!name) return fallback;
      const n = e.strike?.intercepted ?? null;
      const said = n !== null ? (n === 1 ? "The warhead was intercepted." : `All ${n} warheads were intercepted.`) : sentence(afterName(e.text, name));
      return `${theirs ? `${Rival} salvo` : "Your salvo"} at ${name} stopped. ${said}`;
    }
    case "strike_landed": {
      if (!name) return fallback;
      const s = e.strike;
      const said =
        s && s.landed !== null && s.intercepted !== null
          ? `${s.landed} of ${s.launched} ${s.launched === 1 ? "warhead" : "warheads"} got through`
          : afterName(e.text, name).replace(/\.$/, "");
      return `${theirs ? `${Rival} salvo` : "Your salvo"} hit ${name}: ${said}.`;
    }
    case "strike_disarmed":
      return name ? `Salvo at ${name} disarmed: the world changed hands.` : fallback;
    case "world_crippled":
      return name ? `${name} crippled. ${sentence(afterName(e.text, name))}` : fallback;
    case "world_destroyed": {
      if (!name) return fallback;
      // the sim's sentence adds what was lost there, if anything beyond the world
      const rest = afterName(e.text, name);
      const extra = /destroyed/i.test(rest) || !rest ? "" : ` ${sentence(rest)}`;
      return `${name} destroyed${theirs ? ` by ${theRival}` : ""}.${extra}`;
    }
    case "infra_recycled":
      // the sim's sentence names the refund
      return e.text ? fallback : infra && name ? `${infra} on ${name} recycled.` : "Installation recycled.";
    case "mining_changed":
      // the sim's sentence names the material
      return e.text ? fallback : name ? `${name}'s mine switched.` : "Mine switched.";
    case "incident_opened":
      return name ? `Incident at ${name}: ${sentence(afterName(e.text, name))}` : fallback;
    case "incident_resolved":
      return name ? `${name}: ${sentence(afterName(e.text, name))}` : fallback;
    case "incident_defaulted":
      return name ? `${name}: no answer in time. ${sentence(afterName(e.text, name))}` : fallback;
    case "world_disconnected":
      return name ? `${name} cut off. ${sentence(afterName(e.text, name))}` : fallback;
    case "world_reconnected":
      return name ? `${name} reconnected.` : fallback;
    case "local_stock_delivered":
      return name ? `${name}: ${sentence(afterName(e.text, name))}` : fallback;
    // ---- the table ----
    case "player_defeated": {
      // out the moment they hold no worlds; target_id is who took the last one (null: it was destroyed)
      const who = named(frame, e.actor_id);
      const to = target ? ` to ${target}` : "";
      if (who === "you") return `You lost your last world${to}. You are out of the match.`;
      return who ? `${who} lost their last world${to} and is out of the match.` : fallback;
    }
    case "siege_withdrawn":
      if (!name) return fallback;
      if (e.actor === "you") return `Your fleet withdrew from the siege of ${name}.`;
      return `${upFirst(actor ?? (theirs ? "the rival" : "the besieger"))} withdrew from the siege of ${name}.`;
    case "occupation_broken":
      // newer engines: the defender's side drove the occupiers out (a withdrawal is siege_withdrawn); older lines stand as written
      if (!name || e.actor_id === null || e.actor_id === undefined) return fallback;
      if (e.actor === "you") return `You drove the occupiers out of ${name}.`;
      if (target === "you") return `Your occupation of ${name} was broken.`;
      return `${upFirst(actor ?? "the defenders")} drove ${target ?? "the occupiers"} out of ${name}.`;
    case "training_relay_located": {
      if (!name) return fallback;
      // the sim's sentence: the surveyed colony supplying the most compute that your raid can cut, and the raid's strength
      const strength = /strength (\d+)/i.exec(e.text)?.[1] ?? null;
      const whose = holder ? `${holder}'s` : "the rival's";
      return `Raid target: ${name} supplies the most compute of ${whose} surveyed colonies your raid can cut${strength ? ` (raid strength ${strength})` : ""}.`;
    }
    case "exchange_made":
      // the exchange is yours, not a place's: a world is named only when a cut-off world paid from its own stores
      return name ? `Traded from ${name}'s own stores: ${sentence(afterName(e.text, name))}` : fallback;
    case "match_won":
    case "match_lost": {
      const o = frame?.match.outcome;
      if (!o) return e.kind === "match_won" ? "Match won." : "Match lost.";
      // alone there is no race: the climb simply ended
      if (frame && frame.match.mode !== "opening" && Math.max(frame.match.players, frame.players?.length ?? 0) <= 1 && o.winner === "you")
        return frame.match.mode === "full" ? "Won: your ascension completed." : `Won: your model reached ${tierName(frame.match.winning_tier)}.`;
      if (table) {
        const winner = named(frame, o.winner_id) ?? (o.winner === "you" ? "you" : "a rival");
        if (o.winner === "you") return o.path === "model" ? "Match won: your model got there first." : "Match won: the last sovereign standing.";
        // your own defeat ends your match while the others may play on
        if (frame?.players?.find((p) => p.you)?.defeated) return "Match lost: you lost your last world.";
        return o.path === "model" ? `Match lost: ${winner}'s model got there first.` : `Match lost: ${winner} is the last sovereign standing.`;
      }
      if (o.path === "model" && frame?.match.mode === "full")
        return o.winner === "you" ? "Match won: your ascension completed." : "Match lost: the rival's ascension completed.";
      if (o.path === "model") return o.winner === "you" ? "Match won: your model got there first." : "Match lost: the rival's model got there first.";
      return o.winner === "you" ? "Match won: the rival lost their last world." : "Match lost: you lost your last world.";
    }
    default:
      return fallback;
  }
}
