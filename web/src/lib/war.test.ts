import { describe, expect, it } from "vitest";
import type { BattleForecast, Frame, GameEvent, Transit } from "../sim/contract";
import { MockSim } from "../sim/mock/mock";
import { PRESET_SEED, applyPreset } from "../sim/mock/presets";
import { EMPTY_FORECAST } from "../sim/normalize";
import {
  availableAt,
  clampFleet,
  defaultOrigin,
  forecastOf,
  hasForces,
  holdLength,
  holdProgress,
  incoming,
  isAttack,
  manifest,
  origins,
  purposeOf,
  sieges,
  stagesOf,
  supportRoom,
  totalForces,
  verdictOf,
} from "./war";
import { foldKey, foldedLine, logEntries } from "./log";
import { fmtClock } from "./format";
import { lastWorldOf, resultCopy } from "./outcome";
import { eventTone } from "./text";

function preset(name: string): { sim: MockSim; f: Frame } {
  const sim = new MockSim(PRESET_SEED);
  applyPreset(sim, name);
  return { sim, f: sim.frame(0) };
}

const home = (f: Frame) => f.bodies.find((b) => b.is_home)!;

function forecast(over: Partial<BattleForecast>): BattleForecast {
  return { ...EMPTY_FORECAST, ...over };
}

describe("forces", () => {
  it("reads unknown as nothing, never as zero", () => {
    expect(hasForces(null)).toBe(false);
    expect(hasForces({ ships: NaN, troops: NaN })).toBe(false);
    expect(hasForces({ ships: 0, troops: 0 })).toBe(false);
    expect(hasForces({ ships: 0, troops: 1 })).toBe(true);
  });

  it("says a fleet in plain words", () => {
    expect(manifest({ ships: 4, troops: 6 })).toBe("4 warships and 6 ground forces");
    expect(manifest({ ships: 1, troops: 0 })).toBe("1 warship");
    expect(manifest({ ships: 0, troops: 1 })).toBe("1 ground force");
  });

  it("keeps a composed fleet inside what the origin has", () => {
    expect(clampFleet({ ships: 9, troops: -2 }, { ships: 4, troops: 6 })).toEqual({ ships: 4, troops: 0 });
    expect(clampFleet({ ships: 2.7, troops: 3 }, { ships: 4, troops: 6 })).toEqual({ ships: 2, troops: 3 });
  });

  it("finds every world that can send, including a siege of yours (a withdrawal)", () => {
    const { f } = preset("war-blockading");
    const list = origins(f);
    const h = home(f);
    expect(list.find((o) => o.body.id === h.id)?.besieging).toBe(false);
    const siege = list.find((o) => o.besieging)!;
    expect(siege.body.owner).toBe("rival");
    expect(siege.forces).toEqual({ ships: 3, troops: 0 });
    expect(availableAt(f, siege.body.id)).toEqual({ ships: 3, troops: 0 });
    expect(availableAt(f, null)).toEqual({ ships: 0, troops: 0 });
  });

  it("totals your forces stationed, besieging and in flight", () => {
    const { f } = preset("war-fleet");
    // 4 + 6 at home, minus two fleets that are in flight: still 4 and 6 in all
    expect(totalForces(f)).toEqual({ ships: 4, troops: 6 });
  });

  it("reads support room from the sim's numbers only", () => {
    expect(supportRoom({ supported: { used: 3, total: 4 } })).toBe(1);
    expect(supportRoom({ supported: { used: 5, total: 4 } })).toBe(0);
    expect(supportRoom({ supported: { used: NaN, total: 4 } })).toBeNull();
  });
});

describe("what an order is for", () => {
  it("tells attack, relief, reinforcement, withdrawal and flyby apart", () => {
    const { f } = preset("war-blockading");
    const h = home(f);
    const siege = sieges(f).find((s) => s.side === "attacking")!.body;
    const colony = f.bodies.find((b) => b.owner === "you" && !b.is_home)!;
    const neutral = f.bodies.find((b) => !b.owner && b.intel === "surveyed")!;
    const rival = f.bodies.find((b) => b.owner === "rival" && b.id !== siege.id)!;
    expect(purposeOf(f, h.id, rival.id)).toBe("attack");
    expect(purposeOf(f, h.id, colony.id)).toBe("reinforce");
    expect(purposeOf(f, siege.id, h.id)).toBe("withdraw");
    expect(purposeOf(f, h.id, neutral.id)).toBe("flyby");
    expect(purposeOf(f, h.id, null)).toBeNull();
    const besieged = preset("war-besieged").f;
    const held = sieges(besieged).find((s) => s.side === "defending")!.body;
    expect(purposeOf(besieged, home(besieged).id, held.id)).toBe("relief");
  });

  it("gives the engine's reused results their honest meaning", () => {
    // a raid that lands comes back as a blockade
    expect(verdictOf(forecast({ result: "blockade" }), "raid")).toEqual({ tone: "win", title: "The raid lands" });
    expect(verdictOf(forecast({ result: "repelled_in_orbit" }), "raid").tone).toBe("loss");
    // a relief that wins comes back as an occupation with no hold
    expect(verdictOf(forecast({ result: "occupation", hold_ticks: null }), "relief")).toEqual({ tone: "win", title: "Relieves the world" });
    expect(verdictOf(forecast({ result: "occupation", hold_ticks: 36 }), "attack")).toEqual({ tone: "win", title: "Lands; the hold begins" });
    expect(verdictOf(forecast({ result: "blockade" }), "attack").tone).toBe("partial");
    expect(verdictOf(forecast({ result: "repelled_on_surface" }), "attack").tone).toBe("partial");
    expect(verdictOf(forecast({ result: "repelled_in_orbit" }), "attack").tone).toBe("loss");
  });

  it("reads the engine's explicit results as they are", () => {
    expect(verdictOf(forecast({ result: "relay_cut" }), "raid")).toEqual({ tone: "win", title: "The raid lands; the relay is cut" });
    expect(verdictOf(forecast({ result: "relieved" }), "relief")).toEqual({ tone: "win", title: "Relieves the world" });
    expect(verdictOf(forecast({ result: "blockade_broken" }), "relief").tone).toBe("partial");
  });

  it("lays a forecast out by stage", () => {
    const won = forecast({
      orbit: null,
      surface: { attack: 72, defence: 26, attacker_wins: true, attacker_losses: { ships: 0, troops: 1 }, defender_losses: { ships: 0, troops: 0 }, defence_known: true, ticks: 10 },
      result: "occupation",
      hold_ticks: 36,
    });
    expect(stagesOf(won, 6).map((s) => [s.key, s.unopposed, s.reached])).toEqual([
      ["orbit", true, true],
      ["landing", false, true],
    ]);
    const lost = forecast({ orbit: { attack: 40, defence: 72, attacker_wins: false, attacker_losses: { ships: 4, troops: 6 }, defender_losses: { ships: 2, troops: 0 }, defence_known: true, ticks: 20 }, result: "repelled_in_orbit" });
    expect(stagesOf(lost, 6).map((s) => s.reached)).toEqual([true, false]);
    expect(stagesOf(forecast({ result: "blockade" }), 0)[1]!.reached).toBe(false);
  });

  it("treats an old engine's empty assault forecast as none", () => {
    expect(forecastOf(EMPTY_FORECAST)).toBeNull();
    expect(forecastOf(null)).toBeNull();
    expect(forecastOf(forecast({ summary: "Orbit 40 against 0." }))).not.toBeNull();
  });

  it("starts an attack from the shorthand's origin when the frame offers one", () => {
    const { f } = preset("war-compose-win");
    const target = f.bodies.find((b) => b.owner === "rival" && b.assault?.enabled)!;
    expect(defaultOrigin(f, target)).toBe(target.assault!.origin);
  });
});

describe("fleets", () => {
  it("calls a fleet bound for a world its owner does not hold an attack", () => {
    const { f } = preset("war-incoming");
    const t = f.transits.find((x) => x.owner === "rival" && x.kind === "fleet")!;
    expect(isAttack(t, f)).toBe(true);
    const reinforce: Transit = { ...t, owner: "you" };
    expect(isAttack(reinforce, f)).toBe(false);
  });

  it("lists rival attacks on your worlds, soonest first, with both sides' numbers", () => {
    const { f } = preset("war-incoming");
    const list = incoming(f);
    expect(list.length).toBe(1);
    expect(list[0]!.body.owner).toBe("you");
    expect(list[0]!.theirs).toEqual({ ships: 3, troops: 4 });
    expect(list[0]!.yours).toEqual({ ships: 1, troops: 1 });
  });
});

describe("sieges", () => {
  it("measures a hold against the longest remaining seen", () => {
    const c = { attacker: "you" as const, attacker_id: 1, stage: "hold" as const, remaining_ticks: 9, forces: null, hold_ticks: null, engagement: null, options: null };
    expect(holdLength(c, 36)).toBe(36);
    expect(holdLength(c, undefined)).toBe(9);
    expect(holdProgress(c, 36)).toBeCloseTo(0.75);
    expect(holdProgress({ ...c, stage: "blockade", remaining_ticks: null }, 36)).toBeNull();
  });

});

describe("the war in the log", () => {
  const ev = (index: number, tick: number, kind: GameEvent["kind"], text: string, body: number | null, transit: number | null, actor: GameEvent["actor"] = "you"): GameEvent => ({
    index,
    tick,
    kind,
    text,
    body,
    infra: null,
    tone: "info",
    actor,
    actor_id: actor === "you" ? 1 : actor === "rival" ? 2 : null,
    target_id: null,
    transit,
    agent: null,
    strike: null,
    track: null,
    data: null,
  });

  it("folds the same craft reported again, and a queue's units at one world", () => {
    const events = [
      ev(0, 10, "rival_incoming", "Rival fleet approaching Helios.", 1, 7, "rival"),
      ev(1, 20, "unit_built", "Helios. Warship ready for orders.", 1, null),
      ev(2, 30, "rival_incoming", "Rival fleet approaching Helios.", 1, 7, "rival"),
      ev(3, 48, "unit_built", "Helios. Warship ready for orders.", 1, null),
      ev(4, 50, "rival_incoming", "Rival fleet approaching Spark.", 3, 8, "rival"),
      ev(5, 60, "unit_built", "Spark. Ground force ready for orders.", 3, null),
    ];
    const out = logEntries(events, [], 40, null);
    expect(out.map((e) => [e.event.index, e.count])).toEqual([
      [5, 1],
      [4, 1],
      [3, 2],
      [2, 2],
    ]);
    expect(foldedLine(out[2]!, "Helios. Warship ready for orders.")).toBe("Helios. Warship ready for orders ×2.");
    expect(foldKey(ev(9, 1, "fleet_arrived", "x", 1, null), [], null)).toBeNull();
  });

  it("reads good and bad from who acted, not the sim's tone", () => {
    const e = (kind: GameEvent["kind"], actor: GameEvent["actor"], body: number | null = null) => ({ kind, actor, tone: "info" as const, body });
    expect(eventTone(e("world_captured", "you"))).toBe("good");
    expect(eventTone(e("world_captured", "rival"))).toBe("bad");
    expect(eventTone(e("orbit_won", "rival"))).toBe("bad");
    expect(eventTone(e("orbit_lost", "rival"))).toBe("good");
    expect(eventTone(e("match_lost", "rival"))).toBe("bad");
    expect(eventTone(e("blockade_lifted", "you", 1), [{ id: 1, owner: "you" }])).toBe("good");
  });

  it("tells the last-world story on the result card: out the moment the last one is taken", () => {
    const { sim, f } = preset("war-lost-conquest");
    const events = sim.frame(0).events;
    const last = lastWorldOf(events, f.you, f.bodies)!;
    expect(last.name).toBe(home(f).name);
    expect(last.by).toBe(f.rival!.id);
    expect(last.destroyed).toBe(false);
    const copy = resultCopy(f.match.outcome!, f, events);
    expect(copy.won).toBe(false);
    expect(copy.title).toBe("You lost your last world.");
    expect(copy.line).toBe(`${f.rival!.name} took ${home(f).name} at ${fmtClock(last.tick)}.`);
    const won = preset("war-won-conquest");
    // the rival is out, so no longer frame.rival: the roster still names it
    expect(won.f.rival).toBeNull();
    const them = won.f.players.find((p) => !p.you)!;
    const wcopy = resultCopy(won.f.match.outcome!, won.f, won.sim.frame(0).events);
    expect(wcopy.won).toBe(true);
    expect(wcopy.title).toBe(`${them.name} lost their last world.`);
    expect(wcopy.line).toMatch(/^You took \w+ at \d+:\d\d: you are the last sovereign standing\.$/);
    // without the log, the plain conquest card
    expect(resultCopy(won.f.match.outcome!, won.f).line).toBe("You are the last sovereign standing.");
    // a destroyed last world has no taker
    const burnt = events.map((e) => (e.kind === "world_lost" ? { ...e, kind: "world_destroyed" as const } : e.kind === "player_defeated" ? { ...e, target_id: null } : e));
    expect(lastWorldOf(burnt, f.you, f.bodies)).toMatchObject({ name: home(f).name, by: null, destroyed: true });
    expect(resultCopy(f.match.outcome!, f, burnt).line).toBe(`${home(f).name} was destroyed at ${fmtClock(last.tick)}.`);
  });
});

