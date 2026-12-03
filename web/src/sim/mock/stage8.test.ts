/**
 * Stage 8 in the mock, as stage 10 left it: the exchange is the player's and
 * stays open while they hold any world, world counts of 0 for the defeated,
 * the taker of the last world on player_defeated, and sentences that name
 * the player at a table of more than two.
 */
import { describe, expect, it } from "vitest";
import type { Body, Frame, GameEvent, Personality } from "../contract";
import { MockSim, type MockState } from "./mock";
import { PRESET_SEED, applyPreset } from "./presets";
import { checkFrame } from "./frameCheck";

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

/** The wargame with your homeworld taken by the rival; you hold your other worlds. */
const homeFell = () => {
  const { sim, res } = preset("war-slots-full");
  const home = homeOf(sim, 1);
  sim.debugForces(home.id, { ships: 0, troops: 0 });
  sim.debugContest(home.id, "rival", "hold", { ships: 3, troops: 3 }, 1);
  sim.step(2);
  expect(raw(sim, home.id).owner_id).toBe(2);
  return { sim, res };
};

describe("the exchange is the player's (stage 10)", () => {
  it("stays open after the homeworld falls, while you hold another world", () => {
    const { sim } = homeFell();
    const f = sim.frame(0);
    checkFrame(f, "home fell");
    expect(f.players.find((p) => p.id === 1)!.defeated).toBe(false);
    expect(f.match.outcome).toBeNull();
    expect(f.exchange).not.toBeNull();
    expect(f.exchange!.length).toBe(6);
    expect(f.exchange!.some((o) => o.enabled)).toBe(true);
  });

  it("still needs Analytical, in the same words", () => {
    const { sim } = homeFell();
    sim.debugTier(1);
    expect(sim.frame(0).exchange!.every((o) => !o.enabled && o.max === 0 && o.reason === "Reach Analytical to use the exchange.")).toBe(true);
  });

  it("trades against the connected pool, at no world in particular", () => {
    const { sim } = homeFell();
    const before = { ...sim.debugState.stockpiles };
    const from = sim.debugState.next_event;
    expect(sim.command({ type: "exchange", give: "volatiles", get: "common", amount: 3 })).toEqual({ ok: true });
    expect(sim.debugState.stockpiles).toEqual({ ...before, volatiles: before.volatiles - 15, common: before.common + 3 });
    const e = since(sim, from)[0]!;
    expect([e.kind, e.body, e.actor_id, e.text]).toEqual(["exchange_made", null, 1, "Traded 15 volatiles for 3 common."]);
  });

  it("with every relay cut, trades against the richest colony's own stores", () => {
    const { sim } = homeFell();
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

  it("losing your last world puts you out at once, and the exchange says so; once the match ends, says that", () => {
    const quiet = new MockSim(PRESET_SEED, "skirmish", ["standard", "standard", "standard"]);
    quiet.debugQuietRival();
    quiet.debugHoldFire();
    quiet.debugTier(2);
    const home = homeOf(quiet, 1);
    quiet.debugForces(home.id, { ships: 0, troops: 0 });
    quiet.debugContest(home.id, 2, "hold", { ships: 3, troops: 3 }, 1);
    quiet.step(2);
    const gone = quiet.frame(0);
    checkFrame(gone, "your last world taken");
    expect(gone.players.find((p) => p.id === 1)!.defeated).toBe(true);
    expect(gone.events.filter((e) => e.kind === "player_defeated").map((e) => [e.actor_id, e.target_id])).toEqual([[1, 2]]);
    expect(gone.exchange!.every((o) => o.reason === "This sovereign was defeated.")).toBe(true);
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

  it("tb-defeated: whoever took the last world", () => {
    const { sim } = preset("tb-defeated");
    const f = sim.frame(0);
    const [e] = f.events.filter((x) => x.kind === "player_defeated");
    expect(e!.target_id).not.toBeNull();
    expect(raw(sim, homeOf(sim, e!.actor_id!).id).owner_id).toBe(e!.target_id);
    expect(held(sim, e!.actor_id!)).toBe(0);
    expect(e!.text).toBe(`Sovereign ${e!.actor_id} was defeated.`);
  });

  it("tb-won-sovereign: the besieger, then you twice (good news for you)", () => {
    expect(defeats(preset("tb-won-sovereign").sim.frame(0))).toEqual([
      [2, 4, "info"],
      [3, 1, "good"],
      [4, 1, "good"],
    ]);
  });

  it("tb-you-defeated: the player who took your last world", () => {
    const f = preset("tb-you-defeated").sim.frame(0);
    expect(defeats(f)).toEqual([[1, 4, "bad"]]);
    expect(f.events.find((e) => e.kind === "world_lost")!.actor_id).toBe(4);
  });

  it("null when the last world was destroyed, at once", () => {
    const sim = new MockSim(PRESET_SEED, "full", ["standard", "standard"]);
    sim.debugQuietRival();
    sim.debugHoldFire();
    const last = homeOf(sim, 2);
    sim.debugStrip(2, last.id, 1);
    sim.debugDestroy(last.id, 1);
    expect(sim.debugState.sk!.bots!.find((b) => b.id === 2)!.defeated_tick).toBe(sim.debugState.tick);
    const f = sim.frame(0);
    checkFrame(f, "last world destroyed", "full");
    expect(defeats(f)).toEqual([[2, null, "info"]]);
    expect(f.match.outcome).toBeNull();
  });
});

describe("sentences name the player at a table", () => {
  /**
   * The same script at two and at four seats: opponent 2 raids a colony of
   * yours and your homeworld, claims a world in your cover and flies a fleet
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

  it("a defeat, a lost world and a lost race name the player", () => {
    const out = preset("tb-defeated").sim.frame(0).events.find((e) => e.kind === "player_defeated")!;
    expect(out.text).toBe(`Sovereign ${out.actor_id} was defeated.`);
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
