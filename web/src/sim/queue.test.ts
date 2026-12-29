import { describe, expect, it } from "vitest";
import { technologyTree } from "../lib/technology";
import { fromSave } from "../test/engine";
import { fixtureGame } from "../test/fixtures";
import type { Frame, QueuedOrder } from "./contract";

const economy = { type: "research", track: "economy", technology: "economy_1" } as const;
const mine = { type: "upgrade", body: 1, infra: "mining_site", level: 1 } as const;
const homeMine = (f: Frame) => f.bodies.find(b => b.id === mine.body)!.infrastructure!.find(i => i.kind === mine.infra)!;

describe("waiting orders on the real engine", () => {
  it("survives a reload, skips unaffordable work and starts each order on the first funded tick", () => {
    const game = fixtureGame("mine-choice");
    const before = game.frame();
    const build = homeMine(before).upgrade!;
    const study = before.research!.tracks.find(t => t.kind === "economy")!.next!;
    expect(build.queueable && study.queueable).toBe(true);
    for (const [order, quote] of [[mine, build], [economy, study]] as const) {
      expect(game.sim.preview({ type: "queue", order })).toMatchObject({
        ok: true, preview: { enabled: true, cost: quote.cost, ticks: quote.ticks },
      });
    }
    game.order({ type: "queue", order: economy });
    const waiting = game.order({ type: "queue", order: mine });
    expect(waiting.queue).toEqual([economy, mine]);
    expect(homeMine(waiting).upgrade?.queueable).toBeFalsy();
    expect(waiting.stockpiles).toEqual(before.stockpiles);
    expect(waiting.compute).toEqual(before.compute);
    expect(waiting.events).toEqual(before.events);
    const resumed = fromSave(game.sim.save());
    const source = before.bodies.find(b => b.mining?.some(m => m.material === "rare" && m.income.rare > 0))!;
    resumed.order({ type: "set_mining", body: source.id, material: "rare" });
    const almost = resumed.until(f => f.stockpiles.rare + f.income.rare >= build.cost.rare, 30);
    expect(almost.queue).toEqual([economy, mine]);
    const building = resumed.step();
    expect(building.queue).toEqual([economy]);
    expect(homeMine(building).project?.remaining_ticks).toBe(build.ticks);
    expect(building.stockpiles.rare).toBe(almost.stockpiles.rare + almost.income.rare - build.cost.rare);
    // Completing the mine changes production on the same tick. Compare with
    // an identical game paying manually on the first tick research is enabled.
    const manual = fromSave(resumed.sim.save());
    manual.order({ type: "cancel_queued", order: economy });
    const funded = manual.until(f => f.research!.tracks.find(t => t.kind === "economy")!.next!.enabled, 30);
    const paid = manual.order({ type: "start_research", track: "economy", technology: study.id });
    const started = resumed.step(funded.tick - building.tick);
    expect(started.queue).toEqual([]);
    expect(started.research?.projects).toMatchObject([{ technology: economy.technology, progress_ticks: 0 }]);
    expect(started.stockpiles).toEqual(paid.stockpiles);
    expect(started.events).toEqual(paid.events);
    expect(started.compute.research).toBe(study.throughput);
  });

  it("clears a queued upgrade on recycling and never applies it to a replacement mine", () => {
    const game = fixtureGame("mine-choice");
    const order = { ...mine, body: 10, level: 2 };
    expect(game.order({ type: "queue", order }).queue).toEqual([order]);
    expect(game.order({ type: "recycle", body: order.body, infra: order.infra }).queue).toEqual([]);
  });

  it("rejects duplicates, stale levels, locked projects and stale cancellations without spending", () => {
    const game = fixtureGame("mine-choice");
    const before = game.frame();
    game.order({ type: "queue", order: mine });
    game.order({ type: "queue", order: economy });
    const invalid: QueuedOrder[] = [mine, economy, { ...mine, level: 2 }, { ...economy, technology: "economy_3" }];
    for (const order of invalid) {
      expect(game.sim.command({ type: "queue", order }).ok).toBe(false);
    }
    expect(game.order({ type: "cancel_queued", order: mine }).queue).toEqual([economy]);
    expect(game.sim.command({ type: "cancel_queued", order: mine }).ok).toBe(false);
    const after = game.order({ type: "cancel_queued", order: economy });
    expect(after.queue).toEqual([]);
    expect(after.stockpiles).toEqual(before.stockpiles);
  });

  it("reserves freed throughput in queue order without overcommitting it", () => {
    const game = fixtureGame("mind-suspended");
    const first = { type: "research", track: "training", technology: "training_2" } as const;
    const second = { type: "research", track: "defense", technology: "defense_2" } as const;
    game.order({ type: "queue", order: first });
    game.order({ type: "queue", order: second });
    game.order({ type: "retire_agent", agent: "battle_coordinator" });
    game.order({ type: "retire_agent", agent: "logistics_coordinator" });
    const started = game.step();
    expect(started.queue).toEqual([second]);
    expect(started.research?.projects).toMatchObject([{ technology: first.technology, paused: false }]);
    expect(game.sim.command({ type: "cancel_queued", order: first }).ok).toBe(false);
    game.order({ type: "cancel_research", track: first.track });
    expect(game.step().research?.projects).toMatchObject([{ technology: second.technology }]);
  });

  it("starts a ready order immediately alongside another project in the same track", () => {
    const game = fixtureGame("mind-research");
    const order = { type: "research", track: "inference", technology: "solar_tracking" } as const;
    const active = game.frame().research!.projects[0]!;
    expect(game.sim.command({ type: "queue", order: { ...order, technology: active.technology } }).ok).toBe(false);
    const f = game.order({ type: "queue", order });
    expect(f.queue).toEqual([]);
    expect(f.research?.projects).toMatchObject([active, { technology: order.technology, progress_ticks: 0 }]);
  });

  it("starts a queued project as soon as it fits, even while its track remains active", () => {
    const game = fixtureGame("mind-suspended");
    game.order({ type: "retire_agent", agent: "battle_coordinator" });
    game.order({ type: "retire_agent", agent: "logistics_coordinator" });
    game.order({ type: "start_research", track: "training", technology: "training_2" });
    const order = { type: "research", track: "training", technology: "batch_packing" } as const;
    const f = game.order({ type: "queue", order });
    expect(f.queue).toEqual([order]);
    const tree = technologyTree(game.sim.rules("full"), false, f.research, f.queue);
    const choices = tree.byChoice.get(order.technology)!.choices;
    expect(choices.find(c => c.id === "training_2")?.status).toBe("Running");
    expect(choices.find(c => c.id === order.technology)?.status).toBe("Queued");
    game.order({ type: "retire_agent", agent: "scout_director" });
    const started = game.step();
    expect(started.queue).toEqual([]);
    expect(started.research?.projects).toMatchObject([
      { technology: "training_2", progress_ticks: 1 },
      { technology: order.technology, progress_ticks: 0 },
    ]);
    expect(started.compute.research).toBe(55 + 28);
  });
});
