/**
 * Dev presets: script the mock into each important UI state so it can be
 * viewed and screenshotted without playing for minutes. Reached with
 * `?state=<name>` or from the dev panel (backtick key).
 */
import type { MockSim } from "./mock";

export interface PresetInfo {
  name: string;
  label: string;
  note: string;
}

export const PRESETS: readonly PresetInfo[] = [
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

export interface PresetResult {
  select: number | null;
  /** Show the end card immediately rather than playing the beat. */
  showEndCard?: boolean;
}

export const PRESET_SEED = 482913;

export function applyPreset(sim: MockSim, name: string, seed = PRESET_SEED): PresetResult {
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
