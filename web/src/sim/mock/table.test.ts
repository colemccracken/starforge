/**
 * Three and four seats: the system, the roster, per-viewer fog, defeat at
 * zero worlds and the last sovereign (stage 10), three-party contests, the
 * player's exchange and the stage-6 intel; then every table preset, and two
 * seats as they were.
 */
import { describe, expect, it } from "vitest";
import type { BattleForecast, Frame, Personality } from "../contract";
import { checkFrame } from "./frameCheck";
import { MockSim, type MockState } from "./mock";
import { PRESETS, PRESET_SEED, applyPreset } from "./presets";
import { generateSkirmish } from "./skirmish";
import * as W from "./war";

const FOUR: readonly Personality[] = ["easy", "standard", "aggressor"];
const THREE: readonly Personality[] = ["standard", "aggressor"];
type MBody = MockState["bodies"][number];

const homeOf = (sim: MockSim, player: number): MBody => sim.debugState.bodies.find((b) => b.home_of === player)!;
const sector = (sim: MockSim, homeId: number, family: string): MBody => sim.debugState.bodies.find((b) => b.name === `${family} ${homeId}`)!;
const furnace = (sim: MockSim): MBody => sim.debugState.bodies.find((b) => b.site === "tidal_furnace")!;
const view = (f: Frame, id: number) => f.bodies.find((b) => b.id === id)!;
const since = (sim: MockSim, from: number) => sim.frame(from).events;

/** Four seats, everyone held still; returns the sim at tick 0. */
function quietFour(rivals: readonly Personality[] = FOUR): MockSim {
  const sim = new MockSim(PRESET_SEED, "skirmish", rivals);
  sim.debugQuietRival();
  sim.debugHoldFire();
  return sim;
}

describe("three and four seats: the system and the roster", () => {
  for (const [rivals, mode, count] of [
    [THREE, "skirmish", 24],
    [THREE, "full", 27],
    [FOUR, "skirmish", 31],
    [FOUR, "full", 35],
  ] as const) {
    it(`${rivals.length + 1} seats, ${mode}: ${count} bodies, one home each, the roster`, () => {
      const sim = new MockSim(PRESET_SEED, mode, rivals);
      const f = sim.frame(0);
      const seats = rivals.length + 1;
      checkFrame(f, `${seats} seats ${mode}`, mode);
      expect(f.bodies).toHaveLength(count);
      expect(new Set(f.bodies.map((b) => b.id)).size).toBe(count);
      expect(new Set(f.bodies.map((b) => b.name)).size).toBe(count);
      expect(f.match.players).toBe(seats);
      expect(f.you).toBe(1);
      expect(f.players.map((p) => p.id)).toEqual(Array.from({ length: seats }, (_, i) => i + 1));
      expect(f.players.map((p) => p.colour)).toEqual(Array.from({ length: seats }, (_, i) => i));
      expect(f.players.map((p) => p.name)).toEqual(Array.from({ length: seats }, (_, i) => `Sovereign ${i + 1}`));
      expect(f.players.map((p) => p.you)).toEqual([true, ...rivals.map(() => false)]);
      expect(f.players.map((p) => p.personality)).toEqual([null, ...rivals]);
      // one homeworld per seat; the viewer's labelled, the others unseen
      const homes = sim.debugState.bodies.filter((b) => b.home_of != null);
      expect(homes.map((b) => b.home_of).sort()).toEqual(f.players.map((p) => p.id));
      const mine = homeOf(sim, 1);
      expect(mine.is_home).toBe(true);
      expect(f.players[0]!.home).toBe(mine.id);
      expect(view(f, mine.id).is_home).toBe(true);
      expect(view(f, mine.id).relay).toEqual({ status: "online", restore_ticks: null });
      for (const p of f.players.slice(1)) {
        expect(p.home).toBeNull();
        const b = view(f, homeOf(sim, p.id).id);
        expect(b.owner_id).toBeNull();
        expect(b.is_home).toBe(false);
        expect(b.defence).toBeNull();
      }
      // three singular sites in the shared core
      expect(f.bodies.filter((b) => sim.debugState.bodies.find((x) => x.id === b.id)!.site).length).toBe(3);
    });
  }

  it("bots claim, fight each other and run the economy without the viewer", () => {
    const sim = new MockSim(PRESET_SEED, "skirmish", FOUR);
    const start = sim.debugState.bodies.map((b) => b.owner_id ?? null);
    let thirdParty = false;
    for (let i = 0; i < 16; i++) {
      // the model path stays out of it so the war has time
      for (const b of sim.debugState.sk!.bots!) {
        b.training = null;
        b.next_run = 1e9;
      }
      sim.step(50);
      checkFrame(sim.frame(0), `four seats tick ${sim.debugState.tick}`);
      thirdParty ||= sim.debugState.bodies.some((b) => b.contest && b.contest.attacker_id !== 1 && b.owner_id !== 1 && b.owner_id != null);
    }
    const now = sim.debugState.bodies.map((b) => b.owner_id ?? null);
    for (const id of [2, 3, 4]) expect(now.filter((o) => o === id).length).toBeGreaterThan(start.filter((o) => o === id).length);
    expect(thirdParty).toBe(true);
  });
});

describe("frame.rival: the leader among the undefeated", () => {
  it("ranks by tier, then an announced run, then the lowest id", () => {
    const sim = quietFour();
    expect(sim.frame(0).rival?.id).toBe(2);
    sim.debugRivalTier(2, 4);
    expect(sim.frame(0).rival?.id).toBe(4);
    sim.debugRivalTier(2, 3);
    expect(sim.frame(0).rival?.id).toBe(3);
    sim.debugRivalRun(3, 10, true, 4);
    expect(sim.frame(0).rival?.id).toBe(4);
    expect(sim.frame(0).rival?.personality).toBe("aggressor");
    sim.debugDefeat(4);
    expect(sim.frame(0).rival?.id).toBe(3);
  });
});

describe("fog at three or more seats", () => {
  it("a capture between others out of sensor range is not reported; the defeat it brings is, and leaves the map as it was", () => {
    const sim = quietFour();
    const vega = homeOf(sim, 3);
    const cirrus = sector(sim, vega.id, "Cirrus");
    sim.debugGive(cirrus.id, 3);
    sim.step(1);
    expect(view(sim.frame(0), cirrus.id).in_sensor_range).toBe(false);
    const from = sim.debugState.next_event;
    sim.debugContest(cirrus.id, 4, "hold", { ships: 2, troops: 2 }, 1);
    sim.step(2);
    expect(sim.debugState.bodies.find((b) => b.id === cirrus.id)!.owner_id).toBe(4);
    expect(since(sim, from)).toEqual([]);
    expect(view(sim.frame(0), cirrus.id).owner_id).toBeNull();

    sim.debugContest(vega.id, 4, "hold", { ships: 3, troops: 3 }, 1);
    sim.step(2);
    // stage 10: that was Sovereign 3's last world, so it is out at once; the defeat is public, the world's new holder is not
    const evs = since(sim, from);
    expect(evs.map((e) => e.kind)).toEqual(["player_defeated"]);
    const out = evs[0]!;
    expect(out.text).toBe("Sovereign 3 was defeated.");
    expect([out.actor_id, out.target_id, out.body, out.tone]).toEqual([3, 4, null, "info"]);
    const f = sim.frame(0);
    expect(f.players[2]!.defeated).toBe(true);
    expect(view(f, vega.id).owner_id).toBeNull();
    expect(f.players[3]!.worlds).toBe(0);
  });

  it("what the viewer has seen stays as it was seen once out of range", () => {
    const sim = new MockSim(PRESET_SEED);
    applyPreset(sim, "tb-exchange");
    const ember = furnace(sim);
    sim.debugState.bodies.find((b) => b.id === ember.id)!.contest = null;
    // the orbits are faster (stage 10C): wait for the furnace to come into cover
    sim.runUntil(() => view(sim.frame(0), ember.id).in_sensor_range, 2000);
    const f = sim.frame(0);
    expect(view(f, ember.id).in_sensor_range).toBe(true);
    expect(view(f, ember.id).owner_id).toBe(2);
    expect(view(f, ember.id).intel_tick).toBe(f.tick);
    // the furnace orbits out of cover eventually; until seen again its holder is the one remembered
    const left = sim.runUntil(() => !view(sim.frame(0), ember.id).in_sensor_range, 2000);
    expect(left).toBeLessThan(2000);
    sim.debugState.bodies.find((b) => b.id === ember.id)!.owner_id = 3;
    sim.debugState.bodies.find((b) => b.id === ember.id)!.owner = "rival";
    const later = view(sim.frame(0), ember.id);
    expect(later.owner_id).toBe(2);
    expect(later.intel_tick).toBeLessThan(sim.debugState.tick);
  });
});

describe("defeat at three or more seats", () => {
  it("a defeated player's craft and sieges disband, its worlds become remnants, blockades of them go home", () => {
    const sim = quietFour();
    sim.step(120);
    const home = homeOf(sim, 1);
    const ember = furnace(sim);
    const belt = sector(sim, homeOf(sim, 3).id, "Amber Belt");
    sim.debugGive(ember.id, 2, { survey: true });
    sim.debugGive(belt.id, 3);
    const moon = sector(sim, homeOf(sim, 2).id, "Spark");
    sim.debugGive(moon.id, 2, { survey: true });
    sim.debugFleet(homeOf(sim, 2).id, belt.id, { ships: 2, troops: 2 }, 300, 2, 10);
    sim.debugContest(belt.id, 2, "blockade", { ships: 2, troops: 0 });
    sim.debugContest(ember.id, 4, "hold", { ships: 3, troops: 4 });
    sim.debugContest(moon.id, 1, "blockade", { ships: 2, troops: 0 });
    sim.step(1);
    const from = sim.debugState.next_event;
    sim.debugDefeat(2);
    const st = sim.debugState;
    const evs = since(sim, from);
    const out = evs.find((e) => e.kind === "player_defeated")!;
    expect([out.text, out.tone, out.actor_id]).toEqual(["Sovereign 2 was defeated.", "info", 2]);
    // its craft and its siege elsewhere are gone
    expect(st.transits.some((t) => t.owner_id === 2)).toBe(false);
    expect(st.bodies.find((b) => b.id === belt.id)!.contest).toBeNull();
    // its worlds are remnants
    for (const id of [ember.id, moon.id, homeOf(sim, 2).id]) {
      const b = st.bodies.find((x) => x.id === id)!;
      expect(b.owner_id ?? null).toBeNull();
      expect(b.traits.remnant).toBe(true);
      expect(b.garrison).toBeGreaterThanOrEqual(12);
    }
    // the blockades of them fly home: the fourth player's unannounced, yours told by the engine's sentence
    const back4 = st.transits.find((t) => t.owner_id === 4 && t.origin === ember.id)!;
    expect(back4.forces).toEqual({ ships: 3, troops: 4 });
    const back1 = st.transits.find((t) => t.owner_id === 1 && t.origin === moon.id)!;
    expect(st.bodies.find((b) => b.id === back1.destination)!.owner_id).toBe(1);
    const told = evs.filter((e) => e.kind === "fleet_launched");
    expect(told).toHaveLength(1);
    const back = st.bodies.find((b) => b.id === back1.destination)!;
    expect(told[0]!.text).toBe(`${moon.name}. The world became a remnant. The blockading fleet is returning to ${back.name}.`);
    expect(evs.some((e) => e.kind === "siege_withdrawn")).toBe(false);
    const f = sim.frame(0);
    checkFrame(f, "after defeat");
    const row = f.players[1]!;
    expect([row.defeated, row.defeated_tick, row.worlds, row.home]).toEqual([true, st.tick, 0, null]);
    expect(view(f, ember.id).traits?.remnant).toBe(true);
    expect(view(f, ember.id).owner_id).toBeNull();
    expect(f.rival?.id).not.toBe(2);
    expect(f.match.outcome).toBeNull();
    // and it is out: nothing it held moves again
    sim.step(200);
    expect(sim.debugState.bodies.some((b) => b.owner_id === 2)).toBe(false);
    expect(home.owner_id).toBe(1);
  });

  it("the last sovereign standing wins by conquest", () => {
    const sim = quietFour();
    sim.debugDefeat(2);
    sim.debugDefeat(3);
    expect(sim.frame(0).match.outcome).toBeNull();
    const from = sim.debugState.next_event;
    sim.debugDefeat(4);
    const f = sim.frame(0);
    expect(f.match.outcome).toMatchObject({ winner: "you", winner_id: 1, path: "conquest" });
    expect(f.match.outcome!.worlds.map((w) => w.id)).toEqual([1, 2, 3, 4]);
    const won = since(sim, from).find((e) => e.kind === "match_won")!;
    expect(won.text).toBe("You hold the last worlds. The match ended by conquest.");
  });

  it("losing the homeworld is not defeat while you hold another world", () => {
    const sim = quietFour();
    sim.step(60);
    const home = homeOf(sim, 1);
    sim.debugGive(sector(sim, home.id, "Frost").id, 1);
    sim.debugForces(home.id, { ships: 0, troops: 0 });
    sim.debugContest(home.id, 4, "hold", { ships: 3, troops: 3 }, 1);
    sim.step(2);
    const f = sim.frame(0);
    checkFrame(f, "homeworld lost");
    expect(sim.debugState.bodies.find((b) => b.id === home.id)!.owner_id).toBe(4);
    expect(f.players[0]!.defeated).toBe(false);
    // the homeworld stays where you started: a label only
    expect(f.players[0]!.home).toBe(home.id);
    expect(f.match.outcome).toBeNull();
    expect(f.events.some((e) => e.kind === "player_defeated")).toBe(false);
  });

  it("your defeat at zero worlds ends the match: the leader wins, the survivors' worlds held at the end, yours 0", () => {
    const sim = quietFour();
    sim.step(60);
    const home = homeOf(sim, 1);
    const frost = sector(sim, home.id, "Frost");
    const cinder = sector(sim, home.id, "Cinder");
    sim.debugGive(frost.id, 1);
    sim.debugGive(cinder.id, 1);
    sim.debugRivalTier(2, 3);
    sim.debugForces(home.id, { ships: 0, troops: 0 });
    sim.debugContest(home.id, 4, "hold", { ships: 3, troops: 3 }, 1);
    sim.debugContest(frost.id, 2, "hold", { ships: 3, troops: 3 }, 1);
    sim.step(2);
    expect(sim.frame(0).players[0]!.defeated).toBe(false);
    // the last world goes: out at once, the taker named
    const from = sim.debugState.next_event;
    sim.debugContest(cinder.id, 4, "hold", { ships: 3, troops: 3 }, 1);
    sim.step(2);
    const f = sim.frame(0);
    checkFrame(f, "you defeated");
    const o = f.match.outcome!;
    expect([o.winner, o.winner_id, o.path]).toEqual(["rival", 3, "conquest"]);
    // stage 8: actual counts, not as the viewer knew them; a defeated player's is 0
    const held = (id: number) => sim.debugState.bodies.filter((b) => b.owner_id === id).length;
    expect(o.worlds).toEqual([
      { id: 1, worlds: 0 },
      { id: 2, worlds: held(2) },
      { id: 3, worlds: held(3) },
      { id: 4, worlds: held(4) },
    ]);
    expect(o.worlds.slice(1).every((w) => w.worlds > 0)).toBe(true);
    // the taker of your last world is named; the three others play on, so no victory is announced yet (the engine's)
    const kinds = since(sim, from)
      .filter((e) => e.kind === "player_defeated" || e.kind === "match_won" || e.kind === "match_lost")
      .map((e) => [e.kind, e.tone, e.actor_id, e.target_id]);
    expect(kinds).toEqual([["player_defeated", "bad", 1, 4]]);
    expect([f.players[0]!.defeated, f.players[0]!.worlds, f.players[0]!.home]).toEqual([true, 0, null]);
    // your worlds became remnants
    expect(sim.debugState.bodies.some((b) => b.owner_id === 1 || b.intel === "owned")).toBe(false);
  });
});

describe("three-party contests", () => {
  it("the forecast and the fight: the siege fleet in orbit, then the holder's surface", () => {
    const sim = new MockSim(PRESET_SEED);
    const res = applyPreset(sim, "tb-three-party-compose");
    const target = res.composer!.target!;
    const c = sim.debugState.bodies.find((b) => b.id === target)!.contest!;
    const holder = sim.debugState.bodies.find((b) => b.id === target)!.owner_id!;
    expect(c.attacker_id).not.toBe(holder);
    expect(c.attacker_id).not.toBe(1);
    const order = { type: "send_fleet" as const, origin: res.composer!.origin!, target, ships: 5, troops: 6 };
    const p = sim.preview(order);
    expect(p.ok && p.preview.enabled).toBe(true);
    const fc = (p.ok ? p.preview.forecast : null) as BattleForecast;
    expect(fc.orbit).toMatchObject({ defence: c.ships * W.BASE_STRENGTH.ship, attacker_wins: true, defence_known: true });
    expect(fc.result).toBe("occupation");
    expect(sim.command(order).ok).toBe(true);
    const from = sim.debugState.next_event;
    // stage 12: the siege's escorts in rounds, then the holder's surface in rounds
    const won = () => {
      const x = sim.debugState.bodies.find((b) => b.id === target)!.contest;
      return x?.attacker_id === 1 && x.stage === "hold";
    };
    sim.runUntil(won, 400);
    const evs = since(sim, from).filter((e) => e.body === target);
    const arrived = evs.find((e) => e.kind === "fleet_arrived")!;
    const started = evs.find((e) => e.kind === "battle_started")!;
    expect([started.target_id, started.data, started.transit]).toEqual([c.attacker_id, { stage: "orbit" }, arrived.transit]);
    const orbit = evs.find((e) => e.kind === "orbit_won")!;
    expect([orbit.target_id, orbit.data]).toEqual([c.attacker_id, { stage: "orbit" }]);
    expect(orbit.text).toContain("Orbit secured.");
    const landing = evs.find((e) => e.kind === "landing_won")!;
    expect([landing.target_id, landing.data]).toEqual([holder, { stage: "surface" }]);
    const b = sim.debugState.bodies.find((x) => x.id === target)!;
    expect(b.owner_id).toBe(holder);
    expect(b.contest).toMatchObject({ attacker_id: 1, stage: "hold" });
    // the fight went as forecast
    expect(b.contest).toMatchObject({ ships: 5 - fc.orbit!.attacker_losses.ships, troops: 6 - fc.surface!.attacker_losses.troops });
    checkFrame(sim.frame(0), "three-party won");
  });

  it("a newcomer that loses in orbit thins the siege and leaves it in place", () => {
    const sim = new MockSim(PRESET_SEED);
    const res = applyPreset(sim, "tb-three-party-compose");
    const target = res.composer!.target!;
    const before = { ...sim.debugState.bodies.find((b) => b.id === target)!.contest! };
    // stage 12: an even fight goes to the defender, but rounds cost both sides
    const order = { type: "send_fleet" as const, origin: res.composer!.origin!, target, ships: before.ships, troops: 0 };
    const p = sim.preview(order);
    expect(p.ok ? (p.preview.forecast as BattleForecast).result : null).toBe("repelled_in_orbit");
    sim.command(order);
    const from = sim.debugState.next_event;
    sim.runUntil(() => since(sim, from).some((e) => e.kind === "orbit_lost" && e.body === target), 400);
    const c = sim.debugState.bodies.find((b) => b.id === target)!.contest!;
    expect(c.attacker_id).toBe(before.attacker_id);
    expect(c.ships).toBeLessThan(before.ships);
    expect(c.ships).toBeGreaterThan(0);
  });
});

describe("the player's exchange (stage 10: not a place's)", () => {
  const ORDER = [
    ["common", "volatiles"],
    ["common", "rare"],
    ["volatiles", "common"],
    ["volatiles", "rare"],
    ["rare", "common"],
    ["rare", "volatiles"],
  ];

  it("six offers at rate five, gated in the engine's words; trades in units received", () => {
    const sim = quietFour();
    const home = homeOf(sim, 1);
    let f = sim.frame(0);
    expect(f.exchange!.map((o) => [o.give, o.get])).toEqual(ORDER);
    expect(f.exchange!.every((o) => o.rate === 5 && !o.enabled && o.max === 0 && o.reason === "Reach Analytical to use the exchange.")).toBe(true);
    sim.debugTier(2);
    sim.debugState.stockpiles = { common: 600, volatiles: 180, rare: 4 };
    f = sim.frame(0);
    const offer = (give: string, get: string) => f.exchange!.find((o) => o.give === give && o.get === get)!;
    expect(offer("common", "rare")).toMatchObject({ enabled: true, max: 120, reason: null });
    expect(offer("volatiles", "common")).toMatchObject({ enabled: true, max: 36 });
    expect(offer("rare", "common")).toMatchObject({ enabled: false, max: 0, reason: "The exchange needs five units to buy one and room to receive it." });

    const trade = { type: "exchange" as const, give: "common" as const, get: "rare" as const, amount: 7 };
    const p = sim.preview(trade);
    expect(p.ok && p.preview).toMatchObject({ enabled: true, reason: null, cost: { common: 35, volatiles: 0, rare: 0 } });
    const from = sim.debugState.next_event;
    expect(sim.command(trade)).toEqual({ ok: true });
    expect(sim.debugState.stockpiles).toEqual({ common: 565, volatiles: 180, rare: 11 });
    const e = since(sim, from)[0]!;
    expect([e.kind, e.body, e.actor_id, e.text]).toEqual(["exchange_made", null, 1, "Traded 35 common for 7 rare."]);

    const fail = (cmd: Parameters<MockSim["command"]>[0]) => {
      const r = sim.command(cmd);
      return r.ok ? null : [r.code, r.message];
    };
    expect(fail({ ...trade, get: "common" })).toEqual(["invalid_exchange", "Choose two different materials."]);
    expect(fail({ ...trade, amount: 0 })).toEqual(["invalid_exchange", "Choose a positive amount within the exchange limit."]);
    expect(fail({ ...trade, amount: 114 })).toEqual(["invalid_exchange", "Choose a positive amount within the exchange limit."]);
    expect(fail({ ...trade, amount: 113 })).toBeNull();

    // cut off, the only world trades against its own stores, named in the event
    sim.debugCut(home.id, 40);
    sim.debugState.bodies.find((b) => b.id === home.id)!.local = { common: 50, volatiles: 0, rare: 0 };
    f = sim.frame(0);
    expect(offer("common", "rare")).toMatchObject({ enabled: true, max: 10 });
    expect(offer("volatiles", "common")).toMatchObject({ enabled: false, max: 0 });
    const cut = sim.debugState.next_event;
    expect(sim.command({ ...trade, amount: 2 })).toEqual({ ok: true });
    expect(since(sim, cut)[0]!.text).toBe(`${home.name}. Traded 10 common for 2 rare.`);
  });

  it("none in the opening; with the homeworld fallen it stays open against the pool", () => {
    expect(new MockSim(PRESET_SEED).frame(0).exchange).toBeNull();
    const r0 = new MockSim(PRESET_SEED).command({ type: "exchange", give: "common", get: "rare", amount: 1 });
    expect(r0.ok ? null : r0.message).toBe("This match has no exchange.");
    const sim = quietFour();
    sim.debugTier(2);
    const home = homeOf(sim, 1);
    sim.debugGive(sector(sim, home.id, "Frost").id, 1);
    sim.debugGive(sector(sim, home.id, "Cinder").id, 1);
    sim.debugForces(home.id, { ships: 0, troops: 0 });
    sim.debugContest(home.id, 4, "hold", { ships: 3, troops: 3 }, 1);
    sim.step(2);
    const f = sim.frame(0);
    expect(f.players[0]!.defeated).toBe(false);
    expect(f.exchange!.map((o) => [o.give, o.get])).toEqual(ORDER);
    expect(f.exchange!.find((o) => o.give === "common" && o.get === "rare")).toMatchObject({ enabled: true, rate: 5, max: Math.floor(f.stockpiles.common / 5) });
    const before = { ...sim.debugState.stockpiles };
    const from = sim.debugState.next_event;
    expect(sim.command({ type: "exchange", give: "common", get: "rare", amount: 2 })).toEqual({ ok: true });
    expect(sim.debugState.stockpiles).toEqual({ ...before, common: before.common - 10, rare: before.rare + 2 });
    // the player's, at no world in particular
    const e = since(sim, from)[0]!;
    expect([e.kind, e.body, e.text]).toEqual(["exchange_made", null, "Traded 10 common for 2 rare."]);
  });
});

describe("stage-6 intel: defence, intel_tick, unknown forecasts", () => {
  it("defence and intel_tick: yours always, others when seen, none when never seen", () => {
    const sim = quietFour();
    sim.step(30);
    const f = sim.frame(0);
    const home = view(f, homeOf(sim, 1).id);
    expect(home.defence).not.toBeNull();
    expect(home.intel_tick).toBe(f.tick);
    const far = view(f, homeOf(sim, 3).id);
    expect([far.defence, far.intel_tick]).toEqual([null, null]);
  });

  it("an opponent world taken out of sight after its survey: defence unknown, the forecast says so", () => {
    const sim = new MockSim(PRESET_SEED);
    const res = applyPreset(sim, "tb-unknown");
    const f = sim.frame(0);
    const b = view(f, res.select!);
    expect([b.owner, b.intel, b.in_sensor_range, b.defence, b.intel_tick]).toEqual(["rival", "surveyed", false, null, null]);
    const c = res.composer!;
    const p = sim.preview({ type: "send_fleet", origin: c.origin!, target: c.target!, ships: c.forces!.ships, troops: c.forces!.troops });
    expect(p.ok && p.preview.enabled).toBe(true);
    const fc = (p.ok ? p.preview.forecast : null) as BattleForecast;
    expect(fc.result).toBe("unknown");
    expect(fc.summary).toBe(W.UNKNOWN_SUMMARY);
    expect([fc.orbit?.defence_known, fc.surface?.defence_known]).toEqual([false, false]);
    // a raid's forecast is unknown too
    const raid = sim.preview({ type: "raid", target: c.target! });
    if (raid.ok && raid.preview.forecast) expect((raid.preview.forecast as BattleForecast).result).toBe("unknown");
    // the claim was reported, the defence reading voided
    expect(f.events.some((e) => e.kind === "rival_claimed" && e.body === res.select)).toBe(true);
  });

  it("a fleet needs a surveyed destination, in the engine's words", () => {
    const sim = quietFour();
    sim.debugState.bodies.find((b) => b.home_of === 1)!.forces = { ships: 2, troops: 0 };
    const p = sim.preview({ type: "send_fleet", origin: homeOf(sim, 1).id, target: homeOf(sim, 3).id, ships: 1, troops: 0 });
    expect(p.ok && [p.preview.enabled, p.preview.reason]).toEqual([false, "Survey the destination before sending a fleet."]);
  });
});

describe("sieges: holds, withdrawals and relief", () => {
  /** You hold the besieged furnace of the table mid-game, the hold just begun. */
  function holding() {
    const sim = new MockSim(PRESET_SEED);
    applyPreset(sim, "tb-three-party-compose");
    const target = furnace(sim).id;
    const home = homeOf(sim, 1).id;
    sim.command({ type: "send_fleet", origin: home, target, ships: 5, troops: 6 });
    sim.runUntil(() => sim.debugState.bodies.find((b) => b.id === target)!.contest?.attacker_id === 1, 200);
    return { sim, target, home };
  }

  it("hold_ticks stays through a reinforcement; the clock runs on", () => {
    const { sim, target, home } = holding();
    const tick0 = sim.debugState.tick;
    const c0 = view(sim.frame(0), target).contest!;
    expect(c0.hold_ticks).toBe(W.WAR.holdTicks);
    sim.command({ type: "send_fleet", origin: home, target, ships: 1, troops: 2 });
    const t = sim.debugState.transits.find((x) => x.owner_id === 1 && x.destination === target)!;
    sim.step(t.arrive_tick - sim.debugState.tick);
    const c1 = view(sim.frame(0), target).contest!;
    expect(c1.hold_ticks).toBe(c0.hold_ticks);
    expect(c1.remaining_ticks).toBe(c0.remaining_ticks! - (sim.debugState.tick - tick0));
    expect(c1.forces!.troops).toBe(c0.forces!.troops + 2);
  });

  it("taking the landing party away is a withdrawal, not a broken occupation", () => {
    const { sim, target, home } = holding();
    const c = view(sim.frame(0), target).contest!;
    const from = sim.debugState.next_event;
    const r = sim.command({ type: "send_fleet", origin: target, target: home, ships: 1, troops: c.forces!.troops });
    expect(r.ok).toBe(true);
    const evs = since(sim, from).filter((e) => e.body === target);
    expect(evs.map((e) => e.kind)).toEqual(["siege_withdrawn"]);
    expect([evs[0]!.text, evs[0]!.actor_id, evs[0]!.tone]).toEqual([`${furnace(sim).name}. The besieging fleet withdrew its forces.`, 1, "bad"]);
    expect(view(sim.frame(0), target).contest).toMatchObject({ stage: "blockade", hold_ticks: null, remaining_ticks: null });
    // the last ship leaving lifts the blockade, in the engine's words
    const from2 = sim.debugState.next_event;
    const left = view(sim.frame(0), target).contest!.forces!.ships;
    expect(sim.command({ type: "send_fleet", origin: target, target: home, ships: left, troops: 0 }).ok).toBe(true);
    const lifted = since(sim, from2).find((e) => e.kind === "blockade_lifted")!;
    expect([lifted.text, lifted.tone]).toEqual([`${furnace(sim).name}. The last blockading ship withdrew.`, "bad"]);
  });

  it("relief that lands and wins breaks the occupation", () => {
    const sim = quietFour();
    sim.step(60);
    const home = homeOf(sim, 1);
    const colony = sector(sim, home.id, "Frost");
    sim.debugGive(colony.id, 1);
    sim.debugForces(home.id, { ships: 6, troops: 8 });
    sim.debugContest(colony.id, 4, "hold", { ships: 2, troops: 2 });
    sim.step(1);
    const from = sim.debugState.next_event;
    sim.command({ type: "send_fleet", origin: home.id, target: colony.id, ships: 5, troops: 6 });
    sim.runUntil(() => !sim.debugState.bodies.find((b) => b.id === colony.id)!.contest, 200);
    const evs = since(sim, from).filter((e) => e.body === colony.id);
    const kinds = evs.map((e) => e.kind);
    expect(kinds).toContain("occupation_broken");
    expect(kinds).not.toContain("siege_withdrawn");
    const broken = evs.find((e) => e.kind === "occupation_broken")!;
    expect([broken.actor_id, broken.target_id, broken.tone]).toEqual([1, 4, "good"]);
    // stage 12: the relief wins orbit first, in the engine's words
    expect(evs.find((e) => e.kind === "blockade_lifted")?.text).toBe(`${colony.name}. Sovereign 1 facing Sovereign 4. Relief reopened orbit.`);
  });
});

describe("table presets", () => {
  const TABLE = PRESETS.filter((p) => p.group === "table");

  it("cover every state the brief asks for, as skirmishes", () => {
    expect(TABLE.map((p) => p.name)).toEqual([
      "tb-start",
      "tb-midgame",
      "tb-table",
      "tb-defeated",
      "tb-three-party",
      "tb-three-party-compose",
      "tb-you-defeated",
      "tb-won-model",
      "tb-won-sovereign",
      "tb-lost-model",
      "tb-exchange",
      "tb-exchange-closed",
      "tb-unknown",
    ]);
    expect(TABLE.every((p) => p.mode === "skirmish")).toBe(true);
  });

  for (const p of TABLE) {
    it(`${p.name} applies and shows what it promises`, () => {
      const sim = new MockSim(PRESET_SEED);
      const res = applyPreset(sim, p.name);
      const from = sim.debugState.next_event;
      if (res.after) sim.step(res.after);
      const f = sim.frame(0);
      // the start screen's preset is the one game's; the rest play the skirmish fixture
      checkFrame(f, p.name, res.start === "full" ? "full" : "skirmish");
      const sel = res.select === null ? null : view(f, res.select);
      if (res.select !== null) expect(sel).toBeDefined();
      const live = since(sim, from);
      const other = (id: number | null | undefined) => id != null && id !== 1;
      switch (p.name) {
        case "tb-start":
          expect(res).toEqual({ select: null, start: "full", rivals: ["easy", "standard", "aggressor"] });
          expect([f.tick, f.match.players]).toEqual([0, 4]);
          break;
        case "tb-midgame":
        case "tb-table": {
          expect(f.match.players).toBe(4);
          expect(res.table ?? false).toBe(p.name === "tb-table");
          // a siege between two others, in sensor cover
          expect(sel!.in_sensor_range).toBe(true);
          expect(other(sel!.owner_id) && other(sel!.contest?.attacker_id) && sel!.owner_id !== sel!.contest?.attacker_id).toBe(true);
          expect(sel!.contest!.stage).toBe("hold");
          expect(sel!.defence).not.toBeNull();
          // fleets in flight: yours and another's
          expect(f.transits.some((t) => t.kind === "fleet" && t.owner_id === 1)).toBe(true);
          expect(f.transits.some((t) => t.kind === "fleet" && other(t.owner_id))).toBe(true);
          // a far sector never seen
          expect(f.bodies.filter((b) => b.intel === "obscured" && b.owner_id === null && !b.in_sensor_range).length).toBeGreaterThan(10);
          expect(f.rival?.id).toBe(4);
          // the hold stands for a while; its end is a capture the viewer sees
          const left = sel!.contest!.remaining_ticks!;
          expect(left).toBeGreaterThan(80);
          const before = sim.debugState.next_event;
          sim.step(left - 1);
          expect(view(sim.frame(0), res.select!).contest).not.toBeNull();
          sim.step(2);
          const g = sim.frame(0);
          expect(g.match.outcome).toBeNull();
          const took = since(sim, before).find((e) => e.kind === "foreign_world_captured")!;
          expect([took.body, took.actor_id, took.target_id]).toEqual([res.select, sel!.contest!.attacker_id, sel!.owner_id]);
          expect(view(g, res.select!).owner_id).toBe(sel!.contest!.attacker_id);
          break;
        }
        case "tb-defeated": {
          // stage 10: out the moment the last world fell, the taker named
          const out = live.find((e) => e.kind === "player_defeated")!;
          expect(out.tone).toBe("info");
          expect(out.target_id).not.toBeNull();
          const row = f.players.find((x) => x.id === out.actor_id)!;
          expect([row.defeated, row.worlds]).toEqual([true, 0]);
          // its last world is the taker's, in your forward colony's cover
          expect(sel!.in_sensor_range).toBe(true);
          expect(sel!.owner_id).toBe(out.target_id);
          expect(sel!.traits?.remnant ?? false).toBe(false);
          expect(sel!.contest).toBeNull();
          break;
        }
        case "tb-three-party": {
          const t = f.transits.find((x) => x.owner_id === 1 && x.destination === res.select)!;
          expect(t.arrive_tick - f.tick).toBe(40);
          expect(other(sel!.owner_id) && other(sel!.contest?.attacker_id)).toBe(true);
          expect(sel!.contest!.remaining_ticks!).toBeGreaterThan(40);
          break;
        }
        case "tb-three-party-compose": {
          const c = res.composer!;
          expect(c.target).toBe(res.select);
          const pv = sim.preview({ type: "send_fleet", origin: c.origin!, target: c.target!, ships: c.forces!.ships, troops: c.forces!.troops });
          const fc = (pv.ok ? pv.preview.forecast : null) as BattleForecast;
          expect(fc.orbit!.defence).toBe(sel!.contest!.forces!.ships * W.BASE_STRENGTH.ship);
          expect(fc.result).toBe("occupation");
          break;
        }
        case "tb-you-defeated":
          expect(res.showEndCard).toBe(true);
          expect(f.match.outcome).toMatchObject({ winner: "rival", winner_id: f.rival!.id, path: "conquest" });
          expect(f.players[0]!.defeated).toBe(true);
          expect(f.match.outcome!.worlds).toHaveLength(4);
          break;
        case "tb-won-model":
          expect(res.showEndCard).toBe(true);
          expect(f.match.outcome).toMatchObject({ winner: "you", winner_id: 1, path: "model" });
          expect(f.match.players).toBe(4);
          break;
        case "tb-won-sovereign":
          expect(res.showEndCard).toBe(true);
          expect(f.match.outcome).toMatchObject({ winner: "you", winner_id: 1, path: "conquest" });
          expect(f.players.slice(1).every((x) => x.defeated)).toBe(true);
          expect(f.match.players).toBe(4);
          break;
        case "tb-lost-model":
          expect(res.showEndCard).toBe(true);
          expect(f.match.players).toBe(3);
          expect(f.match.outcome).toMatchObject({ winner: "rival", winner_id: f.rival!.id, path: "model" });
          break;
        case "tb-exchange": {
          const o = f.exchange!.find((x) => x.give === res.exchange!.give && x.get === res.exchange!.get)!;
          expect(o.enabled).toBe(true);
          expect(f.income.rare).toBe(0);
          expect(f.stockpiles.rare).toBeLessThan(10);
          expect(f.model.tier).toBe(2);
          break;
        }
        case "tb-exchange-closed":
          expect(f.exchange!.every((o) => !o.enabled && o.reason === "Reach Analytical to use the exchange.")).toBe(true);
          break;
        case "tb-unknown":
          expect(f.match.players).toBe(2);
          expect(sel!.defence).toBeNull();
          break;
      }
    });
  }
});

describe("two seats as before", () => {
  it("the old system, one rival, the same numbers in the roster", () => {
    const sim = new MockSim(PRESET_SEED, "skirmish");
    const f = sim.frame(0);
    expect(f.bodies).toHaveLength(generateSkirmish(PRESET_SEED).length);
    expect(f.match.players).toBe(2);
    expect(f.players.map((p) => [p.id, p.colour, p.name, p.personality])).toEqual([
      [1, 0, "Sovereign 1", null],
      [2, 1, "Sovereign 2", "easy"],
    ]);
    expect(f.rival?.id).toBe(2);
  });

  it("a save from before stage 10 is refused, in the engine's words", () => {
    const sim = new MockSim(PRESET_SEED, "skirmish");
    sim.step(40);
    const st = JSON.parse(sim.save()) as { version?: number };
    delete st.version;
    const old = new MockSim(1);
    expect(() => old.load(JSON.stringify(st))).toThrow("This save is from an earlier version of the game.");
    // the same save, current, loads and plays on the same
    const now = new MockSim(1);
    now.load(sim.save());
    expect(now.frame(0)).toEqual(sim.frame(0));
    sim.step(300);
    now.step(300);
    expect(now.frame(0)).toEqual(sim.frame(0));
  });
});

describe("every opponent is a target", () => {
  it("raid, assault, survey and strike reach any opponent's world, and land on its holder", () => {
    const sim = new MockSim(PRESET_SEED, "full", FOUR);
    sim.debugQuietRival();
    sim.debugHoldFire();
    sim.debugCalm();
    sim.step(120);
    const home = homeOf(sim, 1);
    for (const f of ["Spark", "Cinder", "Frost", "Flint", "Cirrus"]) sim.debugGive(sector(sim, home.id, f).id, 1);
    sim.debugTier(2);
    sim.grant({ common: 5000, volatiles: 5000, rare: 5000 });
    sim.debugLevel(home.id, "shipyard_ring", 1);
    sim.debugLevel(home.id, "military_works", 1);
    sim.debugForces(home.id, { ships: 6, troops: 8 });
    sim.debugArsenal(home.id, 2, 4);
    // two worlds in cover held by two different opponents, both surveyed
    const ember = furnace(sim);
    const belt = sector(sim, home.id, "Amber Belt");
    sim.debugGive(ember.id, 2, { survey: true });
    sim.debugGive(belt.id, 4, { survey: true });
    // the orbits are faster (stage 10C): wait until both are in your cover
    sim.runUntil(() => sim.debugCovered(ember.id, sim.debugState.tick) && sim.debugCovered(belt.id, sim.debugState.tick), 3000);
    sim.step(1);
    let f = sim.frame(0);
    for (const [b, holder] of [
      [ember, 2],
      [belt, 4],
    ] as const) {
      const v = view(f, b.id);
      expect([v.owner, v.owner_id, v.in_sensor_range]).toEqual(["rival", holder, true]);
      expect(v.raid?.enabled, `${b.name} raid`).toBe(true);
      expect(v.assault, `${b.name} assault`).not.toBeNull();
      const strike = sim.preview({ type: "launch_strike", origin: home.id, target: b.id, warheads: 2, yield: "cripple" });
      expect(strike.ok && strike.preview.enabled, `${b.name} strike`).toBe(true);
      const fleet = sim.preview({ type: "send_fleet", origin: home.id, target: b.id, ships: 2, troops: 2 });
      expect(fleet.ok && (fleet.preview.forecast as BattleForecast).orbit?.defence_known !== false).toBe(true);
    }
    // a raid on the fourth player's belt cuts its relay: the target is that player
    const from = sim.debugState.next_event;
    expect(sim.command({ type: "raid", target: belt.id }).ok).toBe(true);
    sim.runUntil(() => !sim.debugState.transits.some((t) => t.owner_id === 1 && t.kind === "raid"), 200);
    const cut = since(sim, from).find((e) => e.kind === "relay_cut" || e.kind === "raid_repelled")!;
    expect([cut.actor_id, cut.target_id, cut.body]).toEqual([1, 4, belt.id]);
    // a survey of an unseen opponent home reveals its holder and its seat
    const vega = homeOf(sim, 3);
    sim.debugState.bodies.find((b) => b.id === vega.id)!.intel = "obscured";
    f = sim.frame(0);
    expect(view(f, vega.id).owner_id).toBeNull();
    sim.debugLaunch("survey", home.id, vega.id, 2, 1);
    sim.step(3);
    f = sim.frame(0);
    expect([view(f, vega.id).owner_id, view(f, vega.id).is_home, f.players[2]!.home]).toEqual([3, false, vega.id]);
    expect(view(f, vega.id).defence).not.toBeNull();
    checkFrame(f, "targets", "full");
  });
});
