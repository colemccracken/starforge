/**
 * In-game copy. Terse, concrete, a little dry. Plain words for mechanics.
 * Copy explains what the sim reports; it never states a rule the sim does
 * not, so numbers always come from the frame.
 */
import type { Body, Frame, GameEvent, Level3, Traits } from "../sim/contract";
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
  | "idle";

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
    text: "Throughput not yet committed to upkeep or training. A training run draws from this.",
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

/** Our copy per event kind; falls back to the sim's text where we lack detail. */
export function eventLine(e: GameEvent, bodies: readonly Body[]): string {
  const name = e.body === null ? null : bodies.find((b) => b.id === e.body)?.name ?? null;
  const infra = e.infra ? INFRA_NAME[e.infra] : null;
  switch (e.kind) {
    case "survey_launched":
      return name ? `Probe launched toward ${name}.` : e.text;
    case "survey_arrived":
      return name ? `Probe arrived at ${name}. Traits revealed.` : e.text;
    case "claim_launched":
      return name ? `Colony package launched toward ${name}.` : e.text;
    case "claim_arrived":
      return name ? `${name} claimed. Relay link established.` : e.text;
    case "project_completed":
      return e.text || (infra && name ? `${infra} on ${name} complete.` : "Project complete.");
    case "training_stalled":
      return "Training stalled. Throughput is below the requirement.";
    case "training_resumed":
      return "Training resumed.";
    default:
      return e.text;
  }
}
