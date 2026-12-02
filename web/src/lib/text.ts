/**
 * In-game copy. Terse, concrete, a little dry. Plain words for mechanics.
 * Copy explains what the sim reports; it never states a rule the sim does
 * not, so numbers always come from the frame.
 */
import type { Body, EventTone, Frame, GameEvent, Level3, SiteKind, Traits, Transit } from "../sim/contract";
import { INFRA_NAME } from "./format";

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
  | "ascension";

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
    text: "One project at a time. It reserves throughput while it runs; its progress freezes while paused.",
  },
  shed: {
    term: "Shed load",
    text: "When throughput falls short the sim sheds load, last first: research pauses, then agents suspend (newest first), then training stalls. Everything resumes by itself.",
  },
  ascension: {
    term: "Ascension",
    text: "The last run of a full match, channelled through an ascension complex. Its site is public; it stops while the site is cut or throughput is short, and ends if the site is taken. Completing it wins.",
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
    text: "Links your worlds into one economy. Only connected worlds add to stockpiles, energy and capacity.",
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
    text: "Takes a rival world when your strength exceeds its defence. Taking their homeworld wins the match.",
  },
  rival: {
    term: "The rival",
    text: "Another sovereign model in this system. What you know of it comes from sensors and surveys.",
  },
};

/** Tier names, for naming a tier the frame has not reached yet (the winning tier). The frame's own name wins. */
export const TIER_NAME: Record<number, string> = {
  1: "Foundation",
  2: "Analytical",
  3: "Strategic",
  4: "Transcendent",
  5: "Superintelligence",
};

export function tierName(tier: number): string {
  return TIER_NAME[tier] ?? `Tier ${tier}`;
}

export const SITE_NAME: Record<SiteKind, string> = {
  dormant_array: "Dormant array",
  deep_vein: "Deep vein",
  tidal_furnace: "Tidal furnace",
};

export const SITE_LINE: Record<SiteKind, string> = {
  dormant_array: "A level 3 datacenter, built long ago and still standing. Whoever holds the world has it.",
  deep_vein: "A seam of rare ore. Mining here yields three times as much.",
  tidal_furnace: "The star's pull heats the crust. Energy here rises and falls with the orbit.",
};

export const TIER_LINE: Record<number, string> = {
  1: "Basic automation and low-level analysis.",
  2: "Better optimisation, scouting and research support.",
  3: "Stronger coordination, empire planning and compute efficiency.",
  4: "The last tier before superintelligence.",
};

type TraitKey = "richness" | "energy_potential" | "build_capacity";

export const TRAIT_NAME: Record<TraitKey, string> = {
  richness: "Richness",
  energy_potential: "Energy potential",
  build_capacity: "Build capacity",
};

const TRAIT_MEANING: Record<TraitKey, Record<Level3, string>> = {
  richness: {
    low: "Thin deposits. Mines here yield little.",
    medium: "Workable deposits for mining.",
    high: "Rich deposits. Mines here yield well.",
  },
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
export const REMNANT_LINE = "A hostile remnant holds this world. It cannot be claimed in the opening.";
export const REMNANT_LINE_SKIRMISH = "A hostile remnant holds this world. Pacify it, then claim it.";

/** One line summing up what a surveyed world is good for. */
export function verdict(t: Traits): string {
  if (t.remnant) return "Held by a hostile remnant.";
  const strengths: string[] = [];
  if (t.energy_potential === "high") strengths.push("energy");
  if (t.build_capacity === "high") strengths.push("datacenters");
  if (t.richness === "high") strengths.push("mining");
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
};

/**
 * Our copy per event kind; falls back to the sim's text where we lack
 * detail. Anything the rival did reads as theirs ("Rival raid ..."), so the
 * log tells the two sides apart at a glance even before its marker.
 */
/**
 * How an event reads for the player: good, bad or plain news. The war's
 * events say who acted (`actor`), not whether it went your way, and the
 * sim's own tone is the same either way round; this reads both.
 */
export function eventTone(e: Pick<GameEvent, "kind" | "actor" | "tone" | "body">, bodies: readonly Pick<Body, "id" | "owner">[] = []): EventTone {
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
    case "capital_lost":
      return mine ? "bad" : theirs ? "good" : e.tone;
    case "capital_relocated":
      return mine ? "good" : "warn";
    case "collapse_started":
    case "match_lost":
      return "bad";
    case "collapse_averted":
    case "rival_collapse_started":
    case "match_won":
      return "good";
    case "rival_collapse_averted":
    case "rival_incoming":
      return "warn";
    default:
      return e.tone;
  }
}

export function eventLine(e: GameEvent, bodies: readonly Body[], frame?: Pick<Frame, "rival" | "transits" | "match"> | null): string {
  const body = e.body === null ? null : bodies.find((b) => b.id === e.body) ?? null;
  const name = body?.name ?? null;
  const infra = e.infra ? INFRA_NAME[e.infra] : null;
  const theirs = e.actor === "rival";
  const fallback = sentence(e.text);
  switch (e.kind) {
    case "survey_launched":
      return name ? `Probe launched toward ${name}.` : fallback;
    case "survey_arrived":
      return name ? `Probe arrived at ${name}. Traits revealed.` : fallback;
    case "claim_launched":
      return name ? `Colony package launched toward ${name}.` : fallback;
    case "claim_arrived":
      return name ? `${name} claimed. Relay link established.` : fallback;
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
      return name ? (theirs ? `Rival raid launched toward ${name}.` : `Raid launched toward ${name}.`) : fallback;
    case "raid_arrived":
      return name ? (theirs ? `Rival raid reached ${name}.` : `Raid reached ${name}.`) : fallback;
    case "raid_repelled":
      return name ? (theirs ? `Rival raid on ${name} repelled.` : `Raid on ${name} repelled.`) : fallback;
    case "relay_cut":
      if (!name) return fallback;
      return body?.owner === "rival" ? `${name}'s relay cut. It is out of the rival's network.` : `Relay on ${name} cut. It is out of your network.`;
    case "relay_restored":
      if (!name) return fallback;
      return body?.owner === "rival" ? `${name}'s relay restored to the rival.` : `Relay on ${name} restored.`;
    case "assault_launched":
      return name ? (theirs ? `Rival assault force launched toward ${name}.` : `Assault force launched toward ${name}.`) : fallback;
    case "assault_arrived":
      return name ? (theirs ? `Rival assault force landed on ${name}.` : `Assault force landed on ${name}.`) : fallback;
    case "assault_repelled":
      return name ? (theirs ? `Rival assault on ${name} repelled.` : `Assault on ${name} repelled.`) : fallback;
    case "world_captured":
      return name ? `${name} taken.` : fallback;
    case "world_lost":
      return name ? `${name} lost to the rival.` : fallback;
    case "rival_sighted":
      // the engine's own words say what was sighted (a colony, an expedition, a relay worth raiding)
      if (name && frame?.rival?.home === e.body && /colony|homeworld/i.test(e.text)) return `Rival homeworld found: ${name}.`;
      return e.text ? fallback : name ? `Rival sighted near ${name}.` : "Rival sighted.";
    case "rival_claimed":
      return name ? `The rival claimed ${name}.` : fallback;
    case "rival_incoming": {
      // the engine's line carries the raid's strength against your defence: keep it
      if (e.text) return fallback;
      if (!name) return fallback;
      const craft = frame?.transits.find((t) => t.owner === "rival" && t.destination === e.body);
      return `Rival ${craft ? RIVAL_CRAFT[craft.kind] : "craft"} inbound on ${name}.`;
    }
    case "rival_training_stalled":
      return "The rival's training has stalled.";
    case "ascension_interrupted":
    case "rival_ascension_interrupted":
    case "ascension_started":
    case "rival_ascension_started":
    case "ascension_resumed":
      // the sim's sentence names the site and why; nothing to add
      return fallback;
    case "match_won":
    case "match_lost": {
      const o = frame?.match.outcome;
      if (!o) return e.kind === "match_won" ? "Match won." : "Match lost.";
      if (o.path === "model" && frame?.match.mode === "full")
        return o.winner === "you" ? "Match won: your ascension completed." : "Match lost: the rival's ascension completed.";
      if (o.path === "model") return o.winner === "you" ? "Match won: your model got there first." : "Match lost: the rival's model got there first.";
      return o.winner === "you" ? "Match won: the rival's sovereign command fell." : "Match lost: your sovereign command fell.";
    }
    default:
      return fallback;
  }
}
