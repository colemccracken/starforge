import type { Frame, GuideInstallation, GuideResearch, GuideRules, InfraKind, TrackKind } from "../sim/contract";
import type { GlyphName } from "../ui/Glyph";

export const researchPaths: Partial<Record<TrackKind, string>> = {
  model_distillation: "Training",
  embodied_intelligence: "Construction",
  swarm_tactics: "Conquest",
};

export const researchMarks: Record<TrackKind, GlyphName> = {
  power_systems: "energy",
  datacenter_systems: "capacity",
  reliability_systems: "repair",
  extraction_and_industry: "mining_site",
  propulsion_and_logistics: "probe",
  sensors_and_intelligence: "sensor",
  orbital_warfare: "warship",
  planetary_warfare: "ground_force",
  strategic_ordnance: "warhead",
  model_distillation: "throughput",
  embodied_intelligence: "agent",
  swarm_tactics: "fleet",
};

export interface Technology {
  first: GuideResearch;
  levels: GuideResearch[];
  parents: GuideResearch[];
}

// The catalog contains the final tier too. Reaching it ends the match, so
// research at that tier is never playable (notably level two in Skirmish).
export function technologyTree(rules: GuideRules, solo: boolean, live?: Frame["research"]) {
  const last = rules.tiers.at(-1)!.tier;
  const available = rules.unlocks.filter((u) => u.tier < last && (!solo || u.solo));
  const buildings = available.filter((u): u is GuideInstallation => u.kind === "installation");
  const research = available.filter((u): u is GuideResearch =>
    u.kind === "research" && (!live || live.tracks.some((t) => t.kind === u.track)),
  );
  const tracks = research.filter((u) => u.level === 1).map((first): Technology => ({
    first,
    levels: research.filter((u) => u.track === first.track).sort((a, b) => a.level - b.level),
    parents: research.filter((u) => first.requires.includes(u.id)),
  }));
  const paths = tracks.filter((t) => t.first.specialization);
  const parents = new Set(paths.flatMap((t) => t.parents));
  const independent = tracks.filter((t) => !t.first.specialization && !parents.has(t.first));
  const chosen = paths.find(({ first }) => live?.tracks.some((t) => t.kind === first.track && t.level > 0));
  const pending = paths.find(({ first }) => live?.projects.some((p) => p.track === first.track));
  return { buildings, tracks, paths, independent, chosen, pending };
}
export type TechnologyTree = ReturnType<typeof technologyTree>;

export function installationEffect(u: GuideInstallation): string {
  const e = u.effect;
  switch (u.id as InfraKind) {
    case "energy_producer": return `Generates ${e.energy} energy per working level.`;
    case "datacenter":
    case "compute_platform": return `Adds ${e.capacity} datacenter capacity per working level.`;
    case "mining_site": return `Works one material at a time. Each additional level adds ${e.marginal_percent}% of the base yield before rounding.`;
    case "harvest_platform": return `Each level adds ${e.common} common and ${e.volatiles} volatiles per tick. Gas giants multiply volatile output by ${e.gas_giant_volatile_multiplier}.`;
    case "ground_defense_site": return `Adds ${e.surface_strength} surface defence per level. Every ${e.interception_level_interval} levels intercept another warhead.`;
    case "defense_lattice": return `Each level adds ${e.orbital_strength} orbital defence and intercepts ${e.interception} warhead per salvo.`;
    case "sensor_array": return `Extends live sensor range by ${e.range} orbital units per working level.`;
    case "shipyard_ring": return `Builds warships. Each level supports ${e.warship_support} more ships across your empire.`;
    case "military_works": return `Trains ground forces. Each level supports ${e.ground_force_support} more troops across your empire.`;
    case "strategic_arsenal": return `Builds and launches warheads. Each level stores ${e.warhead_capacity} at this site.`;
    case "ascension_complex": return "Channels the final training run. Keep the complex operational and connected until ascension completes.";
    default: return "";
  }
}
