import type { AgentKind, Frame, GuideRules, InfraKind } from "../sim/contract";
import { fmtDuration } from "./format";
import type { GlyphName } from "../ui/Glyph";

export interface ResearchBenefit {
  icon: GlyphName;
  label: string;
  before?: string;
  after: string;
  note?: string;
}

const percent = (n: number) => `${Math.max(0, n)}%`;
const reduced = (n: number, discount: number) => Math.max(1, Math.ceil(n * (100 - discount) / 100));

/** Compare the same empire without and with this project, even when already owned.
 * Projects grant increments. Other projects in the same age can stack, except
 * for the shared launch permission. */
export function researchBenefits(rules: GuideRules, frame: Frame | null, id: string): ResearchBenefit[] {
  const project = rules.unlocks.find(u => u.id === id);
  if (project?.kind !== "research") return [];
  const completed = new Set(frame?.research?.tracks.flatMap(t => t.completed));
  const owned = completed.delete(id);
  const totals: Record<string, number> = {};
  let clearance = false;
  for (const entry of rules.unlocks) {
    if (entry.kind !== "research" || !completed.has(entry.id)) continue;
    if (entry.level === project.level && entry.bonuses.strategic_ordnance) clearance = true;
    for (const [key, value] of Object.entries(entry.bonuses)) {
      totals[key] = (totals[key] ?? 0) + value;
    }
  }
  const prior = (key: string) => totals[key] ?? 0;
  const gain = project.bonuses;
  const agent = (kind: AgentKind) => {
    if (!frame?.agents.some(a => a.kind === kind && a.active && !a.suspended)) return 0;
    const role = rules.unlocks.find(u => u.id === kind);
    return role?.kind === "agent" ? role.effect_by_tier[frame.model.tier - 1] ?? 0 : 0;
  };
  const installation = (kind: InfraKind) => {
    const site = rules.unlocks.find(u => u.id === kind);
    return site?.kind === "installation" ? site : undefined;
  };

  const rows: ResearchBenefit[] = [];
  const row = (icon: GlyphName, label: string, before: number | string | undefined, after: number | string, note?: string) => {
    rows.push({ icon, label, before: before === undefined ? undefined : String(before), after: String(after), note });
  };
  const multiplier = (icon: GlyphName, label: string, base: number, change: number, note?: string) =>
    row(icon, label, percent(base), percent(base + change), note);
  const seconds = (ticks: number) => fmtDuration(ticks * rules.tick_seconds);
  const timer = (icon: GlyphName, label: string, before: number, after: number, note?: string) =>
    row(icon, label, seconds(before), seconds(after), note);

  // Use factors when local production, travel distance or rounding varies by site.
  if (gain.propulsion_and_logistics) {
    multiplier("fleet", "Flight time", 100 - agent("logistics_coordinator") - prior("propulsion_and_logistics"),
      -gain.propulsion_and_logistics, "Before mission bonuses and orbital motion.");
  }
  if (gain.embodied_intelligence) {
    multiplier("plus", "Build rate", 100 + agent("economic_optimizer") + prior("embodied_intelligence"),
      gain.embodied_intelligence, "Construction on connected worlds.");
  }
  if (gain.extraction_and_industry) {
    multiplier("mining_site", "Mine output", 100 + prior("extraction_and_industry"), gain.extraction_and_industry, "Connected mines, before rounding.");
  }
  if (gain.rapid_retooling) timer("mining_site", "Retool time", rules.mining.retool_ticks, 0, "Switch materials without interrupting output.");
  if (gain.market_making) {
    const exchange = rules.unlocks.find(u => u.id === "exchange");
    const rate = exchange?.kind === "order" ? exchange.rate : undefined;
    row("exchange", "Exchange rate", rate ? `${rate}:1` : undefined, `${gain.market_making}:1`, "Any material pair.");
  }
  if (gain.closed_loop) {
    const recycle = rules.recycling;
    row("recycle", "Refund", percent(recycle.refund_percent), percent(Math.min(100, Math.max(recycle.refund_percent, gain.closed_loop))));
    timer("clock", "Teardown time", recycle.ticks, 1);
  }
  if (gain.salvage_crews) multiplier("repair", "Repair time", 100, -gain.salvage_crews, `New repairs, rounded down to a minimum of ${seconds(1)}.`);
  for (const [key, icon, label] of [
    ["common_sorting", "common", "Common / mine"],
    ["volatile_sorting", "volatiles", "Volatiles / mine"],
    ["rare_sorting", "rare", "Rare / mine"],
  ] as const) {
    if (gain[key]) row(icon, label, undefined, `+${gain[key]}/s`, "Per connected mine focused on this material.");
  }
  for (const [key, icon, label, note] of [
    ["fast_surveys", "probe", "Survey time", "Probes accelerate through the flyby."],
    ["fast_claims", "colony", "Crewed flight", "Applies to colonies and fleets."],
    ["escort_drives", "fleet", "Crewed flight", "Applies to colonies and fleets."],
    ["raid_drives", "raid", "Raid flight", "Applies to outgoing raids."],
    ["siege_drives", "salvo", "Strike flight", "The warning period stays the same."],
  ] as const) {
    const n = gain[key];
    const crew = key === "fast_claims" || key === "escort_drives" ? prior("fast_claims") + prior("escort_drives") : 0;
    if (n) multiplier(icon, label, 100 - prior("propulsion_and_logistics") - agent("logistics_coordinator") - crew, -n, note);
  }

  // A locked project cannot shorten the run needed to unlock it. Use the
  // first eligible future run, or the live offer for that run when available.
  if (project.track === "training") {
    const target = Math.max(project.level, frame?.model.tier ?? 0) + 1;
    const tier = rules.tiers.find(t => t.tier === target) ?? rules.tiers.at(-1);
    const run = tier?.training;
    if (run) {
      const channel = run.complex;
      const note = channel ? "New ascension runs." : `New runs to reach ${tier.name}.`;
      const live = frame?.training_option?.target_tier === tier.tier
        ? frame.training_option
        : frame?.path.find(step => step.tier === tier.tier);
      const time = (gain.model_distillation ?? 0) + (gain.final_validation ?? 0);
      if (time) {
        const saved = prior("model_distillation") + (channel ? prior("final_validation") : 0);
        timer("clock", channel ? "Ascension time" : "Training time",
          !owned && live ? live.required_ticks : reduced(run.ticks, saved),
          owned && live ? live.required_ticks : reduced(run.ticks, saved + time), note);
      }
      const load = (gain.gradient_accumulation ?? 0) + (gain.tensor_streaming ?? 0);
      if (load) {
        const saved = prior("gradient_accumulation") + (channel ? prior("tensor_streaming") : 0);
        const before = !owned && live ? live.required_throughput : Math.max(1, run.throughput - saved);
        row("throughput", "Run throughput", before, owned && live ? live.required_throughput : Math.max(1, before - load), note);
      }
      for (const [material, label, discount] of [
        ["common", "Common / run", gain.sample_reuse],
        ["volatiles", "Volatiles / run", gain.batch_packing],
        ["rare", "Rare / run", gain.synthetic_data && 100],
      ] as const) {
        if (!discount) continue;
        const before = !owned && live ? live.cost[material] : run.cost[material];
        row(material, label, before, owned && live ? live.cost[material] : Math.floor(before * (100 - discount) / 100), note);
      }
    }
  }
  if (gain.checkpoint_replication) {
    row("ascension_complex", "Progress saved", "0%", "100%", "If the site is lost, a working connected complex takes over. A cut relay also triggers transfer.");
  }
  if (gain.parallel_labs) {
    multiplier("research", "Research rate", 100 + agent("research_director"), gain.parallel_labs, "While training or ascension has compute.");
  }
  for (const [key, kind, label] of [
    ["research_cache", "research_director", "Director load"],
    ["optimizer_cache", "economic_optimizer", "Optimizer load"],
  ] as const) {
    const n = gain[key];
    if (!n) continue;
    const role = rules.unlocks.find(u => u.id === kind);
    if (role?.kind === "agent") {
      const before = Math.max(1, role.throughput - prior("sparse_experts"));
      row("throughput", label, before, Math.max(1, before - n), `Throughput reserved by the ${role.name}.`);
    }
  }
  if (gain.sparse_experts) row("agent", "Agent load", undefined, `−${gain.sparse_experts}`, "Throughput saved per deployed agent.");

  const efficiency = rules.tiers.find(t => t.tier === frame?.model.tier)?.efficiency_percent ?? 0;
  if (gain.power_systems) multiplier("energy", "Surface energy", 100 + efficiency + prior("power_systems"), gain.power_systems, "Connected energy producers.");
  if (gain.datacenter_systems) multiplier("capacity", "Surface capacity", 100 + efficiency + prior("datacenter_systems"), gain.datacenter_systems, "Connected datacenters.");
  if (gain.edge_inference) row("capacity", "Per datacenter", undefined, `+${gain.edge_inference}`, "Each working, connected datacenter.");
  if (gain.orbital_mesh) {
    const note = "A connected world needs both a working solar array and a compute platform.";
    row("energy", "Energy / pair", undefined, `+${gain.orbital_mesh}`, note);
    row("capacity", "Capacity / pair", undefined, `+${gain.orbital_mesh}`);
  }
  for (const [key, family, stat, label] of [
    ["solar_tracking", "solar_array", "energy", "Energy / level"],
    ["tensor_relays", "compute_platform", "capacity", "Capacity / level"],
  ] as const) {
    const n = gain[key];
    if (!n) continue;
    const rate = installation(family)?.effect[stat];
    const note = family === "solar_array" ? "Per connected solar array level." : "Per connected compute platform level.";
    row(stat, label, rate, rate === undefined ? `+${n}` : rate + n, note);
  }
  if (gain.cryogenic_cooling) row("capacity", "Ice capacity", undefined, `+${gain.cryogenic_cooling}`, "Each connected datacenter on an ice world.");
  if (gain.flagship_clusters) row("capacity", "L4 capacity", undefined, `+${gain.flagship_clusters}`, "Each connected level 4 datacenter.");
  if (gain.geothermal_routing) row("energy", "Volcanic energy", undefined, `+${gain.geothermal_routing}`, "Each connected surface producer on a volcanic world.");

  if (rules.sensors) {
    const range = rules.sensors.base + prior("sensors_and_intelligence") + agent("scout_director");
    if (gain.sensors_and_intelligence) row("sensor", "Sensor range", range, range + gain.sensors_and_intelligence, "Connected worlds, before site bonuses.");
    if (gain.home_watch) row("sensor", "Home range", range, range + gain.home_watch, "Connected homeworld, before lattice bonuses.");
    if (gain.lattice_sensors) row("sensor", "Lattice range", range, range + gain.lattice_sensors, "Connected worlds with a working lattice, before home bonuses.");
  }
  const reliability = prior("reliability_systems");
  const wear = 100 - reliability - agent("maintenance_overseer");
  if (gain.reliability_systems || gain.hardened_bunkers) {
    const bunker = gain.hardened_bunkers;
    const label = bunker ? "Works wear" : "Wear rate";
    if (prior("self_healing")) {
      row("repair", label, "0%", "0%", "Self-Healing Systems already prevents wear on connected worlds.");
    } else {
      multiplier("repair", label, wear, -(bunker ?? gain.reliability_systems!), bunker ? "Connected military works." : "Connected sites, before bunker bonuses.");
    }
  }
  if (gain.patch_synthesis) multiplier("repair", "Repair cost", 100, -100, "No materials needed for installation repairs.");
  if (gain.self_healing) row("repair", "Wear / s", "Buildup", `−${gain.self_healing}`, "All connected installations, even offline.");
  if (rules.raid && frame?.match.players !== 1 && (gain.relay_failover || gain.reliability_systems)) {
    const base = rules.raid.cut_ticks;
    const cut = (reduction: number, cap: number) => Math.min(cap || base, Math.max(1,
      Math.floor(base * (100 - agent("logistics_coordinator") - reduction) / 100)));
    const cap = prior("relay_failover");
    const before = cut(reliability, cap);
    const after = cut(reliability + (gain.reliability_systems ?? 0), gain.relay_failover ?? cap);
    if (before !== after) timer("relay_cut", "Raid outage", before, after, "New outages on connected worlds. Blockades still cut the relay.");
  }
  const incident = rules.incidents;
  if (incident) {
    if (gain.relay_failover) timer("incident", "Cascade outage", incident.cascade_ticks, Math.min(incident.cascade_ticks, gain.relay_failover));
    if (gain.hot_standby) timer("clock", "Shutdown time", incident.shutdown_ticks, Math.max(1, incident.shutdown_ticks - gain.hot_standby));
    if (gain.incident_buffer) timer("incident", "Response time", incident.response_ticks, incident.response_ticks + gain.incident_buffer, "Time before a new incident defaults.");
    if (gain.spare_parts) {
      for (const material of ["common", "volatiles", "rare"] as const) {
        const base = incident.shutdown_cost[material];
        row(material, `Shutdown ${material}`, base, Math.floor(base * (100 - gain.spare_parts) / 100));
      }
    }
  }

  if (gain.swarm_tactics && rules.battle) timer("hold", "Homeworld hold", rules.battle.hold_ticks, reduced(rules.battle.hold_ticks, gain.swarm_tactics));
  if (gain.orbital_warfare) {
    multiplier("warship", "Orbit strength", 100 + prior("orbital_warfare") + agent("battle_coordinator"), gain.orbital_warfare, "Warships and connected defence lattices.");
  }
  if (gain.planetary_warfare) {
    multiplier("ground_force", "Ground strength", 100 + prior("planetary_warfare") + agent("battle_coordinator"), gain.planetary_warfare, "Troops and connected surface defences.");
  }
  for (const [kind, specialist, label] of [
    ["warship", "ship_assembly", "Warship build"],
    ["ground_force", "troop_drills", "Troop training"],
  ] as const) {
    const saved = (gain.rapid_assembly ?? 0) + (gain[specialist] ?? 0);
    const support = (gain.unit_reserves ?? 0) + (kind === "ground_force" ? gain.forward_bases ?? 0 : 0);
    if (!saved && !support) continue;
    const unit = rules.unlocks.find(u => u.id === kind);
    if (unit?.kind !== "unit") continue;
    if (saved) {
      const base = unit.ticks - prior("rapid_assembly") - prior(specialist);
      timer(kind, label, Math.max(1, base), Math.max(1, base - saved), "Per unit, including queued orders.");
    }
    if (support) {
      const level = unit.tier;
      const ships = kind === "warship";
      const base = level * unit.support + prior("unit_reserves") + (ships ? 0 : prior("forward_bases"));
      row(kind, `L${level} ${ships ? "shipyard" : "works"} cap`, base, base + support, `Each working site supports ${support} more ${ships ? "warships" : "troops"} at every level.`);
    }
  }
  if (rules.strike && gain.payload_fabrication) {
    const strike = rules.strike;
    timer("warhead", "Warhead build", strike.ticks, Math.max(1, strike.ticks - gain.payload_fabrication), "New orders only.");
    const level = installation("strategic_arsenal")?.tier;
    if (level) row("strategic_arsenal", `L${level} arsenal cap`, level * strike.capacity_per_level,
      (level + 1) * strike.capacity_per_level, `Each arsenal stores ${strike.capacity_per_level} more warheads.`);
  }
  if (rules.strike && frame?.match.strikes !== false && gain.strategic_ordnance && !clearance) {
    if (project.level === installation("strategic_arsenal")?.tier) {
      row("strategic_arsenal", "Salvos", "None", "Cripple", "Unlocks strategic arsenals and crippling salvos.");
    } else {
      row("salvo", "Destruction", "Locked", "Open", "Unlocks destructive salvos.");
    }
  }
  return rows;
}
