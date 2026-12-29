import { MATERIALS, STAT_NAME } from "./format";
import type { Body, BodyKind, Infra, Frame, GuideInstallation, GuideResearch, GuideRules, InfraKind, ResearchChoice, ResearchOption, ResearchProject, ResearchTrack, TrackKind } from "../sim/contract";
import type { GlyphName } from "../ui/Glyph";

export function trackTitle(track: TrackKind): string {
  return track === "defense" ? "Defence" : track.charAt(0).toUpperCase() + track.slice(1);
}

export const researchMarks: Record<TrackKind, GlyphName> = {
  economy: "mining_site",
  training: "throughput",
  inference: "capacity",
  defense: "sensor",
  military: "fleet",
};

export interface TechnologyChoice extends ResearchChoice {
  level: number;
  cost: ResearchOption["cost"];
  ticks: number;
  throughput: number;
  option?: ResearchOption;
  project?: ResearchProject;
  status: "Complete" | "Running" | "Paused" | "Ready" | "Queued" | "Can queue" | "Locked" | null;
}

export interface TechnologyLevel {
  /** The catalog uses one stable ID for a prerequisite satisfied by any project at this level. */
  id: string;
  track: TrackKind;
  level: number;
  choices: TechnologyChoice[];
  requires: string[];
  preferred: TechnologyChoice;
}

export interface Technology {
  kind: TrackKind;
  levels: TechnologyLevel[];
  live?: ResearchTrack;
  preferred: TechnologyChoice;
  ready: number;
  total: number;
}

/** Keep the drawer, catalog and deep links on the same project. Prefer the
 * latest playable age while keeping every earlier project accessible. */
function preferredProject(items: TechnologyChoice[]): TechnologyChoice {
  return items.find(c => c.status === "Running" || c.status === "Paused")
    ?? items.find(c => c.status === "Queued")
    ?? items.filter(c => c.status === "Ready").sort((a, b) => b.level - a.level)[0]
    ?? items.find(c => c.status === "Can queue")
    ?? items.find(c => c.status !== "Complete")
    ?? items[0]!;
}

export function technologyTrack(
  kind: TrackKind,
  catalog: GuideRules["unlocks"],
  live?: ResearchTrack,
  projects: readonly ResearchProject[] = [],
  queue: Frame["queue"] = [],
): Technology | null {
  const entries = catalog.filter((u): u is GuideResearch => u.kind === "research" && u.track === kind);
  const items = new Map<string, TechnologyChoice>();
  const active = new Map(projects.map(p => [p.technology, p]));
  const completed = new Set(live?.completed);
  const available = new Set(live?.options.map(o => o.id));
  // A save can have fewer projects than today's catalog. Use the frame as
  // the authority for what actually exists in this match.
  for (const u of entries) {
    const done = completed.has(u.id);
    if (live && !done && !available.has(u.id) && !active.has(u.id)) continue;
    items.set(u.id, {
      id: u.id, name: u.name, level: u.level, effect: u.gain,
      cost: u.cost, ticks: u.ticks, throughput: u.throughput,
      status: done ? "Complete" : null,
    });
  }
  for (const option of live?.options ?? []) {
    const queued = queue.some(o => o.type === "research" && o.track === kind && o.technology === option.id);
    const status = queued ? "Queued" : option.enabled ? "Ready" : option.queueable ? "Can queue" : "Locked";
    items.set(option.id, { ...option, option, status });
  }
  for (const [id, project] of active) {
    const choice = items.get(id);
    if (!choice) continue;
    choice.project = project;
    choice.status = project.paused ? "Paused" : "Running";
  }
  const all = [...items.values()].sort((a, b) => a.level - b.level);
  if (!all.length) return null;
  const levels = [...new Set(all.map(c => c.level))].map((level): TechnologyLevel => {
    const choices = all.filter(c => c.level === level);
    const canonical = entries.find(u => u.level === level);
    return {
      id: canonical?.id ?? choices[0]!.id,
      track: kind, level, choices, requires: canonical?.requires ?? [],
      preferred: preferredProject(choices),
    };
  });
  return {
    kind, levels, live, preferred: preferredProject(all),
    ready: all.filter(c => c.status === "Ready").length, total: all.length,
  };
}

// The catalog contains the final tier too. Reaching it ends the match, so
// research at that tier is never playable.
export function technologyTree(rules: GuideRules, solo: boolean, live?: Frame["research"], queue?: Frame["queue"]) {
  const last = rules.tiers.at(-1)!.tier;
  const available = rules.unlocks.filter((u) => u.tier < last && (!solo || u.solo));
  const buildings = available.filter((u): u is GuideInstallation => u.kind === "installation");
  const research = available.filter((u): u is GuideResearch => u.kind === "research");
  const tracks: Technology[] = [];
  const byChoice = new Map<string, TechnologyLevel>();
  for (const kind of Object.keys(researchMarks) as TrackKind[]) {
    const track = live?.tracks.find(t => t.kind === kind);
    if ((live && !track) || !research.some(u => u.track === kind)) continue;
    const path = technologyTrack(kind, research, track, live?.projects.filter(p => p.track === kind), queue);
    if (!path) continue;
    tracks.push(path);
    for (const node of path.levels) {
      for (const choice of node.choices) byChoice.set(choice.id, node);
    }
  }
  return { buildings, tracks, byChoice, strike: solo ? null : rules.strike };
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
  const completed = research?.tracks.find(t => t.kind === "military")?.completed;
  const linear = (name: string, rate: number, ...perks: string[]): LevelStat => {
    const sources = completed && perks.length ? unlocks?.filter((node): node is GuideResearch =>
      node.kind === "research" && completed.includes(node.id) && perks.some(key => node.bonuses[key]),
    ) : null;
    if (!sources?.length) return { name, totals: totals(level => level * rate) };
    // Payload Fabrication adds one level of storage. Its numeric bonus is the time saved.
    const amount = sources.reduce((sum, node) => sum + perks.reduce((bonus, key) => {
      const n = node.bonuses[key] ?? 0;
      return bonus + (key === "payload_fabrication" && n ? rate : n);
    }, 0), 0);
    const source = sources.map(s => s.name).join(" + ");
    return { name, totals: totals(level => level * rate + amount), bonus: { name: source, amount } };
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
      const rows = [linear("Surface defence", e.surface_strength!), linear("Troop support", e.ground_force_support!, "unit_reserves", "forward_bases")];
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
