import { describe, expect, it } from "vitest";
import type { Body, Frame } from "../contract";
import { absolutePosition, indexBodies } from "../../lib/orbit";
import { MockSim } from "./mock";
import { PRESETS, applyPreset } from "./presets";
import * as R from "./rules";

const SEED = 482913;

const home = (f: Frame) => f.bodies.find((b) => b.is_home)!;
const neighbour = (f: Frame) => f.bodies.find((b) => b.orbit.parent === null && b.orbit.radius === 428)!;
const infra = (b: Body, kind: string) => b.infrastructure!.find((i) => i.kind === kind)!;

function invariant(f: Frame) {
  const c = f.compute;
  expect(c.upkeep + c.training + c.agents + c.research + c.free).toBe(c.throughput);
  expect(c.throughput).toBe(Math.min(c.energy, c.capacity));
}

function playOpening(sim: MockSim) {
  const f0 = sim.frame(0);
  const n = neighbour(f0).id;
  expect(sim.command({ type: "survey", target: n }).ok).toBe(true);
  sim.runUntil(() => sim.frame(0).bodies.find((b) => b.id === n)!.intel === "surveyed", 100);
  expect(sim.command({ type: "claim", target: n }).ok).toBe(true);
  sim.runUntil(() => sim.frame(0).bodies.find((b) => b.id === n)!.intel === "owned", 200);
  return n;
}

describe("MockSim: the starting system", () => {
  const sim = new MockSim(SEED);
  const f = sim.frame(0);

  it("has 12-16 bodies including moons, an asteroid belt and outer gas giants", () => {
    expect(f.bodies.length).toBeGreaterThanOrEqual(12);
    expect(f.bodies.length).toBeLessThanOrEqual(16);
    expect(f.bodies.some((b) => b.kind === "moon" && b.orbit.parent !== null)).toBe(true);
    expect(f.bodies.filter((b) => b.kind === "asteroid_cluster").length).toBeGreaterThanOrEqual(2);
    const giants = f.bodies.filter((b) => b.kind === "gas_giant");
    expect(giants.length).toBeGreaterThanOrEqual(1);
    expect(Math.min(...giants.map((g) => g.orbit.radius))).toBeGreaterThan(home(f).orbit.radius);
    expect(Math.max(...f.bodies.filter((b) => b.orbit.parent === null).map((b) => b.orbit.radius))).toBeLessThanOrEqual(1000);
  });

  it("starts on Helios with energy 40, capacity 40, throughput 40 and upkeep 10", () => {
    expect(home(f).name).toBe("Helios");
    expect(home(f).intel).toBe("owned");
    expect(f.compute).toMatchObject({ energy: 40, capacity: 40, throughput: 40, upkeep: 10, training: 0, free: 30, limiter: "balanced" });
    expect(f.model).toEqual({ tier: 1, tier_name: "Foundation", benefits: [], next_benefits: [] });
    invariant(f);
  });

  it("hides everything else: obscured bodies carry no traits but offer a survey", () => {
    for (const b of f.bodies.filter((x) => !x.is_home)) {
      expect(b.intel).toBe("obscured");
      expect(b.traits).toBeNull();
      expect(b.survey).not.toBeNull();
      expect(b.claim).toBeNull();
      expect(b.infrastructure).toBeNull();
    }
  });

  it("offers the Analytical run: 60 throughput, 2 worlds, about 100 ticks", () => {
    const o = f.training_option!;
    expect(o.target_name).toBe("Analytical");
    expect(o.required_throughput).toBe(60);
    expect(o.required_worlds).toBe(2);
    expect(o.required_ticks).toBeGreaterThanOrEqual(90);
    expect(o.required_ticks).toBeLessThanOrEqual(110);
    expect(o.enabled).toBe(false);
    expect(o.blockers.length).toBe(2);
  });

  it("only offers mining, energy and datacenter upgrades", () => {
    const offered = home(f).infrastructure!.filter((i) => i.upgrade).map((i) => i.kind).sort();
    expect(offered).toEqual(["datacenter", "energy_producer", "mining_site"]);
  });

  it("is deterministic per seed", () => {
    expect(new MockSim(SEED).frame(0)).toEqual(new MockSim(SEED).frame(0));
    expect(new MockSim(SEED + 1).frame(0).bodies.map((b) => b.orbit.phase_mdeg)).not.toEqual(f.bodies.map((b) => b.orbit.phase_mdeg));
  });
});

describe("MockSim: the opening, end to end", () => {
  it("surveys in about a quarter of a colony package's time (stage 10) and reveals traits", () => {
    const sim = new MockSim(SEED);
    const f0 = sim.frame(0);
    const n = neighbour(f0);
    const index = indexBodies(f0.bodies);
    const p = absolutePosition(index, home(f0).id, 0);
    const q = absolutePosition(index, n.id, 0);
    const claim = R.claimTicks(Math.hypot(p.x - q.x, p.y - q.y));
    expect(n.survey!.ticks).toBe(Math.max(R.PROBE_FLOOR, Math.round(claim / 4)));
    expect(n.survey!.ticks * 3).toBeLessThan(claim);
    const before = f0.stockpiles.common;
    expect(sim.command({ type: "survey", target: n.id }).ok).toBe(true);
    const f1 = sim.frame(0);
    expect(f1.stockpiles.common).toBe(before - n.survey!.cost.common);
    expect(f1.transits).toHaveLength(1);
    expect(f1.transits[0]).toMatchObject({ kind: "survey", destination: n.id, origin: home(f0).id });
    expect(neighbour(f1).survey!.enabled).toBe(false);
    expect(neighbour(f1).survey!.reason).toBeTruthy();
    sim.step(f1.transits[0]!.arrive_tick - f1.tick);
    const f2 = sim.frame(0);
    expect(neighbour(f2).intel).toBe("surveyed");
    expect(neighbour(f2).traits).not.toBeNull();
    expect(neighbour(f2).claim).not.toBeNull();
    expect(f2.opening!.completed).toContain("survey_a_world");
    expect(f2.opening!.current).toBe("claim_a_world");
    expect(f2.events.map((e) => e.kind)).toEqual(["survey_launched", "survey_arrived"]);
  });

  it("claims a world that arrives connected, its relay online and a mine on its best material (stage 10)", () => {
    const sim = new MockSim(SEED);
    const id = playOpening(sim);
    const f = sim.frame(0);
    const b = f.bodies.find((x) => x.id === id)!;
    expect(b.intel).toBe("owned");
    expect(b.connected).toBe(true);
    expect(b.relay).toEqual({ status: "online", restore_ticks: null });
    expect(b.infrastructure!.map((i) => i.kind).sort()).toEqual(["datacenter", "energy_producer", "mining_site"]);
    expect(infra(b, "mining_site").level).toBe(1);
    expect(b.mining!.find((o) => o.active)!.material).toBe(R.bestMaterial(b.traits!.yields));
    expect(infra(b, "energy_producer").level).toBe(0);
    expect(infra(b, "energy_producer").upgrade).not.toBeNull();
    expect(f.opening!.current).toBe("raise_throughput");
    expect(f.training_option!.owned_worlds).toBe(2);
  });

  it("shows the bottleneck: more capacity does nothing while energy holds throughput", () => {
    const sim = new MockSim(SEED);
    playOpening(sim);
    sim.grant({ common: 1000, volatiles: 500, rare: 100 });
    const h = home(sim.frame(0));
    const opt = infra(h, "datacenter").upgrade!;
    expect(opt.ticks).toBeGreaterThanOrEqual(20);
    expect(opt.ticks).toBeLessThanOrEqual(30);
    expect(sim.command({ type: "upgrade", body: h.id, infra: "datacenter" }).ok).toBe(true);
    const mid = sim.frame(0);
    expect(infra(home(mid), "datacenter").project).toMatchObject({ kind: "upgrade", total_ticks: opt.ticks });
    expect(infra(home(mid), "datacenter").upgrade!.enabled).toBe(false);
    sim.step(opt.ticks);
    const f = sim.frame(0);
    expect(f.compute).toMatchObject({ energy: 40, capacity: 80, throughput: 40, limiter: "energy" });
    invariant(f);
    // fix it
    expect(sim.command({ type: "upgrade", body: h.id, infra: "energy_producer" }).ok).toBe(true);
    sim.runUntil(() => !infra(home(sim.frame(0)), "energy_producer").project, 60);
    const g = sim.frame(0);
    expect(g.compute.throughput).toBe(80);
    expect(g.training_option!.enabled).toBe(true);
    expect(g.opening!.current).toBe("start_training");
  });

  it("trains, stalls when throughput falls short, resumes, and reaches Analytical", () => {
    const sim = new MockSim(SEED);
    applyPreset(sim, "ready", SEED);
    expect(sim.command({ type: "start_training" }).ok).toBe(true);
    let f = sim.frame(0);
    expect(f.training).toMatchObject({ target_name: "Analytical", progress_ticks: 0, stalled: false });
    expect(f.training_option).toBeNull();
    expect(f.compute.training).toBe(60);
    invariant(f);
    sim.step(30);
    const h = home(sim.frame(0));
    sim.setCondition(h.id, "energy_producer", "degraded");
    sim.step(5);
    f = sim.frame(0);
    expect(f.training!.stalled).toBe(true);
    const frozen = f.training!.progress_ticks;
    sim.step(5);
    expect(sim.frame(0).training!.progress_ticks).toBe(frozen);
    invariant(sim.frame(0));
    const repair = infra(home(sim.frame(0)), "energy_producer").repair!;
    expect(repair.enabled).toBe(true);
    expect(sim.command({ type: "repair", body: h.id, infra: "energy_producer" }).ok).toBe(true);
    sim.step(repair.ticks + 1);
    expect(sim.frame(0).training!.stalled).toBe(false);
    sim.runUntil(() => sim.frame(0).model.tier === 2, 200);
    f = sim.frame(0);
    expect(f.model.tier_name).toBe("Analytical");
    expect(f.opening).toMatchObject({ current: null, finished: true });
    expect(f.opening!.completed).toHaveLength(5);
    expect(f.compute.upkeep).toBeGreaterThan(10);
    const kinds = f.events.map((e) => e.kind);
    expect(kinds).toContain("training_stalled");
    expect(kinds).toContain("training_resumed");
    expect(kinds[kinds.length - 1]).toBe("training_completed");
  });

  it("keeps upkeep + training + free == throughput every tick of a full run", () => {
    const sim = new MockSim(SEED);
    applyPreset(sim, "training", SEED);
    for (let i = 0; i < 80; i++) {
      sim.step(1);
      invariant(sim.frame(0));
    }
  });
});

describe("MockSim: commands, events and saves", () => {
  it("refuses what is not allowed, with a reason", () => {
    const sim = new MockSim(SEED);
    expect(sim.command({ type: "start_training" })).toMatchObject({ ok: false });
    expect(sim.command({ type: "claim", target: neighbour(sim.frame(0)).id })).toMatchObject({ ok: false });
    expect(sim.command({ type: "survey", target: 999 })).toMatchObject({ ok: false, code: "unknown_body" });
    const poor = new MockSim(SEED);
    poor.debugState.stockpiles = { common: 0, volatiles: 0, rare: 0 };
    const n = neighbour(poor.frame(0));
    expect(n.survey!.enabled).toBe(false);
    expect(n.survey!.reason).toMatch(/Not enough/);
  });

  it("returns events from an index onward", () => {
    const sim = new MockSim(SEED);
    playOpening(sim);
    const all = sim.frame(0);
    expect(all.events.length).toBeGreaterThanOrEqual(4);
    expect(all.next_event_index).toBe(all.events[all.events.length - 1]!.index + 1);
    expect(sim.frame(all.next_event_index).events).toHaveLength(0);
    expect(sim.frame(2).events[0]!.index).toBe(2);
  });

  it("round-trips through save and load", () => {
    const a = new MockSim(SEED);
    playOpening(a);
    const snap = a.save();
    const b = new MockSim(1);
    b.load(snap);
    expect(b.frame(0)).toEqual(a.frame(0));
    a.step(25);
    b.step(25);
    expect(b.frame(0)).toEqual(a.frame(0));
    expect(() => b.load("not json")).toThrow();
    expect(() => b.load("{}")).toThrow();
  });
});

describe("dev presets", () => {
  it("every preset applies and lands in its state", () => {
    const sim = new MockSim(SEED);
    for (const p of PRESETS) {
      expect(() => applyPreset(sim, p.name)).not.toThrow();
      const f = sim.frame(0);
      invariant(f);
      switch (p.name) {
        case "probe":
          expect(f.transits[0]?.kind).toBe("survey");
          break;
        case "claiming":
          expect(f.transits[0]?.kind).toBe("claim");
          break;
        case "upgrading":
          expect(infra(home(f), "datacenter").project).not.toBeNull();
          break;
        case "bottleneck":
          expect(f.compute.limiter).toBe("energy");
          break;
        case "ready":
          expect(f.training_option!.enabled).toBe(true);
          break;
        case "training":
          expect(f.training!.stalled).toBe(false);
          break;
        case "stalled":
          expect(f.training!.stalled).toBe(true);
          break;
        case "endcard":
          expect(f.opening!.finished).toBe(true);
          break;
      }
    }
  });
});
