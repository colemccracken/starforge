import { describe, expect, it } from "vitest";
import type { Frame } from "../sim/contract";
import { newGame } from "../test/engine";
import { costBlocked, findAction, largestPreviewRail, payment, previewAction } from "./previewMath";

/** The opening on the real engine at one of its first steps, or left alone until wear degrades the datacenter. */
function opening(at: "start" | "probe" | "surveyed" | "colony" | "upgrading" | "bottleneck" | "damaged"): Frame {
  const game = newGame("opening");
  if (["colony", "upgrading", "bottleneck"].includes(at)) {
    game.survey(4);
    game.claim(4);
  }
  if (at === "damaged") {
    const degraded = (f: Frame) => game.home(f).infrastructure!.find((i) => i.kind === "datacenter")!.condition !== "operational";
    return game.until(degraded, 3000, "a degraded datacenter", 10);
  }
  if (at === "probe") {
    game.order({ type: "survey", target: 4 });
    return game.step(2);
  }
  if (at === "surveyed") game.survey(4);
  if (at === "upgrading") {
    game.order({ type: "upgrade", body: 4, infra: "datacenter" });
    return game.step(3);
  }
  // capacity raised first: energy limits
  if (at === "bottleneck") game.upgrade(4, "datacenter");
  return game.frame();
}

function fixture(at: Parameters<typeof opening>[0] = "start") {
  const frame = opening(at);
  const home = frame.bodies.find(b => b.id === 4 && b.owner === "you") ?? frame.bodies.find(b => b.is_home)!;
  return { frame, home };
}

describe("action previews", () => {
  it.each([
    ["energy_producer", "energy", "capacity", 60],
    ["datacenter", "capacity", "energy", 30],
  ] as const)("shows the idle rail for %s at balance", (kind, raised, limiter, gain) => {
    const { frame, home } = fixture("colony");
    const p = previewAction(frame, findAction(frame, home.id, kind)!);
    expect(p.change).toMatchObject({ [raised]: gain, [limiter]: 0, throughput: 0 });
    expect(p.compute).toMatchObject({ [raised]: 40 + gain, [limiter]: 40, throughput: 40, limiter, free: 30 });
    expect(p.verdict).toContain(`${gain} idle ${raised}`);
    expect(p.newlyMeetsThroughput).toBe(false);
  });

  it("counts Orbital Mesh on both sides of the throughput preview", () => {
    const { frame, home } = fixture("colony");
    const orbital = home.infrastructure!.find(i => i.kind === "datacenter")!;
    orbital.kind = "compute_platform";
    orbital.effect = { stat: "capacity", current: 0, next: 102, paired_gain: 60 };
    const p = previewAction(frame, findAction(frame, home.id, orbital.kind)!);
    expect(p.change).toEqual({ energy: 60, capacity: 102, throughput: 60 });
    expect(p.compute.limiter).toBe("energy");
    home.connected = false;
    expect(previewAction(frame, findAction(frame, home.id, orbital.kind)!).change.throughput).toBe(0);
  });

  it("uses free throughput to test the threshold, even with another unmet requirement", () => {
    const { frame, home } = fixture("bottleneck");
    const action = findAction(frame, home.id, "energy_producer")!;
    const opt = frame.training_option!;
    opt.owned_worlds = 1;
    opt.required_throughput = 60;
    const p = previewAction(frame, action);
    expect(p.compute).toEqual({ energy: 100, capacity: 70, throughput: 70, free: 60, limiter: "capacity" });
    expect(p.change.throughput).toBe(30);
    expect(p.newlyMeetsThroughput).toBe(true);
    expect(p.verdict).toContain("Enough throughput for Analytical.");
    opt.required_throughput = 61;
    expect(previewAction(frame, action).newlyMeetsThroughput).toBe(false);
    opt.required_throughput = frame.compute.free;
    expect(previewAction(frame, action).newlyMeetsThroughput).toBe(false);
  });

  it("reserves room for the longest offered rail before hover, including cost-blocked upgrades", () => {
    const { frame, home } = fixture();
    const dc = home.infrastructure!.find(i => i.kind === "datacenter")!;
    dc.effect!.next = 120;
    dc.upgrade!.enabled = false;
    dc.upgrade!.reason = "Not enough volatiles.";
    expect(largestPreviewRail(frame)).toBe(120);
    dc.project = { kind: "upgrade", remaining_ticks: 1, total_ticks: 2 };
    expect(largestPreviewRail(frame)).toBe(80);
  });

  it("grows throughput only to the shorter rail when an upgrade overtakes it", () => {
    const { frame, home } = fixture("bottleneck");
    frame.compute.capacity = 65;
    const p = previewAction(frame, findAction(frame, home.id, "energy_producer")!);
    expect(p.compute).toMatchObject({ energy: 100, throughput: 65, free: 55, limiter: "capacity" });
    expect(p.change.throughput).toBe(25);
  });

  it.each(["common", "volatiles", "rare"] as const)("adds a mine's %s delta to empire income", material => {
    const { frame, home } = fixture();
    const mine = home.infrastructure!.find(i => i.kind === "mining_site")!;
    mine.upgrade!.enabled = true;
    mine.upgrade!.reason = null;
    mine.effect = { stat: material, current: 3, next: 8 };
    frame.income[material] = 11;
    const p = previewAction(frame, findAction(frame, home.id, mine.kind)!);
    expect(p.income).toEqual({ material, now: 11, after: 16, change: 5 });
    expect(p.change).toEqual({ energy: 0, capacity: 0, throughput: 0 });
    expect(p.verdict).toContain("11 → 16 a second.");
  });

  it("keeps local output off the empire rails", () => {
    const { frame, home } = fixture();
    home.connected = false;
    expect(previewAction(frame, findAction(frame, home.id, "datacenter")!).change.capacity).toBe(0);
  });

  it("projects a claim's world count on arrival, also when no training is offered", () => {
    const { frame } = fixture("surveyed");
    const target = frame.bodies.find(b => b.claim)!;
    const claim = findAction(frame, target.id, "claim")!;
    const p = previewAction(frame, claim);
    expect(p.worlds).toEqual({ now: 1, after: 2, required: 2 });
    expect(p.change.throughput).toBe(0);
    frame.training_option = null;
    expect(previewAction(frame, claim).worlds).toEqual({ now: 1, after: 2, required: null });
  });

  it("charges a survey and leaves worlds and output alone", () => {
    const { frame } = fixture();
    const target = frame.bodies.find(b => b.survey)!;
    const survey = findAction(frame, target.id, "survey")!;
    const p = previewAction(frame, survey);
    expect(p.worlds).toBeNull();
    expect(p.income).toBeNull();
    expect(p.change).toEqual({ energy: 0, capacity: 0, throughput: 0 });
    expect(p.payment.after.common).toBe(frame.stockpiles.common - survey.option.cost.common);
    expect(p.verdict).toContain("Traits revealed");
    target.intel = "surveyed";
    expect(previewAction(frame, survey).verdict).toContain("Defences updated");
  });

  it("uses the repair option and never treats an upgrade's next level as restored output", () => {
    const { frame, home } = fixture("damaged");
    const dc = home.infrastructure!.find(i => i.kind === "datacenter")!;
    expect(dc.effect!.next).toBeGreaterThan(dc.effect!.current);
    const repair = findAction(frame, home.id, dc.kind)!;
    expect(repair.kind).toBe("repair");
    frame.stockpiles.common = dc.repair!.cost.common - 11;
    frame.income.common = 2;
    const p = previewAction(frame, repair);
    expect(p.change).toEqual({ energy: 0, capacity: 0, throughput: 0 });
    expect(p.cost).toEqual(dc.repair!.cost);
    expect(p.income).toBeNull();
    expect(p.verdict).toBe("Affordable in 6 s.");
  });

  it("resolves only options that still have buttons", () => {
    const { frame, home } = fixture("upgrading");
    expect(findAction(frame, home.id, "datacenter")).toBeNull();
    expect(findAction(frame, home.id, "survey")).toBeNull();
    expect(findAction(frame, home.id, "unknown")).toBeNull();
    const probe = fixture("probe").frame;
    expect(findAction(probe, probe.transits[0]!.destination, "survey")).toBeNull();
  });
});

describe("payment at current income", () => {
  const stock = { common: 5, volatiles: 11, rare: 9 };
  const income = { common: 3, volatiles: 4, rare: 0 };
  const cost = { common: 39, volatiles: 16, rare: 9 };

  it("keeps signed balances, rounds waits up and uses the slowest shortfall", () => {
    expect(payment(stock, income, cost)).toEqual({
      after: { common: -34, volatiles: -5, rare: 0 },
      waits: { common: 12, volatiles: 2, rare: 0 },
      wait: 12,
    });
    expect(payment({ ...stock, common: 8 }, income, cost).wait).toBe(11);
    expect(payment(cost, income, cost).wait).toBe(0);
    expect(stock.common).toBe(5);
  });

  it.each([0, -1])("returns no finite wait when a missing material's net income is %i", rare => {
    const p = payment(stock, { ...income, rare }, { ...cost, rare: 10 });
    expect(p.waits).toEqual({ common: 12, volatiles: 2, rare: null });
    expect(p.wait).toBeNull();
  });

  it("only supplements the shortage reasons reported by the sims", () => {
    const { frame } = fixture("surveyed");
    const claim = frame.bodies.find(b => b.claim)!.claim!;
    for (const reason of ["Not enough common materials (have 2, need 10)", "Not enough volatiles: 0 of 8."]) {
      expect(costBlocked({ ...claim, enabled: false, reason })).toBe(true);
    }
    expect(costBlocked({ ...claim, enabled: false, reason: "A hostile remnant holds this world." })).toBe(false);
  });
});
