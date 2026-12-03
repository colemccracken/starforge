/**
 * Stage 12 in the mock: battles fought in rounds by the engine's kernel
 * (crates/starforge-core/src/war_rounds.rs, ported in rounds.ts), with
 * stances, retreat, evacuation, relief and a landing order, and mines that
 * retool when they switch material. Mirrors the engine's war_tests where it
 * can.
 */
import { describe, expect, it } from "vitest";
import type { Body, Contest, Engagement, Forces, Frame, GameEvent, Material } from "../contract";
import { checkFrame } from "./frameCheck";
import { MockSim } from "./mock";
import { PRESETS, PRESET_SEED, applyPreset } from "./presets";
import * as K from "./rounds";
import * as R from "./rules";
import * as W from "./war";
import { forecastOf } from "../../lib/war";

const frame = (sim: MockSim): Frame => sim.frame(0);
const view = (sim: MockSim, id: number): Body => frame(sim).bodies.find((b) => b.id === id)!;
const contest = (sim: MockSim, id: number): Contest => view(sim, id).contest!;
const eng = (sim: MockSim, id: number): Engagement => contest(sim, id).engagement!;
const since = (sim: MockSim, from: number): GameEvent[] => sim.frame(from).events;
const raw = (sim: MockSim, id: number) => sim.debugState.bodies.find((b) => b.id === id)!;

function preset(name: string) {
  const sim = new MockSim(PRESET_SEED);
  const res = applyPreset(sim, name);
  return { sim, res };
}

/**
 * The war preset's home and nearest rival colony; your fleet of `ships` and
 * `troops` sent there by an ordinary order against `def`, stopped at its
 * arrival (before the first volley), as the engine's `engage`.
 */
function engage(ships: number, troops: number, def: Forces, opts: { lattice?: number; ground?: number } = {}) {
  const { sim, res } = preset("war-compose-win");
  sim.debugHoldFire();
  const home = res.composer!.origin!;
  const target = res.composer!.target!;
  sim.debugLevel(home, "shipyard_ring", 3);
  sim.debugLevel(home, "military_works", 2);
  sim.debugForces(target, def);
  if (opts.lattice) sim.debugLevel(target, "defense_lattice", opts.lattice);
  if (opts.ground) sim.debugLevel(target, "ground_defense_site", opts.ground);
  sim.debugForces(home, { ships, troops });
  sim.debugSee(target);
  expect(sim.command({ type: "send_fleet", origin: home, target, ships, troops })).toEqual({ ok: true });
  sim.runUntil(() => !!view(sim, target).contest, 300);
  return { sim, home, target };
}

describe("the round kernel (the engine's war_rounds)", () => {
  it("straight fights terminate with the strength verdict", () => {
    for (let a = 1; a <= 20; a++) {
      for (let d = 0; d <= 20; d++) {
        for (const fixed of [0, 12, 22, 44]) {
          for (const [au, du] of [
            [10, 10],
            [12, 20],
            [20, 12],
          ] as const) {
            const r = K.resolve({
              lines: [
                { units: a, unit: au, fixed: 0, stance: "steady" },
                { units: d, unit: du, fixed, stance: "steady" },
              ],
              remainder: [0, 0],
            });
            expect(r.win, `${a}x${au} v ${d}x${du}+${fixed}`).toBe(a * au > d * du + fixed);
            expect(r.rounds).toBeLessThanOrEqual(a + d + 1);
            if (a * au >= 3 * (d * du + fixed)) expect(r.rounds).toBe(1);
          }
        }
      }
    }
  });

  it("an even fight goes to the defender in about thirty ticks; a press turns it, a counter-press turns it back", () => {
    const line = (units: number, stance: K.Line["stance"] = "steady"): K.Line => ({ units, unit: 10, fixed: 0, stance });
    const steady = K.resolve({ lines: [line(6), line(6)], remainder: [0, 0] });
    expect([steady.win, steady.rounds * K.ROUND_TICKS]).toEqual([false, 30]);
    const press = K.resolve({ lines: [line(6, "press"), line(6)], remainder: [0, 0] });
    expect(press.win).toBe(true);
    expect(press.rounds).toBeLessThan(steady.rounds);
    expect(K.resolve({ lines: [line(6, "press"), line(6, "press")], remainder: [0, 0] }).win).toBe(false);
  });

  it("a volley carries its residue and never takes more units than a line has", () => {
    const x: K.Exchange = {
      lines: [
        { units: 6, unit: 10, fixed: 0, stance: "steady" },
        { units: 6, unit: 10, fixed: 0, stance: "steady" },
      ],
      remainder: [0, 0],
    };
    const first = K.volley(x);
    expect(first).toEqual({ losses: { attacker_lost: 1, defender_lost: 1 }, winner: null });
    expect(x.remainder).toEqual([200, 200]);
    expect(K.hits({ units: 50, unit: 10, fixed: 0, stance: "steady" }, { units: 2, unit: 10, fixed: 0, stance: "steady" }, 0)[0]).toBe(2);
  });

  it("forecasts state their fighting time: whole rounds per stage, none where nothing defends", () => {
    const f = W.battle({ ships: 6, troops: 4 }, { ships: 6, troops: 2, lattice: 0, fixed: 0 }, 96);
    expect(f.orbit!.ticks).toBe(30);
    expect(W.stage("ships", 3, 0, 10, 10, 0).ticks).toBe(0);
    const won = W.battle({ ships: 4, troops: 6 }, { ships: 1, troops: 2, lattice: 0, fixed: 0 }, 96);
    expect([won.result, won.orbit!.ticks % K.ROUND_TICKS, won.surface!.ticks % K.ROUND_TICKS]).toEqual(["occupation", 0, 0]);
    expect(W.summary(won, { ships: 4, troops: 6 })).toContain(`Expected fighting time ${won.orbit!.ticks + won.surface!.ticks} ticks. Flights cannot be recalled.`);
  });
});

describe("battles in rounds", () => {
  it("an orbit battle begins on arrival, fights a round every five ticks, and both sides' stances change the outcome", () => {
    const { sim, target } = engage(6, 2, { ships: 6, troops: 0 });
    const from = sim.debugState.next_event - 3;
    const first = eng(sim, target);
    expect([first.stage, first.rounds, first.next_round_ticks, first.round_ticks, first.last_round]).toEqual(["orbit", 0, 5, 5, null]);
    expect(first.forecast).toEqual({ winner: "defender", ticks: 30 });
    expect([first.attacker.units, first.defender.units, first.attacker.strength, first.defender.strength]).toEqual([6, 6, 60, 60]);
    expect(contest(sim, target)).toMatchObject({ attacker: "you", stage: "orbit_battle", forces: { ships: 6, troops: 2 } });
    // the world keeps its relay until orbit falls
    expect(raw(sim, target).connected).toBe(true);
    const started = since(sim, from).find((e) => e.kind === "battle_started")!;
    expect([started.text, started.data, started.actor_id, started.target_id]).toEqual([`${view(sim, target).name}. Sovereign 1 facing Sovereign 2. The Orbit battle began.`, { stage: "orbit" }, 1, 2]);
    expect(started.transit).not.toBeNull();
    sim.step(first.next_round_ticks - 1);
    expect(eng(sim, target)).toMatchObject({ rounds: 0, next_round_ticks: 1 });
    sim.step(1);
    const steady = eng(sim, target);
    expect([steady.rounds, steady.last_round, steady.next_round_ticks]).toEqual([1, { attacker_lost: 1, defender_lost: 1 }, 5]);
    const round = since(sim, from).find((e) => e.kind === "battle_round")!;
    expect([round.text.endsWith("Round 1 cost the attackers 1 and the defenders 1."), round.data, round.tone]).toEqual([true, { stage: "orbit", attacker_lost: 1, defender_lost: 1 }, "info"]);
    // pressing from the next round turns the fight
    const at = sim.debugState.next_event;
    expect(sim.command({ type: "set_stance", body: target, stance: "press" })).toEqual({ ok: true });
    const pressed = eng(sim, target);
    expect([pressed.rounds, pressed.attacker.stance, pressed.forecast.winner]).toEqual([1, "press", "attacker"]);
    expect(contest(sim, target).options!.stance).toEqual({ current: "press", enabled: true, reason: null });
    const order = since(sim, at).find((e) => e.kind === "stance_changed")!;
    expect([order.text.endsWith("Sovereign 1 facing Sovereign 2. Ordered Press for the next round."), order.data]).toEqual([true, { stage: "orbit" }]);
    // the defender pressing back would turn it again (a scripted opponent stays steady: set it by hand)
    const counter = new MockSim(PRESET_SEED);
    counter.load(sim.save());
    raw(counter, target).battle!.stance[1] = "press";
    expect(eng(counter, target).forecast.winner).toBe("defender");
    counter.step(eng(counter, target).forecast.ticks);
    expect(since(counter, at).some((e) => e.kind === "orbit_lost")).toBe(true);
    expect(view(counter, target).contest).toBeNull();
    // as forecast: orbit falls on the forecast tick, the relay goes dark, and the troops (unopposed) take the surface
    const left = eng(sim, target).forecast.ticks;
    sim.step(left - 1);
    expect(view(sim, target).contest!.stage).toBe("orbit_battle");
    sim.step(1);
    const evs = since(sim, at).map((e) => e.kind);
    expect(evs).toEqual(expect.arrayContaining(["orbit_won", "blockade_started", "landing_won", "occupation_started"]));
    expect(raw(sim, target).connected).toBe(false);
    expect(contest(sim, target)).toMatchObject({ stage: "hold", engagement: null, remaining_ticks: W.WAR.holdTicks, hold_ticks: W.WAR.holdTicks });
    checkFrame(frame(sim), "orbit battle won");
  });

  it("reinforcements and finished defences count from the next round", () => {
    const { sim, home, target } = engage(6, 0, { ships: 6, troops: 0 });
    // more ships for both sides, arriving between rounds
    const at = sim.debugState.next_event;
    sim.debugArrive(target, "you", { ships: 3, troops: 0 });
    sim.debugArrive(target, "rival", { ships: 2, troops: 0 });
    sim.debugLevel(target, "defense_lattice", 1);
    const e = eng(sim, target);
    expect([e.rounds, e.attacker.units, e.defender.units, e.defender.fixed]).toEqual([0, 9, 8, W.WAR.latticePerLevel]);
    const joined = since(sim, at).filter((x) => x.kind === "battle_reinforced");
    expect(joined.map((x) => [x.actor_id, x.data])).toEqual([
      [1, { stage: "orbit" }],
      [2, { stage: "orbit" }],
    ]);
    expect(joined[0]!.text.endsWith("Sovereign 1 facing Sovereign 2. 3 warships joined the battle.")).toBe(true);
    // a fleet bound for a battle it fights in flies at once, and its forecast is the battle's with it joined
    sim.debugForces(home, { ships: 2, troops: 0 });
    const p = sim.preview({ type: "send_fleet", origin: home, target, ships: 2, troops: 0 });
    if (!p.ok) throw new Error(p.message);
    expect(p.preview.detail).not.toMatch(/musters/);
    const fc = forecastOf(p.preview.forecast)!;
    expect(fc.summary).toMatch(/^If the reinforcements join the next round, your side (wins|loses) the Orbit stage in \d+ ticks\.$/);
    expect(fc.orbit!.attack).toBe(11 * 10);
    expect(fc.surface).toBeNull();
    sim.step(5);
    expect(eng(sim, target).rounds).toBe(1);
  });

  it("a landing that fails leaves the escorts in orbit; fresh troops wait aboard until you order the landing", () => {
    const { sim, home, target } = engage(4, 1, { ships: 0, troops: 2 });
    sim.runUntil(() => raw(sim, target).contest?.deferred === true, 100);
    expect(contest(sim, target)).toMatchObject({ stage: "blockade", engagement: null });
    expect(contest(sim, target).options!.land).toBeNull();
    sim.debugArrive(target, "you", { ships: 1, troops: 4 });
    const c = contest(sim, target);
    expect([c.stage, c.forces, c.options!.land]).toEqual(["blockade", { ships: 5, troops: 4 }, { enabled: true, reason: null }]);
    // the attack forecast says the troops wait
    sim.debugForces(home, { ships: 1, troops: 1 });
    const send = sim.preview({ type: "send_fleet", origin: home, target, ships: 1, troops: 1 });
    expect(send.ok && forecastOf(send.preview.forecast)!.summary.endsWith(" Troops wait aboard until you order a landing.")).toBe(true);
    const land = { type: "land" as const, body: target };
    const p = sim.preview(land);
    if (!p.ok) throw new Error(p.message);
    const fc = forecastOf(p.preview.forecast)!;
    expect([p.preview.enabled, fc.result, p.preview.ticks]).toEqual([true, "occupation", fc.surface!.ticks]);
    expect(sim.command(land)).toEqual({ ok: true });
    expect(eng(sim, target)).toMatchObject({ stage: "surface", rounds: 0, forecast: { winner: "attacker" } });
    sim.step(eng(sim, target).forecast.ticks);
    expect(contest(sim, target).stage).toBe("hold");
    // nothing waits aboard any more
    expect(sim.command(land)).toEqual({ ok: false, code: "military_order", message: "No troops are awaiting a landing order here." });
  });

  it("the attacker retreats under one parting volley, at once, to its nearest world; the garrison keeps its own", () => {
    const { sim, target } = engage(6, 3, { ships: 6, troops: 2 });
    const option = contest(sim, target).options!.retreat!;
    expect(option).toMatchObject({ enabled: true, reason: null });
    const p = sim.preview({ type: "retreat", body: target });
    expect(p.ok && [p.preview.enabled, p.preview.ticks]).toEqual([true, option.ticks]);
    const at = sim.debugState.next_event;
    expect(sim.command({ type: "retreat", body: target })).toEqual({ ok: true });
    const t = sim.debugState.transits.find((x) => x.owner_id === 1 && x.origin === target)!;
    expect([t.depart_tick, t.destination, t.forces, t.arrive_tick - sim.debugState.tick]).toEqual([sim.debugState.tick, option.destination, { ships: 5, troops: 3 }, option.ticks]);
    expect(raw(sim, target).forces).toEqual({ ships: 6, troops: 2 });
    expect(view(sim, target).contest).toBeNull();
    const evs = since(sim, at);
    const parting = evs.find((e) => e.kind === "battle_round")!;
    expect([parting.text.endsWith("Parting fire struck the withdrawing force."), parting.data]).toEqual([true, { stage: "orbit", attacker_lost: 1, defender_lost: 0 }]);
    const gone = evs.find((e) => e.kind === "battle_retreat")!;
    expect(gone.text.endsWith(`Sovereign 1 facing Sovereign 2. Withdrew 5 warships and 3 ground forces to ${view(sim, option.destination!).name}.`)).toBe(true);
    expect(sim.command({ type: "retreat", body: target })).toEqual({ ok: false, code: "military_order", message: "Only an attacking fleet here can retreat." });
    const before = { ...(raw(sim, option.destination!).forces ?? { ships: 0, troops: 0 }) };
    sim.step(option.ticks!);
    expect(raw(sim, option.destination!).forces).toEqual({ ships: before.ships + 5, troops: before.troops + 3 });
    checkFrame(frame(sim), "retreated");
  });

  it("a besieger retreats from its siege under the garrison's fire", () => {
    const { sim, res } = preset("war-blockading");
    const target = res.select!;
    sim.debugForces(target, { ships: 6, troops: 2 });
    const route = contest(sim, target).options!.retreat!;
    expect(sim.command({ type: "retreat", body: target })).toEqual({ ok: true });
    // six warships fire on the three leaving: one lost
    expect(sim.debugState.transits.find((x) => x.owner_id === 1 && x.origin === target)!.forces).toEqual({ ships: 2, troops: 0 });
    expect(raw(sim, target).connected).toBe(true);
    expect(route.destination).not.toBeNull();
  });

  it("a defender leaving a battle takes one volley on the way out, and says so", () => {
    const { sim, res } = preset("war-battle-defend");
    const colony = res.select!;
    const home = frame(sim).bodies.find((b) => b.is_home && b.owner === "you")!.id;
    const e = eng(sim, colony);
    const leaving = view(sim, colony).forces!.ships;
    const x: K.Line = { units: e.attacker.units, unit: 10, fixed: 0, stance: e.attacker.stance };
    const [hits] = K.hits(x, { units: leaving, unit: 10, fixed: e.defender.fixed, stance: e.defender.stance }, raw(sim, colony).battle!.remainder[1]);
    const at = sim.debugState.next_event;
    expect(sim.command({ type: "send_fleet", origin: colony, target: home, ships: leaving, troops: 0 })).toEqual({ ok: true });
    const ev = since(sim, at).find((x) => x.kind === "battle_retreat")!;
    expect([ev.text.endsWith(`Evacuated under fire, losing ${hits} units.`), ev.data, ev.actor_id, ev.target_id]).toEqual([true, { stage: "orbit", attacker_lost: 0, defender_lost: hits }, 1, 2]);
    const out = sim.debugState.transits.filter((t) => t.owner_id === 1 && t.origin === colony);
    expect(out.map((t) => t.forces)).toEqual(leaving - hits > 0 ? [{ ships: leaving - hits, troops: 0 }] : []);
    // the defender has no retreat: only an attacker breaks off that way
    expect(contest(sim, colony).options!.retreat).toBeNull();
    expect(sim.command({ type: "retreat", body: colony })).toEqual({ ok: false, code: "military_order", message: "Only an attacking fleet here can retreat." });
  });

  it("a relief is the attacker: the hold runs while it fights the escorts, stops once orbit is won, and its troops then fight the occupiers", () => {
    const { sim, res } = preset("war-battle-relief");
    const colony = res.select!;
    const c = contest(sim, colony);
    expect([c.attacker_id, c.stage, c.engagement!.defender.id, view(sim, colony).owner]).toEqual([1, "orbit_battle", 2, "you"]);
    const left = c.remaining_ticks!;
    sim.step(1);
    expect(contest(sim, colony).remaining_ticks).toBe(left - 1);
    const at = sim.debugState.next_event;
    sim.step(eng(sim, colony).forecast.ticks);
    const evs = since(sim, at);
    const lifted = evs.find((e) => e.kind === "blockade_lifted")!;
    expect([lifted.text.endsWith("Sovereign 1 facing Sovereign 2. Relief reopened orbit."), lifted.tone, lifted.data]).toEqual([true, "good", { stage: "orbit" }]);
    // the occupiers are cut off: their clock stops, the relay returns, and the relief's troops land on them
    const now = contest(sim, colony);
    expect([now.attacker_id, now.stage, now.engagement!.stage]).toEqual([1, "surface_battle", "surface"]);
    const frozen = now.remaining_ticks;
    sim.step(1);
    expect(contest(sim, colony).remaining_ticks).toBe(frozen);
    expect(raw(sim, colony).connected).toBe(true);
    checkFrame(frame(sim), "relief on the surface");
    sim.step(eng(sim, colony).forecast.ticks);
    const end = since(sim, at).map((e) => e.kind);
    expect(end.includes("occupation_broken") || end.includes("landing_lost")).toBe(true);
  });
});

describe("orders and their refusals", () => {
  it("stance orders are checked as the engine checks them", () => {
    const { sim, res } = preset("war-battle-orbit");
    const target = res.select!;
    const quiet = frame(sim).bodies.find((b) => b.owner === "you" && !b.contest)!.id;
    expect(sim.command({ type: "set_stance", body: quiet, stance: "press" })).toEqual({ ok: false, code: "military_order", message: "No active battle for your forces here." });
    expect(sim.command({ type: "set_stance", body: target, stance: "steady" })).toEqual({ ok: false, code: "military_order", message: "This stance is already ordered." });
    const p = sim.preview({ type: "set_stance", body: target, stance: "steady" });
    expect(p.ok && [p.preview.enabled, p.preview.reason]).toEqual([false, "This stance is already ordered."]);
    expect(sim.command({ type: "set_stance", body: target, stance: "press" })).toEqual({ ok: true });
    expect(sim.command({ type: "retreat", body: quiet })).toEqual({ ok: false, code: "military_order", message: "Only an attacking fleet here can retreat." });
    expect(sim.command({ type: "land", body: target })).toEqual({ ok: false, code: "military_order", message: "No troops are awaiting a landing order here." });
  });

  it("an attacker in a battle leaves only by retreat", () => {
    const { sim, res } = preset("war-battle-surface");
    const target = res.select!;
    const home = frame(sim).bodies.find((b) => b.is_home && b.owner === "you")!.id;
    const p = sim.preview({ type: "send_fleet", origin: target, target: home, ships: 1, troops: 0 });
    expect(p.ok && [p.preview.enabled, p.preview.reason]).toEqual([false, "Use retreat to break off this engagement."]);
  });

  it("the match over, no order is offered", () => {
    const { sim, res } = preset("war-battle-orbit");
    sim.debugOutcome("rival", "model");
    const o = contest(sim, res.select!).options!;
    expect([o.retreat!.enabled, o.retreat!.reason, o.stance.enabled, o.stance.reason]).toEqual([false, "The match has ended.", false, "The match has ended."]);
  });
});

describe("mines retool when they switch", () => {
  const mineWorlds = (sim: MockSim) => frame(sim).bodies.filter((b) => b.owner === "you" && b.mining?.length);

  it("a switch pauses the mine for ten ticks, counting down; switching again restarts it; the active material needs none", () => {
    const { sim, res } = preset("mine-choice");
    const forge = res.select!;
    const opts = view(sim, forge).mining!;
    expect(opts.map((o) => [o.material, o.retool_ticks])).toEqual(opts.map((o) => [o.material, o.active ? 0 : R.RETOOL_TICKS]));
    const p = sim.preview({ type: "set_mining", body: forge, material: "rare" });
    expect(p.ok && [p.preview.enabled, p.preview.ticks]).toEqual([true, R.RETOOL_TICKS]);
    const same = sim.preview({ type: "set_mining", body: forge, material: opts.find((o) => o.active)!.material });
    expect(same.ok && same.preview.ticks).toBe(0);
    const stock = sim.debugState.stockpiles.rare;
    expect(sim.command({ type: "set_mining", body: forge, material: "rare" })).toEqual({ ok: true });
    expect(view(sim, forge).retooling_ticks).toBe(R.RETOOL_TICKS);
    sim.step(4);
    expect(view(sim, forge).retooling_ticks).toBe(R.RETOOL_TICKS - 4);
    expect(view(sim, forge).output!.income).toEqual({ common: 0, volatiles: 0, rare: 0 });
    // switching again restarts the count
    expect(sim.command({ type: "set_mining", body: forge, material: "volatiles" as Material })).toEqual({ ok: true });
    expect(view(sim, forge).retooling_ticks).toBe(R.RETOOL_TICKS);
    expect(sim.command({ type: "set_mining", body: forge, material: "rare" })).toEqual({ ok: true });
    sim.step(R.RETOOL_TICKS - 1);
    expect(view(sim, forge).retooling_ticks).toBe(1);
    sim.step(1);
    expect(view(sim, forge).retooling_ticks).toBeNull();
    expect(sim.debugState.stockpiles.rare).toBe(stock);
    expect(view(sim, forge).output!.income.rare).toBeGreaterThan(0);
    checkFrame(frame(sim), "retooled", "full");
  });

  it("a harvest platform keeps producing while the mine retools", () => {
    const { sim, res } = preset("mine-choice");
    const forge = res.select!;
    sim.debugLevel(forge, "harvest_platform", 1);
    sim.step(1);
    const before = view(sim, forge).output!.income;
    expect(sim.command({ type: "set_mining", body: forge, material: "rare" })).toEqual({ ok: true });
    const during = view(sim, forge).output!.income;
    expect(during.common).toBe(W.WAR.harvestPerLevel);
    expect(during.volatiles).toBeGreaterThan(0);
    expect(during.rare).toBe(0);
    expect(before.common).toBeGreaterThan(during.common);
  });

  it("a new mine starts at once", () => {
    const { sim } = preset("mine-choice");
    sim.grant({ common: 5000, volatiles: 5000, rare: 5000 });
    // a colony whose mine was torn down long ago
    const site = frame(sim).bodies.find((b) => b.owner === "you" && !b.is_home && b.mining?.length)!;
    sim.debugLevel(site.id, "mining_site", 0);
    sim.step(1);
    const bare = view(sim, site.id);
    expect([bare.mining, bare.retooling_ticks]).toEqual([null, null]);
    expect(sim.command({ type: "upgrade", body: bare.id, infra: "mining_site" })).toEqual({ ok: true });
    sim.runUntil(() => view(sim, bare.id).infrastructure!.find((i) => i.kind === "mining_site")!.level === 1, 200);
    expect(view(sim, bare.id).retooling_ticks).toBeNull();
    expect(mineWorlds(sim).some((b) => b.id === bare.id)).toBe(true);
  });
});

describe("saves", () => {
  it("a save mid-battle plays on exactly as before", () => {
    const { sim, res } = preset("war-battle-orbit");
    const copy = new MockSim(PRESET_SEED);
    copy.load(sim.save());
    sim.step(40);
    copy.step(40);
    expect(frame(copy).bodies.find((b) => b.id === res.select)).toEqual(frame(sim).bodies.find((b) => b.id === res.select));
  });

  it("an older save without battles, waiting fleets or retooling loads and plays on", () => {
    const { sim } = preset("war-holding");
    const snap = JSON.parse(sim.save()) as { bodies: Array<Record<string, unknown>> };
    for (const b of snap.bodies) {
      delete b.battle;
      delete b.waiting;
      delete b.suspended;
      delete b.retool;
      const c = b.contest as Record<string, unknown> | null | undefined;
      if (c) delete c.deferred;
    }
    const old = new MockSim();
    old.load(JSON.stringify(snap));
    old.step(10);
    checkFrame(frame(old), "older save");
    expect(frame(old).bodies.every((b) => b.retooling_ticks === null)).toBe(true);
  });
});

describe("stage 12 presets", () => {
  const names = ["war-battle-orbit", "war-battle-surface", "war-battle-defend", "war-battle-relief", "war-landing-wait", "mine-retooling"];

  it("are listed with notes, in their groups", () => {
    for (const n of names) {
      const p = PRESETS.find((x) => x.name === n)!;
      expect(p, n).toBeDefined();
      expect(p.group).toBe(n === "mine-retooling" ? "stage10" : "war");
      expect(p.note.length).toBeGreaterThan(20);
    }
  });

  for (const n of names) {
    it(`${n} produces a contract-valid frame`, () => {
      const { sim, res } = preset(n);
      expect(res.select).not.toBeNull();
      checkFrame(frame(sim), n, PRESETS.find((p) => p.name === n)!.mode === "full" ? "full" : "skirmish");
    });
  }

  /** Not decided next round: more than one round of fighting forecast. */
  const running = (e: Engagement) => e.forecast.ticks > e.next_round_ticks;

  it("war-battle-orbit: an even fight for orbit, two rounds in, that a press would turn", () => {
    const { sim, res } = preset("war-battle-orbit");
    const c = contest(sim, res.select!);
    const e = c.engagement!;
    expect([c.attacker, c.stage, view(sim, res.select!).owner]).toEqual(["you", "orbit_battle", "rival"]);
    expect(e.rounds).toBeGreaterThanOrEqual(2);
    expect(running(e)).toBe(true);
    expect([e.attacker.units_at_start, e.defender.units_at_start, e.defender.fixed]).toEqual([7, 5, W.WAR.latticePerLevel]);
    expect(Math.abs(e.attacker.strength - e.defender.strength)).toBeLessThanOrEqual(10);
    expect(e.forecast.winner).toBe("defender");
    sim.command({ type: "set_stance", body: res.select!, stance: "press" });
    expect(eng(sim, res.select!).forecast.winner).toBe("attacker");
  });

  it("war-battle-surface: orbit won, the landing a round in and undecided", () => {
    const { sim, res } = preset("war-battle-surface");
    const c = contest(sim, res.select!);
    expect([c.attacker, c.stage, c.engagement!.stage]).toEqual(["you", "surface_battle", "surface"]);
    expect(c.engagement!.rounds).toBeGreaterThanOrEqual(1);
    expect(c.engagement!.defender.fixed).toBe(W.WAR.groundDefencePerLevel);
    expect(running(c.engagement!)).toBe(true);
    expect(frame(sim).events.some((e) => e.kind === "orbit_won" && e.body === res.select)).toBe(true);
  });

  it("war-battle-defend: a rival fleet against your colony's warships and lattice, the colony still connected", () => {
    const { sim, res } = preset("war-battle-defend");
    const b = view(sim, res.select!);
    const c = b.contest!;
    expect([b.owner, c.attacker, c.stage, c.engagement!.defender.id, b.connected]).toEqual(["you", "rival", "orbit_battle", 1, true]);
    expect(c.engagement!.defender.fixed).toBe(W.WAR.latticePerLevel);
    expect(c.engagement!.rounds).toBeGreaterThanOrEqual(2);
    expect(running(c.engagement!)).toBe(true);
    expect(c.options).toMatchObject({ retreat: null, land: null, stance: { current: "steady", enabled: true } });
  });

  it("war-battle-relief: your relief attacks the besieger at your colony while the hold runs", () => {
    const { sim, res } = preset("war-battle-relief");
    const b = view(sim, res.select!);
    const c = b.contest!;
    expect([b.owner, c.attacker, c.attacker_id, c.stage, c.engagement!.attacker.id, c.engagement!.defender.id]).toEqual(["you", "you", 1, "orbit_battle", 1, 2]);
    expect(c.remaining_ticks).not.toBeNull();
    expect(c.remaining_ticks!).toBeLessThan(c.hold_ticks!);
    expect(c.engagement!.rounds).toBeGreaterThanOrEqual(1);
    expect(c.engagement!.defender.fixed).toBe(0);
    expect(c.options!.retreat!.enabled).toBe(true);
  });

  it("war-landing-wait: orbit held after a failed landing, fresh troops aboard, the landing offered", () => {
    const { sim, res } = preset("war-landing-wait");
    const c = contest(sim, res.select!);
    expect([c.attacker, c.stage, c.engagement, c.options!.land]).toEqual(["you", "blockade", null, { enabled: true, reason: null }]);
    expect(c.forces!.troops).toBeGreaterThan(0);
    expect(frame(sim).events.some((e) => e.kind === "landing_lost" && e.body === res.select)).toBe(true);
    const p = sim.preview({ type: "land", body: res.select! });
    expect(p.ok && [p.preview.enabled, forecastOf(p.preview.forecast)!.result]).toEqual([true, "occupation"]);
  });

  it("mine-retooling: the selected mine counting down at zero output; another world's choices show the retool", () => {
    const { sim, res } = preset("mine-retooling");
    const b = view(sim, res.select!);
    expect(b.retooling_ticks).toBeGreaterThan(0);
    expect(b.retooling_ticks).toBeLessThan(R.RETOOL_TICKS);
    expect(b.output!.income).toEqual({ common: 0, volatiles: 0, rare: 0 });
    expect(b.mining!.find((o) => o.active)!).toMatchObject({ material: "rare", retool_ticks: 0 });
    const other = mineWorldsOf(frame(sim)).find((x) => x.id !== b.id)!;
    expect(other.retooling_ticks).toBeNull();
    expect(other.mining!.filter((o) => !o.active).every((o) => o.retool_ticks === R.RETOOL_TICKS)).toBe(true);
  });
});

function mineWorldsOf(f: Frame): Body[] {
  return f.bodies.filter((b) => b.owner === "you" && b.mining?.length);
}

describe("support", () => {
  it("counts a fleet fighting a battle, and no preset runs past it", () => {
    for (const n of ["war-battle-orbit", "war-battle-surface", "war-battle-defend", "war-battle-relief", "war-landing-wait"]) {
      const { sim } = preset(n);
      const home = frame(sim).bodies.find((b) => b.is_home && b.owner === "you")!;
      for (const u of home.units ?? []) expect(u.supported.used, `${n}: ${u.unit}`).toBeLessThanOrEqual(u.supported.total);
    }
    const { sim, res } = preset("war-battle-orbit");
    const home = frame(sim).bodies.find((b) => b.is_home && b.owner === "you")!;
    const ships = home.units!.find((u) => u.unit === "warship")!.supported.used;
    expect(ships).toBe(home.forces!.ships + contest(sim, res.select!).forces!.ships);
  });
});
