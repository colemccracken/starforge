import { MATERIALS, STAT_NAME } from "./format";
import type { Body, BodyKind, Infra, Frame, GuideInstallation, GuideResearch, GuideRules, InfraKind, ResearchChoice, ResearchProject, ResearchTrack, TrackKind } from "../sim/contract";
import type { GlyphName } from "../ui/Glyph";

export const researchMarks: Record<TrackKind, GlyphName> = {
  economy: "mining_site",
  training: "throughput",
  inference: "capacity",
  defense: "sensor",
  military: "fleet",
};

export interface TechnologyChoice extends ResearchChoice {
  /** Locked lasts only until the current project is cancelled or completed. */
  status: "Complete" | "Running" | "Paused" | "Ready" | "Locked" | "Excluded" | null;
}

export interface TechnologyLevel extends GuideResearch {
  choices: TechnologyChoice[];
  /** Follow the player's actual path when opening a link to a level. */
  preferred: TechnologyChoice;
}

export interface Technology {
  first: TechnologyLevel;
  levels: TechnologyLevel[];
  live?: ResearchTrack;
  project?: ResearchProject;
}

function compareChoices(
  node: GuideResearch,
  live: ResearchTrack | undefined,
  project: ResearchProject | undefined,
  specializationLock: "Excluded" | "Locked" | null,
): TechnologyLevel {
  const pair: ResearchChoice[] = [{ id: node.id, name: node.name, effect: node.gain ?? node.description }];
  // Older saves keep their own research rules even when the catalog is newer.
  if (node.alternative && (!live || live.choice_levels?.includes(node.level))) pair.push(node.alternative);
  const done = (live?.level ?? 0) >= node.level;
  const current = project?.target_level === node.level ? project : null;
  const completed = pair.find((c) => live?.completed?.includes(c.id));
  const preferredId = completed?.id ?? current?.technology ?? node.id;
  const choices = pair.map((choice): TechnologyChoice => {
    const selected = choice.id === preferredId;
    const status = done ? (selected ? "Complete" : "Excluded")
      : current ? (!selected ? "Locked" : current.paused ? "Paused" : "Running")
      : node.specialization && specializationLock ? specializationLock
      : live?.next?.level === node.level && live.next.enabled ? "Ready" : null;
    return { ...choice, status };
  });
  const preferred = choices.find((choice) => choice.id === preferredId) ?? choices[0]!;
  return { ...node, choices, preferred };
}

// The catalog contains the final tier too. Reaching it ends the match, so
// research at that tier is never playable.
export function technologyTree(rules: GuideRules, solo: boolean, live?: Frame["research"]) {
  const last = rules.tiers.at(-1)!.tier;
  const available = rules.unlocks.filter((u) => u.tier < last && (!solo || u.solo));
  const buildings = available.filter((u): u is GuideInstallation => u.kind === "installation");
  const research = available.filter((u): u is GuideResearch =>
    u.kind === "research" && (!live || live.tracks.some((t) => t.kind === u.track)),
  );
  const specialized = live?.tracks.find((t) => t.level === 4)?.kind;
  const specializing = live?.projects.find((p) => p.target_level === 4)?.track;
  const tracks = [...new Set(research.map((u) => u.track))].map((kind): Technology => {
    const track = live?.tracks.find((t) => t.kind === kind);
    const project = live?.projects.find((p) => p.track === kind);
    const levels = research.filter((u) => u.track === kind)
      .sort((a, b) => a.level - b.level)
      .map((node) => compareChoices(node, track, project, specialized ? "Excluded" : specializing ? "Locked" : null));
    return { first: levels[0]!, levels, live: track, project };
  });
  const chosen = tracks.find(({ first }) => first.track === specialized);
  const pending = tracks.find(({ first }) => first.track === specializing);
  const byChoice = new Map<string, TechnologyLevel>();
  for (const track of tracks) {
    for (const node of track.levels) {
      for (const choice of node.choices) byChoice.set(choice.id, node);
    }
  }
  return { buildings, tracks, chosen, pending, byChoice, strike: solo ? null : rules.strike };
}
export type TechnologyTree = ReturnType<typeof technologyTree>;

/** Totals for a working installation, before local modifiers. A missing
 * value means the level is impossible, e.g. a fourth level on a gas giant. */
export interface LevelStat {
  name: string;
  totals: (number | undefined)[];
  percent?: boolean;
  /** Fixed support/storage bonus, applied once per working site. */
  bonus?: { name: string; amount: number };
}

export function installationStats(
  u: GuideInstallation,
  strike: GuideRules["strike"],
  world?: BodyKind,
  research?: Frame["research"],
  unlocks?: GuideRules["unlocks"],
): LevelStat[] {
  const e = u.effect;
  const cap = world ? u.world_caps[world] ?? u.max_level : u.max_level;
  const totals = (value: (level: number) => number) =>
    Array.from({ length: cap }, (_, i) => i + 1 < u.tier ? undefined : value(i + 1));
  const linear = (name: string, rate: number, perk?: "unit_reserves" | "payload_fabrication"): LevelStat => {
    const completed = perk && research?.tracks.find(t => t.kind === "military")?.completed;
    const source = completed && unlocks?.find((node): node is GuideResearch =>
      node.kind === "research" && !!node.alternative?.bonuses[perk] && completed.includes(node.alternative.id),
    )?.alternative;
    if (!source) return { name, totals: totals(level => level * rate) };
    // Payload Fabrication adds one level of storage. Its numeric bonus is the time saved.
    const amount = perk === "payload_fabrication" ? rate : source.bonuses.unit_reserves!;
    return { name, totals: totals(level => level * rate + amount), bonus: { name: source.name, amount } };
  };
  switch (u.id as InfraKind) {
    case "solar_array":
    case "energy_producer": return [linear("Energy", e.energy!)];
    case "datacenter":
    case "compute_platform": return [linear("Capacity", e.capacity!)];
    case "mining_site": return [{
      name: "Base yield", percent: true,
      totals: totals(level => 100 + (level - 1) * e.marginal_percent!),
    }];
    case "military_works": {
      const rows = [linear("Surface defence", e.surface_strength!), linear("Troop support", e.ground_force_support!, "unit_reserves")];
      if (strike) rows.push({
        name: "Intercepts per salvo",
        totals: totals(level => strike.intercepting_ground_levels.filter((n) => n <= level).length),
      });
      return rows;
    }
    case "defense_lattice": {
      const rows = [linear("Orbital defence", e.orbital_strength!)];
      if (strike) rows.push(linear("Intercepts per salvo", e.interception!));
      return rows;
    }
    case "shipyard_ring": return [linear("Warship support", e.warship_support!, "unit_reserves")];
    case "strategic_arsenal": return [linear("Warhead storage", e.warhead_capacity!, "payload_fabrication")];
    case "ascension_complex": return [{ name: "Ascension sites", totals: totals(() => e.ascension_sites!) }];
  }
}

export function installationEffect(u: GuideInstallation): string {
  switch (u.id as InfraKind) {
    case "energy_producer": return "Power output depends on the world’s energy potential and local conditions.";
    case "datacenter": return "Compute capacity depends on local build capacity. Each unit needs matching energy to supply throughput.";
    case "compute_platform": return "Adds compute capacity in orbit. A blockade cuts its output.";
    case "mining_site": return "The multiplier applies to the deposit before rounding down. A level can leave income unchanged.";
    case "solar_array": return "Captures energy in orbit regardless of surface energy potential. A blockade cuts its output.";
    case "defense_lattice": return "Defends orbit until a blockade shuts it down.";
    case "shipyard_ring": return "Builds warships. Upgrades raise the empire’s fleet limit. Build time per ship stays the same.";
    case "military_works": return "Defends the surface and trains troops locally. From Analytical, build a shipyard and escort troops with warships.";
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
  const changes = [{ name: STAT_NAME[effect.stat], before: effect.current, after: effect.next }];
  if (effect.paired_gain && body.output) {
    const paired = infra.kind === "solar_array" ? "capacity" : "energy";
    const before = body.output[paired];
    changes.push({ name: STAT_NAME[paired], before, after: before + effect.paired_gain });
  }
  return changes;
}

export function levelChange(stat: LevelStat, level: number): StatChange | null {
  const after = stat.totals[level - 1];
  if (after === undefined) return null;
  return { name: stat.name, before: stat.totals[level - 2] ?? 0, after };
}
