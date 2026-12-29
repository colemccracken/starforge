import { describe, expect, it } from "vitest";
import type { BattleForecast, Frame, GameEvent, Transit } from "../sim/contract";
import { idleUntil } from "../test/engine";
import { fixtureFrame, fixtureSim } from "../test/fixtures";
import { EMPTY_FORECAST } from "../sim/normalize";
import {
  availableAt,
  clampFleet,
  defaultOrigin,
  defenceTick,
  forecastOf,
  forecastSummary,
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
  undefendedStage,
  verdictOf,
} from "./war";
import { foldKey, foldedLine, logEntries, spokenPrefix } from "./log";
import { fmtClock } from "./format";
import { homeworldLoss, resultCopy } from "./outcome";
import { eventTone } from "./text";
import { findAction, previewAction } from "./previewMath";

/** A state from the engine's saved games (web/fixtures). */
function preset(name: string): { f: Frame } {
  return { f: fixtureFrame(name) };
}

/** Real skirmishes you do not play: an Aggressor's attack in sight, and its conquest of your homeworld. */
const attacked = () => idleUntil("skirmish", ["aggressor"], (f) => incoming(f).length > 0, "a rival attack in sight", 4000, 10);
const conquered = () => idleUntil("skirmish", ["aggressor"], (f) => !!f.match.outcome, "the conquest", 4000, 10);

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
    // fixture: war-compose-win (a fleet at home, ready to go)
    const ready = preset("war-compose-win").f;
    expect(origins(ready).find((o) => o.body.id === home(ready).id)?.besieging).toBe(false);
    // fixture: war-blockading (every ship you have holds the blockade; home has nothing to send)
    const { f } = preset("war-blockading");
    const list = origins(f);
    expect(list.find((o) => o.body.id === home(f).id)).toBeUndefined();
    const siege = list.find((o) => o.besieging)!;
    expect(siege.body.owner).toBe("rival");
    expect(siege.forces).toEqual({ ships: 3, troops: 0 });
    expect(availableAt(f, siege.body.id)).toEqual({ ships: 3, troops: 0 });
    expect(availableAt(f, null)).toEqual({ ships: 0, troops: 0 });
  });

  it("totals your forces stationed, besieging and in flight", () => {
    // fixture: war-fleet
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
    // fixtures: war-compose-win, war-blockading, war-besieged
    const ready = preset("war-compose-win").f;
    const h = home(ready);
    const rival = ready.bodies.find((b) => b.owner === "rival")!;
    const colony = ready.bodies.find((b) => b.owner === "you" && !b.is_home)!;
    const neutral = ready.bodies.find((b) => !b.owner && !b.destroyed)!;
    expect(purposeOf(ready, h.id, rival.id)).toBe("attack");
    expect(purposeOf(ready, h.id, colony.id)).toBe("reinforce");
    expect(purposeOf(ready, h.id, neutral.id)).toBe("flyby");
    expect(purposeOf(ready, h.id, null)).toBeNull();
    const { f } = preset("war-blockading");
    const siege = sieges(f).find((s) => s.side === "attacking")!.body;
    expect(purposeOf(f, siege.id, home(f).id)).toBe("withdraw");
    const besieged = preset("war-besieged").f;
    const held = sieges(besieged).find((s) => s.side === "defending")!.body;
    const relief = besieged.bodies.find((b) => b.owner === "you" && !b.is_home)!;
    expect(purposeOf(besieged, relief.id, held.id)).toBe("relief");
  });

  it("gives the engine's reused results their honest meaning", () => {
    // a raid that lands comes back as a blockade
    expect(verdictOf(forecast({ result: "blockade" }), "raid")).toEqual({ tone: "win", title: "The raid lands" });
    expect(verdictOf(forecast({ result: "repelled_in_orbit" }), "raid").tone).toBe("loss");
    expect(verdictOf(forecast({ result: "capture", hold_ticks: null }), "attack")).toEqual({ tone: "win", title: "Captures the colony on landing" });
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

  it("dates a surveyed zero in the stage and attack preview and uses game time in the summary", () => {
    const f = fixtureFrame("war-compose-stale");
    const target = f.bodies.find(b => b.id === 2)!;
    const plan = target.assault!.forecast;
    const at = defenceTick(target)!;
    expect(plan.stale).toBe(true);
    expect(plan.orbit).toBeNull();
    expect(undefendedStage(plan, at)).toBe(`0 defence at ${fmtClock(at)}`);
    expect(forecastSummary(plan)).toContain("against 0");
    expect(forecastSummary(plan)).not.toMatch(/\bticks?\b/);
    expect(previewAction(f, findAction(f, target.id, "assault")!).verdict).toContain(`against 0 at ${fmtClock(at)}`);
  });

  it("never treats an unseen defence as a surveyed zero", () => {
    const f = fixtureFrame("tb-unknown");
    const target = f.bodies.find(b => b.id === 5)!;
    const result = fixtureSim("tb-unknown").preview({ type: "send_fleet", origin: home(f).id, target: target.id, ships: 4, troops: 6 });
    if (!result.ok) throw new Error(result.message);
    const plan = forecastOf(result.preview.forecast)!;
    expect(verdictOf(plan, "attack").title).toBe("Defence unknown");
    expect(undefendedStage(plan, null)).toBe("Defence unknown");
    expect(forecastSummary({ ...plan, summary: "Orbit 40 against 0." })).toBe("");
    // The current engine offers only the composer here. A shorthand carrying
    // the same forecast must also ignore its numeric placeholder.
    const shorthand = fixtureFrame("war-compose-stale").bodies.find(b => b.id === 2)!.assault!;
    target.assault = { ...shorthand, forecast: plan };
    expect(previewAction(f, findAction(f, target.id, "assault")!).verdict).toBe("Defence unknown. Survey before attacking.");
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
    // fixture: war-compose-win
    const { f } = preset("war-compose-win");
    const target = f.bodies.find((b) => b.owner === "rival" && b.assault?.enabled)!;
    expect(defaultOrigin(f, target)).toBe(target.assault!.origin);
  });
});

describe("fleets", () => {
  it("calls a fleet bound for a world its owner does not hold an attack", () => {
    const f = attacked();
    const t = f.transits.find((x) => x.owner === "rival" && x.kind === "fleet")!;
    expect(isAttack(t, f)).toBe(true);
    const reinforce: Transit = { ...t, owner: "you" };
    expect(isAttack(reinforce, f)).toBe(false);
  });

  it("lists rival attacks on your worlds, soonest first, with both sides' numbers", () => {
    const f = attacked();
    const list = incoming(f);
    const fleet = f.transits.find((x) => x.owner === "rival" && x.kind === "fleet")!;
    expect(list.length).toBe(1);
    expect(list[0]!.body.owner).toBe("you");
    expect(list[0]!.transit.id).toBe(fleet.id);
    // theirs as the sensors read the craft, yours as stationed there
    expect(list[0]!.theirs).toEqual(fleet.forces);
    expect(list[0]!.yours).toEqual(list[0]!.body.forces);
    // two at once, the sooner first
    const two = structuredClone(f);
    two.transits.push({ ...fleet, id: 999, arrive_tick: fleet.arrive_tick - 5 });
    expect(incoming(two).map((i) => i.transit.id)).toEqual([999, fleet.id]);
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

  it("speaks the actor once in duel and table entries", () => {
    expect(spokenPrefix("Rival", "Rival fleet approaching Spark.")).toBe("");
    expect(spokenPrefix("Rival", "The rival's relay was cut.")).toBe("");
    expect(spokenPrefix("Ada", "Ada’s ships won orbit.")).toBe("");
    expect(spokenPrefix("Ada", "Adam took Spark.")).toBe("Ada: ");
    expect(spokenPrefix("Ada", "Rival expeditions sighted ×3.")).toBe("Ada: ");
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

  it("names the fallen homeworld on the result card", () => {
    const f = conquered();
    const events = f.events;
    const last = homeworldLoss(events, f.you, f.bodies)!;
    expect(last.name).toBe(home(f).name);
    expect(last.by).toBe(f.rival!.id);
    expect(last.destroyed).toBe(false);
    const copy = resultCopy(f.match.outcome!, f, events);
    expect(copy.won).toBe(false);
    expect(copy.title).toBe("You lost your homeworld.");
    expect(copy.line).toBe(`${f.rival!.name} took ${home(f).name} at ${fmtClock(last.tick)}.`);
    // a destroyed homeworld has no taker
    const burnt = events.map((e) => (e.kind === "world_lost" ? { ...e, kind: "world_destroyed" as const } : e.kind === "player_defeated" ? { ...e, target_id: null } : e));
    expect(homeworldLoss(burnt, f.you, f.bodies)).toMatchObject({ name: home(f).name, by: null, destroyed: true });
    expect(resultCopy(f.match.outcome!, f, burnt).line).toBe(`${home(f).name} was destroyed at ${fmtClock(last.tick)}.`);
  });

  it("tells the winner's story: the last rival out, named from the roster", () => {
    // fixture: war-won-conquest
    const won = preset("war-won-conquest");
    // the rival is out, so no longer frame.rival: the roster still names it
    expect(won.f.rival).toBeNull();
    const them = won.f.players.find((p) => !p.you)!;
    const wcopy = resultCopy(won.f.match.outcome!, won.f, won.f.events);
    expect(wcopy.won).toBe(true);
    expect(wcopy.title).toBe(`${them.name} lost their homeworld.`);
    expect(wcopy.line).toMatch(/^You took \w+ at \d+:\d\d: you are the last sovereign standing\.$/);
    // without the log, the plain conquest card
    expect(resultCopy(won.f.match.outcome!, won.f).line).toBe("You are the last sovereign standing.");
  });
});
