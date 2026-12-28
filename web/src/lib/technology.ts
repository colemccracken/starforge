import { MATERIALS, STAT_NAME } from "./format";
import type { Body, BodyKind, Infra, Frame, GuideInstallation, GuideResearch, GuideRules, InfraKind, TrackKind } from "../sim/contract";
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
  return { buildings, tracks, paths, independent, chosen, pending, strike: solo ? null : rules.strike };
}
export type TechnologyTree = ReturnType<typeof technologyTree>;

/** Totals for a working installation, before local modifiers. A missing
 * value means the level is impossible, e.g. a fourth level on a gas giant. */
export interface LevelStat {
  name: string;
  totals: number[];
  percent?: boolean;
}

export function installationStats(u: GuideInstallation, strike: GuideRules["strike"], world?: BodyKind): LevelStat[] {
  const e = u.effect;
  const cap = world ? u.world_caps[world] ?? u.max_level : u.max_level;
  const levels = u.levels.filter((l) => l.level <= cap);
  const linear = (name: string, rate: number): LevelStat => ({
    name, totals: levels.map((l) => l.level * rate),
  });
  switch (u.id as InfraKind) {
    case "energy_producer": return [linear("Energy", e.energy!)];
    case "datacenter":
    case "compute_platform": return [linear("Capacity", e.capacity!)];
    case "mining_site": return [{
      name: "Base yield", percent: true,
      totals: levels.map(({ level }) => 100 + (level - 1) * e.marginal_percent!),
    }];
    case "harvest_platform": {
      const gas = e.volatiles! * e.gas_giant_volatile_multiplier!;
      const rows = [linear("Common", e.common!), linear("Volatiles", world === "gas_giant" ? gas : e.volatiles!)];
      if (!world) rows.push({
        name: "Gas giant volatiles",
        totals: levels.slice(0, u.world_caps.gas_giant ?? u.max_level).map((l) => l.level * gas),
      });
      return rows;
    }
    case "ground_defense_site": {
      const rows = [linear("Surface defence", e.surface_strength!)];
      if (strike) rows.push({
        name: "Intercepts per salvo",
        totals: levels.map(({ level }) => strike.intercepting_ground_levels.filter((n) => n <= level).length),
      });
      return rows;
    }
    case "defense_lattice": {
      const rows = [linear("Orbital defence", e.orbital_strength!)];
      if (strike) rows.push(linear("Intercepts per salvo", e.interception!));
      return rows;
    }
    case "sensor_array": return [linear("Extra range", e.range!)];
    case "shipyard_ring": return [linear("Warship support", e.warship_support!)];
    case "military_works": return [linear("Troop support", e.ground_force_support!)];
    case "strategic_arsenal": return [linear("Warhead storage", e.warhead_capacity!)];
    case "ascension_complex": return [linear("Ascension sites", e.ascension_sites!)];
  }
}

export function installationEffect(u: GuideInstallation): string {
  switch (u.id as InfraKind) {
    case "energy_producer": return "Power output depends on the world’s energy potential and local conditions.";
    case "datacenter": return "Compute capacity depends on local build capacity. Each unit needs matching energy to supply throughput.";
    case "compute_platform": return "Adds compute capacity in orbit. A blockade cuts its output.";
    case "mining_site": return "The multiplier applies to the deposit before rounding down. A level can leave income unchanged.";
    case "harvest_platform": return `Produces alongside the mine. Gas giants yield ${u.effect.gas_giant_volatile_multiplier}× the volatiles. A blockade stops production.`;
    case "ground_defense_site": return "Helps stationed troops repel landings.";
    case "defense_lattice": return "Defends orbit until a blockade shuts it down.";
    case "sensor_array": return "Extends the world’s detection radius in orbital units.";
    case "shipyard_ring": return "Builds warships. Upgrades raise the empire’s fleet limit. Build time per ship stays the same.";
    case "military_works": return "Trains ground forces. Upgrades raise the empire’s troop limit. Training time per unit stays the same.";
    case "strategic_arsenal": return "Stores warheads for a single launch site. Each salvo must fit here.";
    case "ascension_complex": return "Channels the final training run. Keep the complex operational and connected until ascension completes.";
  }
}

export interface StatChange {
  name: string;
  before: number;
  after: number;
}

/** The engine quotes the whole world, including the other installation and
 * rounding. Never infer local production by multiplying the base rate. */
export function productionChanges(body: Body, infra: Infra): StatChange[] {
  const effect = infra.effect;
  if (!effect || infra.level >= infra.max_level) return [];
  const current = body.output?.income;
  const next = effect.next_income;
  if (current && next) {
    return MATERIALS.filter((m) => current[m] !== next[m] || m === effect.stat)
      .map((m) => ({ name: STAT_NAME[m], before: current[m], after: next[m] }));
  }
  return [{ name: STAT_NAME[effect.stat], before: effect.current, after: effect.next }];
}

export function levelChange(stat: LevelStat, level: number): StatChange | null {
  const after = stat.totals[level - 1];
  if (after === undefined) return null;
  return { name: stat.name, before: stat.totals[level - 2] ?? 0, after };
}
