/**
 * MockSim: a believable TypeScript stand-in for the Rust simulation. It
 * conforms to contract.ts exactly and follows the same shape of rules
 * (orbits, travel, costs, per-family projects, the energy/capacity coupling,
 * training with stalls, the opening tracker and events) so the UI can be
 * built, tuned and screenshotted before the wasm module exists.
 */
import type {
  Body,
  BodyKind,
  Command,
  Compute,
  Condition,
  ExpeditionOption,
  EventKind,
  EventTone,
  Frame,
  GameEvent,
  Infra,
  InfraEffect,
  InfraKind,
  Intel,
  Opening,
  OpeningStep,
  Orbit,
  ProjectOption,
  Resources,
  TrainingOption,
  TrainingRun,
  Traits,
  Transit,
} from "../contract";
import { SimError, type CommandResult, type SimClient } from "../client";
import { absolutePosition, indexBodies } from "../../lib/orbit";
import { generateSystem } from "./system";
import * as R from "./rules";

interface MInfra {
  kind: InfraKind;
  level: number;
  max_level: number;
  condition: Condition | null;
  wear: number;
  project: { kind: "upgrade" | "repair"; remaining: number; total: number } | null;
}

interface MBody {
  id: number;
  name: string;
  kind: BodyKind;
  orbit: Orbit;
  traits: Traits;
  is_home: boolean;
  intel: Intel;
  connected: boolean;
  infra: MInfra[];
}

interface MTraining {
  target_tier: number;
  progress: number;
  stalled: boolean;
}

export interface MockState {
  version: 1;
  seed: number;
  tick: number;
  tier: number;
  stockpiles: Resources;
  bodies: MBody[];
  transits: Transit[];
  next_transit: number;
  events: GameEvent[];
  next_event: number;
  training: MTraining | null;
  opening_completed: OpeningStep[];
}

const STEPS: readonly OpeningStep[] = [
  "survey_a_world",
  "claim_a_world",
  "raise_throughput",
  "start_training",
  "complete_training",
];

const MAX_EVENTS = 240;

const zero = (): Resources => ({ common: 0, volatiles: 0, rare: 0 });

const MATERIAL_WORD: Record<keyof Resources, string> = {
  common: "common materials",
  volatiles: "volatiles",
  rare: "rare materials",
};

function shortfall(have: Resources, cost: Resources): string | null {
  for (const k of ["common", "volatiles", "rare"] as const) {
    if (have[k] < cost[k]) return `Not enough ${MATERIAL_WORD[k]}: ${Math.floor(have[k])} of ${cost[k]}.`;
  }
  return null;
}

function infra(kind: InfraKind, level: number): MInfra {
  const buildable = R.BUILDABLE.includes(kind);
  return {
    kind,
    level,
    max_level: buildable ? R.MAX_LEVEL : 3,
    condition: level > 0 ? "operational" : null,
    wear: 0,
    project: null,
  };
}

const INFRA_NAMES: Record<InfraKind, string> = {
  command_nexus: "Command nexus",
  mining_site: "Mining site",
  energy_producer: "Energy producer",
  datacenter: "Datacenter",
  relay_uplink: "Relay uplink",
  shipyard_ring: "Shipyard ring",
  military_works: "Military works",
  ground_defense_site: "Ground defences",
};

export class MockSim implements SimClient {
  readonly kind = "mock" as const;
  private s: MockState;

  constructor(seed = 1) {
    this.s = MockSim.initialState(seed);
  }

  static initialState(seed: number): MockState {
    const gen = generateSystem(seed);
    const bodies: MBody[] = gen.map((g) => ({
      ...g,
      intel: g.is_home ? "owned" : "obscured",
      connected: g.is_home,
      infra: g.is_home
        ? [
            infra("command_nexus", 1),
            infra("mining_site", 1),
            infra("energy_producer", 1),
            infra("datacenter", 1),
            infra("relay_uplink", 1),
            infra("ground_defense_site", 1),
          ]
        : [],
    }));
    return {
      version: 1,
      seed,
      tick: 0,
      tier: 1,
      stockpiles: { ...R.START_STOCKPILES },
      bodies,
      transits: [],
      next_transit: 1,
      events: [],
      next_event: 0,
      training: null,
      opening_completed: [],
    };
  }

  // ---------------------------------------------------------------- SimClient

  newGame(seed: number): void {
    this.s = MockSim.initialState(seed);
  }

  load(snapshot: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(snapshot);
    } catch {
      throw new SimError("bad_snapshot", "Snapshot is not valid JSON.");
    }
    const st = parsed as Partial<MockState>;
    if (!st || st.version !== 1 || !Array.isArray(st.bodies)) {
      throw new SimError("bad_snapshot", "Snapshot is not a mock save.");
    }
    this.s = st as MockState;
  }

  save(): string {
    return JSON.stringify(this.s);
  }

  step(ticks: number): number {
    const n = Math.max(1, Math.floor(ticks));
    for (let i = 0; i < n; i++) this.tick();
    return this.s.tick;
  }

  frame(eventsFrom: number): Frame {
    const s = this.s;
    const compute = this.compute();
    const training = this.trainingRun(compute);
    const option = this.trainingOption(compute);
    return {
      tick: s.tick,
      seed: s.seed,
      model: { tier: s.tier, tier_name: R.TIER_NAMES[s.tier] ?? `Tier ${s.tier}` },
      stockpiles: { ...s.stockpiles },
      income: this.income(),
      compute,
      training,
      training_option: option,
      bodies: s.bodies.map((b) => this.bodyView(b)),
      transits: s.transits.map((t) => ({ ...t })),
      events: s.events.filter((e) => e.index >= eventsFrom).map((e) => ({ ...e })),
      next_event_index: s.next_event,
      opening: this.opening(),
      match: { mode: "opening", winning_tier: 2, outcome: null },
      rival: null,
    };
  }

  command(command: Command): CommandResult {
    const fail = (code: string, message: string): CommandResult => ({ ok: false, code, message });
    const s = this.s;
    switch (command.type) {
      case "survey": {
        const b = this.body(command.target);
        if (!b) return fail("unknown_body", "No such body.");
        const opt = this.surveyOption(b);
        if (!opt) return fail("not_available", `${b.name} cannot be surveyed.`);
        if (!opt.enabled) return fail("not_available", opt.reason ?? "Not available.");
        this.pay(opt.cost);
        this.launch("survey", opt.origin, b.id, opt.ticks);
        this.emit("survey_launched", "info", b.id, null, `Probe launched toward ${b.name}.`);
        break;
      }
      case "claim": {
        const b = this.body(command.target);
        if (!b) return fail("unknown_body", "No such body.");
        const opt = this.claimOption(b);
        if (!opt) return fail("not_available", `${b.name} cannot be claimed.`);
        if (!opt.enabled) return fail("not_available", opt.reason ?? "Not available.");
        this.pay(opt.cost);
        this.launch("claim", opt.origin, b.id, opt.ticks);
        this.emit("claim_launched", "info", b.id, null, `Colony package launched toward ${b.name}.`);
        break;
      }
      case "upgrade": {
        const b = this.body(command.body);
        const f = b?.infra.find((i) => i.kind === command.infra);
        if (!b || !f || b.intel !== "owned") return fail("unknown_body", "Nothing to upgrade there.");
        const opt = this.upgradeOption(b, f);
        if (!opt) return fail("not_available", "That cannot be upgraded.");
        if (!opt.enabled) return fail("not_available", opt.reason ?? "Not available.");
        this.pay(opt.cost);
        f.project = { kind: "upgrade", remaining: opt.ticks, total: opt.ticks };
        const verb = f.level === 0 ? "Construction" : "Upgrade";
        this.emit("project_started", "info", b.id, f.kind, `${verb} of ${INFRA_NAMES[f.kind].toLowerCase()} started on ${b.name}.`);
        break;
      }
      case "repair": {
        const b = this.body(command.body);
        const f = b?.infra.find((i) => i.kind === command.infra);
        if (!b || !f || b.intel !== "owned") return fail("unknown_body", "Nothing to repair there.");
        const opt = this.repairOption(b, f);
        if (!opt) return fail("not_available", "Nothing to repair.");
        if (!opt.enabled) return fail("not_available", opt.reason ?? "Not available.");
        this.pay(opt.cost);
        f.project = { kind: "repair", remaining: opt.ticks, total: opt.ticks };
        this.emit("project_started", "info", b.id, f.kind, `Repair of ${INFRA_NAMES[f.kind].toLowerCase()} started on ${b.name}.`);
        break;
      }
      case "start_training": {
        const opt = this.trainingOption(this.compute());
        if (!opt) return fail("not_available", "No training run is available.");
        if (!opt.enabled) return fail("not_available", opt.blockers[0] ?? "Not ready.");
        s.training = { target_tier: opt.target_tier, progress: 0, stalled: false };
        this.emit("training_started", "info", null, null, `Training run toward ${opt.target_name} begun.`);
        break;
      }
      default:
        return fail("unknown_command", "Unknown command.");
    }
    this.advanceOpening();
    return { ok: true };
  }

  // ------------------------------------------------------------ debug hooks

  /** Direct state access for dev presets and tests. Not part of SimClient. */
  get debugState(): MockState {
    return this.s;
  }

  grant(r: Partial<Resources>): void {
    this.s.stockpiles.common += r.common ?? 0;
    this.s.stockpiles.volatiles += r.volatiles ?? 0;
    this.s.stockpiles.rare += r.rare ?? 0;
  }

  /** Step until `pred` holds or `max` ticks pass. Returns ticks stepped. */
  runUntil(pred: () => boolean, max = 1000): number {
    let n = 0;
    while (!pred() && n < max) {
      this.tick();
      n++;
    }
    return n;
  }

  setCondition(bodyId: number, kind: InfraKind, condition: Condition): void {
    const f = this.body(bodyId)?.infra.find((i) => i.kind === kind);
    if (!f || f.level === 0) return;
    f.condition = condition;
    f.wear = condition === "operational" ? 0 : condition === "degraded" ? R.WEAR_DEGRADED : R.WEAR_OFFLINE;
    const tone: EventTone = condition === "operational" ? "good" : condition === "degraded" ? "warn" : "bad";
    this.emit("condition_changed", tone, bodyId, kind, this.conditionText(this.body(bodyId)!, f));
    this.updateTrainingStall();
  }

  setTrainingProgress(progress: number): void {
    if (this.s.training) this.s.training.progress = progress;
  }

  // --------------------------------------------------------------- the tick

  private tick(): void {
    const s = this.s;
    s.tick += 1;

    // Arrivals
    const arriving = s.transits.filter((t) => t.arrive_tick <= s.tick);
    s.transits = s.transits.filter((t) => t.arrive_tick > s.tick);
    for (const t of arriving) this.arrive(t);

    // Projects and wear
    for (const b of s.bodies) {
      if (b.intel !== "owned") continue;
      for (const f of b.infra) {
        if (f.project) {
          f.project.remaining -= 1;
          if (f.project.remaining <= 0) {
            const kind = f.project.kind;
            f.project = null;
            if (kind === "upgrade") {
              f.level += 1;
              if (f.condition === null) f.condition = "operational";
              this.emit(
                "project_completed",
                "good",
                b.id,
                f.kind,
                f.level === 1
                  ? `${INFRA_NAMES[f.kind]} built on ${b.name}.`
                  : `${INFRA_NAMES[f.kind]} on ${b.name} raised to level ${f.level}.`,
              );
            } else {
              f.condition = "operational";
              f.wear = 0;
              this.emit("project_completed", "good", b.id, f.kind, `${INFRA_NAMES[f.kind]} on ${b.name} repaired.`);
            }
          }
          continue; // no wear while work is under way
        }
        if (f.level > 0 && f.condition !== "offline") {
          f.wear += R.wearPerTick(f.kind, f.level, b.traits.hazard);
          const next: Condition = f.wear >= R.WEAR_OFFLINE ? "offline" : f.wear >= R.WEAR_DEGRADED ? "degraded" : "operational";
          if (next !== f.condition) {
            f.condition = next;
            this.emit("condition_changed", next === "offline" ? "bad" : "warn", b.id, f.kind, this.conditionText(b, f));
          }
        }
      }
    }

    // Stockpiles
    const inc = this.income();
    s.stockpiles.common += inc.common;
    s.stockpiles.volatiles += inc.volatiles;
    s.stockpiles.rare += inc.rare;

    // Training
    if (s.training) {
      this.updateTrainingStall();
      if (s.training && !s.training.stalled) {
        s.training.progress += 1;
        const spec = R.TRAINING[s.training.target_tier]!;
        if (s.training.progress >= spec.required_ticks) {
          s.tier = s.training.target_tier;
          const name = R.TIER_NAMES[s.tier] ?? `Tier ${s.tier}`;
          s.training = null;
          this.emit("training_completed", "good", null, null, `The sovereign model is now ${name}.`);
        }
      }
    }

    this.advanceOpening();
  }

  private updateTrainingStall(): void {
    const s = this.s;
    if (!s.training) return;
    const spec = R.TRAINING[s.training.target_tier]!;
    const c = this.computeBase();
    const available = c.throughput - c.upkeep;
    const stalled = available < spec.required_throughput;
    if (stalled !== s.training.stalled) {
      s.training.stalled = stalled;
      if (stalled) {
        this.emit("training_stalled", "bad", null, null, `Training stalled: throughput ${c.throughput}, needs ${spec.required_throughput + c.upkeep}.`);
      } else {
        this.emit("training_resumed", "good", null, null, "Training resumed.");
      }
    }
  }

  private arrive(t: Transit): void {
    const b = this.body(t.destination);
    if (!b) return;
    if (t.kind === "survey") {
      if (b.intel === "obscured") b.intel = "surveyed";
      this.emit("survey_arrived", "good", b.id, null, `Probe arrived at ${b.name}.`);
      return;
    }
    if (b.intel === "owned") return;
    if (b.traits.remnant) {
      this.emit("claim_failed", "bad", b.id, null, `Colony package lost at ${b.name}: a hostile remnant holds it.`);
      return;
    }
    b.intel = "owned";
    b.connected = true;
    b.infra = [
      infra("command_nexus", 1),
      infra("mining_site", 1),
      infra("energy_producer", 0),
      infra("datacenter", 0),
      infra("relay_uplink", 1),
    ];
    this.emit("claim_arrived", "good", b.id, null, `${b.name} claimed. Relay link established.`);
  }

  // ------------------------------------------------------------- derivation

  private body(id: number): MBody | undefined {
    return this.s.bodies.find((b) => b.id === id);
  }

  private owned(): MBody[] {
    return this.s.bodies.filter((b) => b.intel === "owned" && b.connected);
  }

  private bodyOutput(b: MBody): { energy: number; capacity: number; income: Resources } {
    let energy = 0;
    let capacity = 0;
    const income = zero();
    for (const f of b.infra) {
      if (f.level === 0) continue;
      const k = R.conditionFactor(f.condition);
      if (f.kind === "energy_producer") energy += Math.floor(f.level * R.energyPerLevel(b.traits.energy_potential) * k);
      if (f.kind === "datacenter") capacity += Math.floor(f.level * R.capacityPerLevel(b.traits.build_capacity) * k);
      if (f.kind === "mining_site") {
        income[R.mineStat(b.kind)] += Math.floor(f.level * R.minePerLevel(b.kind, b.traits.richness) * k);
      }
      if (f.kind === "command_nexus") income.volatiles += Math.floor((b.is_home ? 2 : 1) * k);
    }
    return { energy, capacity, income };
  }

  private income(): Resources {
    const total = zero();
    for (const b of this.owned()) {
      const o = this.bodyOutput(b);
      total.common += o.income.common;
      total.volatiles += o.income.volatiles;
      total.rare += o.income.rare;
    }
    return total;
  }

  private computeBase(): { energy: number; capacity: number; throughput: number; upkeep: number } {
    let energy = 0;
    let capacity = 0;
    for (const b of this.owned()) {
      const o = this.bodyOutput(b);
      energy += o.energy;
      capacity += o.capacity;
    }
    const throughput = Math.min(energy, capacity);
    const upkeep = Math.min(R.UPKEEP_BY_TIER[this.s.tier] ?? 10, throughput);
    return { energy, capacity, throughput, upkeep };
  }

  private compute(): Compute {
    const c = this.computeBase();
    let training = 0;
    if (this.s.training) {
      const spec = R.TRAINING[this.s.training.target_tier]!;
      training = Math.max(0, Math.min(spec.required_throughput, c.throughput - c.upkeep));
    }
    const limiter = c.energy < c.capacity ? "energy" : c.capacity < c.energy ? "capacity" : "balanced";
    return {
      energy: c.energy,
      capacity: c.capacity,
      throughput: c.throughput,
      limiter,
      upkeep: c.upkeep,
      training,
      free: c.throughput - c.upkeep - training,
    };
  }

  private trainingRun(compute: Compute): TrainingRun | null {
    const t = this.s.training;
    if (!t) return null;
    const spec = R.TRAINING[t.target_tier]!;
    return {
      target_tier: t.target_tier,
      target_name: R.TIER_NAMES[t.target_tier] ?? `Tier ${t.target_tier}`,
      progress_ticks: t.progress,
      required_ticks: spec.required_ticks,
      required_throughput: spec.required_throughput,
      stalled: compute.throughput - compute.upkeep < spec.required_throughput,
    };
  }

  private trainingOption(compute: Compute): TrainingOption | null {
    if (this.s.training) return null;
    const target = this.s.tier + 1;
    const spec = R.TRAINING[target];
    if (!spec) return null;
    const owned = this.owned().length;
    const available = compute.free;
    const blockers: string[] = [];
    if (owned < spec.required_worlds) blockers.push(`Hold ${spec.required_worlds} connected worlds; you hold ${owned}.`);
    if (available < spec.required_throughput) {
      blockers.push(`Needs ${spec.required_throughput} free throughput; ${available} available.`);
    }
    return {
      target_tier: target,
      target_name: R.TIER_NAMES[target] ?? `Tier ${target}`,
      required_throughput: spec.required_throughput,
      available_throughput: available,
      required_ticks: spec.required_ticks,
      required_worlds: spec.required_worlds,
      owned_worlds: owned,
      enabled: blockers.length === 0,
      blockers,
    };
  }

  private distanceTicks(from: MBody, to: MBody, kind: "survey" | "claim"): number {
    const idx = indexBodies(this.s.bodies as unknown as Body[]);
    const a = absolutePosition(idx, from.id, this.s.tick);
    const b = absolutePosition(idx, to.id, this.s.tick);
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    return kind === "survey" ? R.surveyTicks(d) : R.claimTicks(d);
  }

  private bestOrigin(to: MBody, kind: "survey" | "claim"): { origin: number; ticks: number } {
    let best = { origin: -1, ticks: Infinity };
    for (const o of this.owned()) {
      const t = this.distanceTicks(o, to, kind);
      if (t < best.ticks) best = { origin: o.id, ticks: t };
    }
    return best;
  }

  private surveyOption(b: MBody): ExpeditionOption | null {
    if (b.intel !== "obscured") return null;
    const { origin, ticks } = this.bestOrigin(b, "survey");
    if (origin < 0) return null;
    const cost = { ...R.SURVEY_COST };
    let reason: string | null = null;
    if (this.s.transits.some((t) => t.kind === "survey" && t.destination === b.id)) reason = "A probe is already on its way.";
    else reason = shortfall(this.s.stockpiles, cost);
    return { cost, ticks, origin, enabled: reason === null, reason, window: null };
  }

  private claimOption(b: MBody): ExpeditionOption | null {
    if (b.intel !== "surveyed") return null;
    const { origin, ticks } = this.bestOrigin(b, "claim");
    if (origin < 0) return null;
    const cost = { ...R.CLAIM_COST };
    let reason: string | null = null;
    if (b.traits.remnant) reason = "A hostile remnant holds this world. It cannot be claimed yet.";
    else if (this.s.transits.some((t) => t.kind === "claim" && t.destination === b.id)) reason = "A colony package is already on its way.";
    else reason = shortfall(this.s.stockpiles, cost);
    return { cost, ticks, origin, enabled: reason === null, reason, window: null };
  }

  private upgradeOption(b: MBody, f: MInfra): ProjectOption | null {
    if (!R.BUILDABLE.includes(f.kind) || f.level >= f.max_level) return null;
    const target = f.level + 1;
    const cost = R.upgradeCost(f.kind, target);
    const ticks = R.upgradeTicks(target, b.traits.build_capacity, b.traits.hazard);
    let reason: string | null = null;
    if (f.project) reason = f.project.kind === "repair" ? "Repairs under way." : "Already under way.";
    else if (f.condition === "degraded" || f.condition === "offline") reason = "Repair it before upgrading.";
    else reason = shortfall(this.s.stockpiles, cost);
    return { cost, ticks, enabled: reason === null, reason };
  }

  private repairOption(b: MBody, f: MInfra): ProjectOption | null {
    if (f.condition !== "degraded" && f.condition !== "offline") return null;
    const cost = R.repairCost(f.level);
    const ticks = R.repairTicks(f.level, b.traits.build_capacity, b.traits.hazard);
    let reason: string | null = null;
    if (f.project) reason = "Work already under way.";
    else reason = shortfall(this.s.stockpiles, cost);
    return { cost, ticks, enabled: reason === null, reason };
  }

  private effect(b: MBody, f: MInfra): InfraEffect | null {
    const k = R.conditionFactor(f.condition);
    const nextLevel = Math.min(f.max_level, f.level + 1);
    const atMax = f.level >= f.max_level || !R.BUILDABLE.includes(f.kind);
    switch (f.kind) {
      case "energy_producer": {
        const per = R.energyPerLevel(b.traits.energy_potential);
        return { stat: "energy", current: Math.floor(f.level * per * k), next: atMax ? Math.floor(f.level * per * k) : nextLevel * per };
      }
      case "datacenter": {
        const per = R.capacityPerLevel(b.traits.build_capacity);
        return { stat: "capacity", current: Math.floor(f.level * per * k), next: atMax ? Math.floor(f.level * per * k) : nextLevel * per };
      }
      case "mining_site": {
        const per = R.minePerLevel(b.kind, b.traits.richness);
        const cur = Math.floor(f.level * per * k);
        return { stat: R.mineStat(b.kind), current: cur, next: atMax ? cur : nextLevel * per };
      }
      case "command_nexus": {
        const v = Math.floor((b.is_home ? 2 : 1) * k);
        return { stat: "volatiles", current: v, next: v };
      }
      default:
        return null;
    }
  }

  private bodyView(b: MBody): Body {
    const owned = b.intel === "owned";
    return {
      id: b.id,
      name: b.name,
      kind: b.kind,
      orbit: { ...b.orbit },
      intel: b.intel,
      is_home: b.is_home,
      owner: owned ? "you" : null,
      in_sensor_range: owned,
      sensor_radius: null,
      site: null,
      relay: owned ? { status: "online", restore_ticks: null } : null,
      garrison: null,
      pacify: null,
      raid: null,
      assault: null,
      traits: b.intel === "obscured" ? null : { ...b.traits },
      connected: owned ? b.connected : null,
      output: owned ? this.bodyOutput(b) : null,
      infrastructure: owned
        ? b.infra
            .filter((f) => f.level > 0 || R.BUILDABLE.includes(f.kind))
            .map(
              (f): Infra => ({
                kind: f.kind,
                level: f.level,
                max_level: f.max_level,
                condition: f.level > 0 ? f.condition : null,
                effect: this.effect(b, f),
                upgrade: this.upgradeOption(b, f),
                repair: this.repairOption(b, f),
                project: f.project ? { kind: f.project.kind, remaining_ticks: f.project.remaining, total_ticks: f.project.total } : null,
              }),
            )
        : null,
      survey: this.surveyOption(b),
      claim: this.claimOption(b),
    };
  }

  private opening(): Opening {
    const done = this.s.opening_completed;
    const current = STEPS.find((st) => !done.includes(st)) ?? null;
    return { current, completed: [...done], finished: this.s.tier >= 2 };
  }

  private stepSatisfied(step: OpeningStep): boolean {
    const s = this.s;
    switch (step) {
      case "survey_a_world":
        return s.bodies.some((b) => !b.is_home && b.intel !== "obscured");
      case "claim_a_world":
        return s.bodies.filter((b) => b.intel === "owned").length >= 2;
      case "raise_throughput": {
        if (s.training || s.tier >= 2) return true;
        const opt = this.trainingOption(this.compute());
        return !!opt && opt.available_throughput >= opt.required_throughput;
      }
      case "start_training":
        return !!s.training || s.tier >= 2;
      case "complete_training":
        return s.tier >= 2;
    }
  }

  private advanceOpening(): void {
    const done = this.s.opening_completed;
    for (const step of STEPS) {
      if (done.includes(step)) continue;
      if (!this.stepSatisfied(step)) break;
      done.push(step);
    }
  }

  // ---------------------------------------------------------------- effects

  private pay(cost: Resources): void {
    this.s.stockpiles.common -= cost.common;
    this.s.stockpiles.volatiles -= cost.volatiles;
    this.s.stockpiles.rare -= cost.rare;
  }

  private launch(kind: "survey" | "claim", origin: number, destination: number, ticks: number): void {
    this.s.transits.push({
      id: this.s.next_transit++,
      kind,
      owner: "you",
      origin,
      destination,
      depart_tick: this.s.tick,
      arrive_tick: this.s.tick + ticks,
    });
  }

  private conditionText(b: MBody, f: MInfra): string {
    const name = INFRA_NAMES[f.kind];
    if (f.condition === "offline") return `${name} on ${b.name} is offline.`;
    if (f.condition === "degraded") return `${name} on ${b.name} is degraded: output halved.`;
    return `${name} on ${b.name} is operational.`;
  }

  private emit(kind: EventKind, tone: EventTone, body: number | null, infraKind: InfraKind | null, text: string): void {
    const s = this.s;
    s.events.push({ index: s.next_event++, tick: s.tick, kind, tone, body, infra: infraKind, actor: null, text });
    if (s.events.length > MAX_EVENTS) s.events.splice(0, s.events.length - MAX_EVENTS);
  }
}
