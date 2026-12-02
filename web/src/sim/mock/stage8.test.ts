/**
 * Stage 8 in the mock: the engine's suggested relocation
 * (Collapse.suggested), the exchange kept open through a collapse, world
 * counts of 0 for the defeated, the captor on player_defeated, and sentences
 * that name the player at a table of more than two.
 */
import { describe, expect, it } from "vitest";
import type { Body, Frame, GameEvent, Personality } from "../contract";
import { MockSim, type MockState } from "./mock";
import { PRESET_SEED, applyPreset } from "./presets";
import { checkFrame } from "./frameCheck";
import * as W from "./war";

type MBody = MockState["bodies"][number];

const preset = (name: string) => {
  const sim = new MockSim();
  const res = applyPreset(sim, name, PRESET_SEED);
  if (res.after) sim.step(res.after);
  return { sim, res };
};
const view = (f: Frame, id: number): Body => f.bodies.find((b) => b.id === id)!;
const raw = (sim: MockSim, id: number): MBody => sim.debugState.bodies.find((b) => b.id === id)!;
const homeOf = (sim: MockSim, player: number): MBody =>
  sim.debugState.bodies.find((b) => b.home_of === player || (b.home_of === undefined && (player === 1 ? b.is_home : player === 2 && !!b.rival_home)))!;
const held = (sim: MockSim, player: number) => sim.debugState.bodies.filter((b) => b.owner_id === player).length;
const offer = (f: Frame, give: string, get: string) => f.exchange!.find((o) => o.give === give && o.get === get)!;
const since = (sim: MockSim, from: number) => sim.frame(from).events;
const SHORT = 440;

describe("Collapse.suggested", () => {
  it("war-collapse: short of common, nothing suggested; the exchange covers the move from rare, and the suggestion appears", () => {
    const { sim } = preset("war-collapse");
    let f = sim.frame(0);
    checkFrame(f, "war-collapse");
    const c = f.collapse!;
    expect(c.suggested).toBeNull();
    expect(f.stockpiles.common).toBe(W.WAR.relocateCost.common - SHORT);
    expect(f.stockpiles.volatiles).toBeGreaterThanOrEqual(W.WAR.relocateCost.volatiles);
    expect(f.stockpiles.rare).toBeGreaterThanOrEqual(W.WAR.relocateCost.rare + SHORT * 5);
    const moves = f.bodies.filter((b) => b.owner === "you" && b.relocate);
    expect(moves.length).toBeGreaterThan(1);
    expect(moves.every((b) => !b.relocate!.enabled && /common/.test(b.relocate!.reason ?? ""))).toBe(true);
    // the emergency exchange: open at the same rate, enough rare to buy the shortfall and keep the move's own rare
    const rc = offer(f, "rare", "common");
    expect(rc).toMatchObject({ enabled: true, rate: 5, reason: null });
    expect(rc.max).toBeGreaterThanOrEqual(SHORT);
    expect(sim.command({ type: "exchange", give: "rare", get: "common", amount: SHORT })).toEqual({ ok: true });
    f = sim.frame(0);
    checkFrame(f, "war-collapse, traded");
    const pick = f.collapse!.suggested!;
    expect(pick).not.toBeNull();
    const b = view(f, pick);
    expect(b.owner).toBe("you");
    expect(b.relocate!.enabled).toBe(true);
    // the fallen capital's moon can be moved to, but another choice exists: not suggested
    const fallen = sim.debugState.war!.lost_capital.you!;
    const moon = f.bodies.find((x) => x.owner === "you" && x.orbit.parent === fallen && x.relocate?.enabled);
    expect(moon).toBeDefined();
    expect(b.orbit.parent).not.toBe(fallen);
    // moving there averts the collapse; nothing is suggested while the move runs
    expect(sim.command({ type: "relocate_capital", body: pick })).toEqual({ ok: true });
    expect(sim.frame(0).collapse!.suggested).toBeNull();
    sim.step(W.WAR.relocateTicks + 1);
    expect(sim.frame(0).collapse).toBeNull();
    expect(raw(sim, pick).capital).toBe(true);
  });

  /** war-collapse with the shortfall covered. */
  function affordable() {
    const { sim } = preset("war-collapse");
    sim.grant({ common: SHORT, volatiles: 0, rare: 0 });
    const f = sim.frame(0);
    const fallen = sim.debugState.war!.lost_capital.you!;
    return { sim, f, fallen };
  }

  it("keeps away from the fallen capital's moons even when one is the most built up; takes one when nothing else can", () => {
    const { sim, fallen } = affordable();
    const moon = sim.debugState.bodies.find((b) => b.owner_id === 1 && b.orbit.parent === fallen)!;
    // the surface families to the top (orbital berths are few)
    for (const i of moon.infra) if (!W.ORBITAL.has(i.kind)) sim.debugLevel(moon.id, i.kind, i.max_level);
    // no hostile forces known anywhere, so distance cannot decide: only the moon rule keeps it off the moon
    for (const b of sim.debugState.bodies) if (b.owner_id !== null && b.owner_id !== 1) sim.debugForces(b.id, { ships: 0, troops: 0 });
    sim.debugState.transits = sim.debugState.transits.filter((t) => t.owner_id === 1);
    const f = sim.frame(0);
    const levels = (b: Body) => (b.infrastructure ?? []).reduce((n, i) => n + i.level, 0);
    const others = f.bodies.filter((b) => b.owner === "you" && b.relocate?.enabled && b.id !== moon.id);
    expect(others.length).toBeGreaterThan(0);
    expect(others.every((b) => levels(b) < levels(view(f, moon.id)))).toBe(true);
    expect(f.collapse!.suggested).not.toBe(moon.id);
    expect(others.map((b) => b.id)).toContain(f.collapse!.suggested);
    // every other world cut off: the moon is the only move, and it is suggested
    for (const b of others) sim.debugCut(b.id, 200);
    const g = sim.frame(0);
    checkFrame(g, "only the moon");
    expect(g.bodies.filter((b) => b.relocate?.enabled).map((b) => b.id)).toEqual([moon.id]);
    expect(g.collapse!.suggested).toBe(moon.id);
  });

  it("moves away from known hostile forces: a fleet bound for the pick sends it elsewhere", () => {
    const { sim, f } = affordable();
    const first = f.collapse!.suggested!;
    expect(first).not.toBeNull();
    const enemy = sim.debugState.bodies.find((b) => b.owner_id === 2)!;
    // nearly there, inside sensor cover
    sim.debugFleet(enemy.id, first, { ships: 4, troops: 4 }, 100, "rival", 96);
    const g = sim.frame(0);
    expect(g.transits.some((t) => t.owner === "rival" && t.destination === first)).toBe(true);
    const second = g.collapse!.suggested!;
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
    expect(view(g, second).relocate!.enabled).toBe(true);
  });

  it("is null when no move ends before the collapse, while a move runs, and for another's collapse", () => {
    const { sim, fallen } = affordable();
    sim.debugCollapse("you", fallen, W.WAR.relocateTicks - 1);
    const f = sim.frame(0);
    expect(f.bodies.some((b) => b.relocate?.enabled)).toBe(true);
    expect(f.collapse!.suggested).toBeNull();
    expect(preset("war-relocating").sim.frame(0).collapse!.suggested).toBeNull();
    const r = preset("war-rival-collapse").sim.frame(0);
    expect(r.rival!.collapse).toMatchObject({ suggested: null });
    expect(r.collapse).toBeNull();
  });

  it("survives a save", () => {
    const { sim, f } = affordable();
    const copy = new MockSim();
    copy.load(sim.save());
    expect(copy.frame(0).collapse).toEqual(f.collapse);
  });
});

describe("the exchange through a collapse", () => {
  it("is present wherever the brief looks: war-collapse, tb-capital-fell", () => {
    for (const name of ["war-collapse", "tb-capital-fell"]) {
      const f = preset(name).sim.frame(0);
      expect(f.exchange, name).not.toBeNull();
      expect(f.exchange!.length).toBe(6);
      expect(f.exchange!.some((o) => o.enabled), name).toBe(true);
    }
  });

  it("still needs Analytical, in the same words", () => {
    const { sim } = preset("war-collapse");
    sim.debugTier(1);
    expect(sim.frame(0).exchange!.every((o) => !o.enabled && o.max === 0 && o.reason === "Reach Analytical to use the exchange.")).toBe(true);
  });

  it("trades against the connected pool, at the lowest-id connected world", () => {
    const { sim } = preset("war-collapse");
    const before = { ...sim.debugState.stockpiles };
    const site = sim.debugState.bodies.filter((b) => b.owner_id === 1 && b.connected).sort((a, b) => a.id - b.id)[0]!;
    const from = sim.debugState.next_event;
    expect(sim.command({ type: "exchange", give: "volatiles", get: "common", amount: 3 })).toEqual({ ok: true });
    expect(sim.debugState.stockpiles).toEqual({ ...before, volatiles: before.volatiles - 15, common: before.common + 3 });
    const e = since(sim, from)[0]!;
    expect([e.kind, e.body, e.actor_id, e.text]).toEqual(["exchange_made", site.id, 1, `${site.name}. Traded 15 volatiles for 3 common.`]);
  });

  it("with every relay cut, trades against the richest colony's own stores", () => {
    const { sim } = preset("war-collapse");
    const mine = sim.debugState.bodies.filter((b) => b.owner_id === 1);
    expect(mine.length).toBeGreaterThan(2);
    for (const b of mine) sim.debugCut(b.id, 300);
    const [poor, rich] = mine;
    raw(sim, poor!.id).local = { common: 400, volatiles: 0, rare: 0 };
    raw(sim, rich!.id).local = { common: 100, volatiles: 200, rare: 900 };
    const pool = { ...sim.debugState.stockpiles };
    const f = sim.frame(0);
    checkFrame(f, "all cut");
    // limits read the richest colony's stores, not the pool
    expect(offer(f, "rare", "common")).toMatchObject({ enabled: true, max: 180 });
    expect(offer(f, "common", "rare")).toMatchObject({ enabled: true, max: 20 });
    const from = sim.debugState.next_event;
    expect(sim.command({ type: "exchange", give: "rare", get: "common", amount: 10 })).toEqual({ ok: true });
    expect(raw(sim, rich!.id).local).toEqual({ common: 110, volatiles: 200, rare: 850 });
    expect(raw(sim, poor!.id).local).toEqual({ common: 400, volatiles: 0, rare: 0 });
    expect(sim.debugState.stockpiles).toEqual(pool);
    expect(since(sim, from)[0]!.body).toBe(rich!.id);
  });

  it("with no world left, says so; once you are out, says that; once the match ends, says that", () => {
    const quiet = new MockSim(PRESET_SEED, "skirmish", ["standard", "standard", "standard"]);
    quiet.debugQuietRival();
    quiet.debugHoldFire();
    quiet.debugTier(2);
    const home = homeOf(quiet, 1);
    quiet.debugForces(home.id, { ships: 0, troops: 0 });
    quiet.debugContest(home.id, 2, "hold", { ships: 3, troops: 3 }, 1);
    quiet.step(2);
    expect(quiet.frame(0).collapse).not.toBeNull();
    expect(quiet.frame(0).exchange!.every((o) => o.reason === "Trade requires a world you control.")).toBe(true);
    // others play on after your defeat: the engine's reason is the defeat
    const out = preset("tb-you-defeated").sim.frame(0);
    expect(out.exchange!.every((o) => o.reason === "This sovereign was defeated.")).toBe(true);
    const won = preset("tb-won-sovereign").sim.frame(0);
    expect(won.exchange!.every((o) => o.reason === "The match has ended.")).toBe(true);
  });
});

describe("outcome.worlds: the defeated count 0", () => {
  it("tb-you-defeated: yours 0, the survivors' worlds held at the end", () => {
    const { sim } = preset("tb-you-defeated");
    const o = sim.frame(0).match.outcome!;
    expect(o.worlds[0]).toEqual({ id: 1, worlds: 0 });
    for (const w of o.worlds.slice(1)) {
      expect(w.worlds).toBe(held(sim, w.id));
      expect(w.worlds).toBeGreaterThan(0);
    }
  });

  it("tb-won-sovereign: every opponent 0, yours what you hold", () => {
    const { sim } = preset("tb-won-sovereign");
    const o = sim.frame(0).match.outcome!;
    expect(o.worlds).toEqual([
      { id: 1, worlds: held(sim, 1) },
      { id: 2, worlds: 0 },
      { id: 3, worlds: 0 },
      { id: 4, worlds: 0 },
    ]);
    expect(o.worlds[0]!.worlds).toBeGreaterThan(0);
  });

  it("tb-defeated: the defeated row counts 0 while the match goes on", () => {
    const f = preset("tb-defeated").sim.frame(0);
    expect(f.match.outcome).toBeNull();
    const out = f.players.filter((p) => p.defeated);
    expect(out.length).toBe(1);
    expect(out[0]!.worlds).toBe(0);
  });

  it("an older save's stored counts read 0 for the defeated", () => {
    const { sim } = preset("tb-won-sovereign");
    const st = JSON.parse(sim.save()) as MockState;
    st.sk!.outcome!.worlds = st.sk!.outcome!.worlds!.map((w) => ({ ...w, worlds: 7 }));
    const copy = new MockSim();
    copy.load(JSON.stringify(st));
    expect(copy.frame(0).match.outcome!.worlds).toEqual([
      { id: 1, worlds: 7 },
      { id: 2, worlds: 0 },
      { id: 3, worlds: 0 },
      { id: 4, worlds: 0 },
    ]);
  });
});

describe("player_defeated names the captor", () => {
  const defeats = (f: Frame) => f.events.filter((e) => e.kind === "player_defeated").map((e) => [e.actor_id, e.target_id, e.tone]);

  it("tb-defeated: whoever holds the fallen capital", () => {
    const f = preset("tb-defeated").sim.frame(0);
    const [e] = f.events.filter((x) => x.kind === "player_defeated");
    const fell = f.events.find((x) => x.kind === "foreign_capital_fell" && x.target_id === e!.actor_id)!;
    expect(e!.target_id).toBe(fell.actor_id);
    expect(view(f, fell.body!).owner_id).toBe(e!.target_id);
    expect(e!.text).toBe(`Sovereign ${e!.actor_id} was defeated.`);
  });

  it("tb-won-sovereign: the besieger, then you twice (good news for you)", () => {
    expect(defeats(preset("tb-won-sovereign").sim.frame(0))).toEqual([
      [2, 4, "info"],
      [3, 1, "good"],
      [4, 1, "good"],
    ]);
  });

  it("tb-you-defeated: the player holding your capital", () => {
    const f = preset("tb-you-defeated").sim.frame(0);
    expect(defeats(f)).toEqual([[1, 4, "bad"]]);
    expect(f.events.find((e) => e.kind === "world_lost")!.actor_id).toBe(4);
  });

  it("null when the capital was destroyed", () => {
    const sim = new MockSim(PRESET_SEED, "full", ["standard", "standard"]);
    sim.debugQuietRival();
    sim.debugHoldFire();
    const cap = homeOf(sim, 2);
    sim.debugDestroy(cap.id, 1);
    expect(sim.debugState.sk!.bots!.find((b) => b.id === 2)!.collapse).not.toBeNull();
    sim.runUntil(() => sim.debugState.sk!.bots!.find((b) => b.id === 2)!.defeated_tick !== null, W.WAR.collapseTicks + 5);
    const f = sim.frame(0);
    checkFrame(f, "destroyed capital", "full");
    expect(defeats(f)).toEqual([[2, null, "info"]]);
  });
});

describe("sentences name the player at a table", () => {
  /**
   * The same script at two and at four seats: opponent 2 raids a colony of
   * yours and your capital, claims a world in your cover and flies a fleet
   * there; you raid and try to claim a world it holds; its run starts.
   */
  function script(rivals: readonly Personality[]): { sim: MockSim; events: GameEvent[]; colony: MBody; theirs: MBody; claimed: MBody } {
    const sim = new MockSim(PRESET_SEED, "skirmish", rivals);
    sim.debugQuietRival();
    sim.debugHoldFire();
    const home = homeOf(sim, 1);
    // unheld in fact, not just as far as you know
    const free = sim.debugState.bodies.filter((b) => b.owner == null && b.owner_id == null && !b.destroyed && !b.traits?.remnant);
    const f0 = sim.frame(0);
    const inRange = (b: MBody) => view(f0, b.id).in_sensor_range;
    // two unheld worlds in your sensor cover, and a colony beyond it
    const seen = free.filter(inRange);
    expect(seen.length).toBeGreaterThanOrEqual(2);
    const [theirs, claimed] = seen as [MBody, MBody];
    const colony = free.find((b) => !inRange(b) && b.orbit.parent === null)!;
    sim.debugGive(colony.id, 1);
    sim.debugGive(theirs.id, 2, { survey: true });
    sim.debugForces(home.id, { ships: 10, troops: 0 });
    const base = homeOf(sim, 2);
    sim.debugLaunch("raid", base.id, colony.id, 30, 2, 25);
    sim.debugLaunch("raid", base.id, home.id, 30, 2, 25);
    sim.debugLaunch("claim", base.id, claimed.id, 30, 2, 25);
    // nearly at its own world, after your raid lands there
    sim.debugFleet(base.id, theirs.id, { ships: 1, troops: 0 }, 100, 2, 90);
    sim.debugLaunch("raid", home.id, theirs.id, 5, 1);
    sim.debugLaunch("claim", home.id, theirs.id, 5, 1);
    sim.debugRivalRun(3, 0, true, 2);
    sim.step(400);
    return { sim, events: sim.frame(0).events, colony, theirs, claimed };
  }
  const text = (events: GameEvent[], kind: string, body: number | null = null, actor: number | null = null) =>
    events.filter((e) => e.kind === kind && (body === null || e.body === body) && (actor === null || e.actor_id === actor)).map((e) => e.text);

  it("at four seats: Sovereign 2, never the rival", () => {
    const { sim, events, colony, theirs, claimed } = script(["standard", "standard", "standard"]);
    checkFrame(sim.frame(0), "table script");
    expect(events.filter((e) => /\brival\b/i.test(e.text))).toEqual([]);
    const home = homeOf(sim, 1);
    expect(text(events, "rival_incoming", colony.id)).toEqual([`Sovereign 2's raid approaching ${colony.name}.`]);
    expect(text(events, "raid_arrived", colony.id)).toEqual([`Sovereign 2's raid reached ${colony.name}.`]);
    expect(text(events, "raid_repelled", home.id)[0]).toMatch(new RegExp(`^${home.name}\\. Sovereign 2's raid strength \\d+ did not beat orbital defence \\d+\\.$`));
    expect(text(events, "relay_cut", theirs.id)).toEqual([`Relay on ${theirs.name} cut. It is out of Sovereign 2's network.`]);
    expect(text(events, "relay_restored", theirs.id)).toEqual([`Sovereign 2 restored the relay on ${theirs.name}.`]);
    expect(text(events, "claim_failed", theirs.id)).toEqual([`Colony package turned back at ${theirs.name}: Sovereign 2 holds it.`]);
    expect(text(events, "rival_claimed", claimed.id)).toEqual([`Sovereign 2 claimed ${claimed.name}.`]);
    expect(text(events, "rival_fleet_sighted", null, 2)).toEqual(["Sovereign 2's fleet sighted."]);
    expect(text(events, "rival_training_started", null, 2)).toEqual(["Sovereign 2 started training for Strategic."]);
  });

  it("at two seats: the duel's words, unchanged", () => {
    const { events, colony, theirs, claimed } = script(["standard"]);
    expect(text(events, "rival_incoming", colony.id)).toEqual([`Rival raid approaching ${colony.name}.`]);
    expect(text(events, "raid_arrived", colony.id)).toEqual([`Rival raid reached ${colony.name}.`]);
    expect(text(events, "relay_cut", theirs.id)).toEqual([`Relay on ${theirs.name} cut. It is out of the rival's network.`]);
    expect(text(events, "relay_restored", theirs.id)).toEqual([`The rival restored the relay on ${theirs.name}.`]);
    expect(text(events, "claim_failed", theirs.id)).toEqual([`Colony package turned back at ${theirs.name}: the rival holds it.`]);
    expect(text(events, "rival_claimed", claimed.id)).toEqual([`The rival claimed ${claimed.name}.`]);
    expect(text(events, "rival_fleet_sighted", null, 2)).toEqual(["Rival fleet sighted."]);
    expect(text(events, "rival_training_started", null, 2)).toEqual(["The rival started training for Strategic."]);
  });

  it("a fallen opponent's countdown, a lost world and a lost race name the player", () => {
    const fell = preset("tb-capital-fell").sim.frame(0).events.find((e) => e.kind === "rival_collapse_started")!;
    expect(fell.text).toBe(`Sovereign ${fell.actor_id} must retake its capital or relocate before command collapses.`);
    const lost = preset("tb-you-defeated").sim.frame(0).events.find((e) => e.kind === "world_lost")!;
    expect(lost.text).toMatch(/^Sovereign 4 captured /);
    const race = preset("tb-lost-model").sim.frame(0).events.filter((e) => e.kind === "match_lost" || e.kind === "rival_training_completed");
    expect(race.length).toBeGreaterThan(0);
    for (const e of race) expect(e.text).toMatch(new RegExp(`^Sovereign ${e.actor_id} `));
  });

  it("whole matches at three and four seats never say rival", () => {
    for (const [mode, rivals] of [
      ["skirmish", ["aggressor", "aggressor", "standard"]],
      ["skirmish", ["aggressor", "standard"]],
      ["full", ["aggressor", "aggressor"]],
      ["full", ["aggressor", "standard", "easy"]],
    ] as const) {
      for (const seed of [7, 11]) {
        const sim = new MockSim(seed, mode, rivals);
        sim.grant({ common: 20000, volatiles: 20000, rare: 20000 });
        sim.runUntil(() => !!sim.debugState.sk?.outcome, 2500);
        const said = sim.debugState.events.filter((e) => /\brival\b/i.test(e.text)).map((e) => `${e.kind}: ${e.text}`);
        expect(said, `${mode} ${rivals.length + 1} seats, seed ${seed}`).toEqual([]);
      }
    }
  });
});
