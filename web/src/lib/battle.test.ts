import { describe, expect, it } from "vitest";
import type { Body, Contest, Engagement, GameEvent, Player, StageForecast } from "../sim/contract";
import { aboutTime, battleOutlook, besiegerOf, fixedShare, isRelief, leavesUnderFire, lowerYou, partyToBattle, roleIn, stageOutcome } from "./war";
import { battleDetail, eventLine, eventTone, roundsLine } from "./text";
import { logEntries } from "./log";
import { fmtDuration } from "./format";
import { attackAt, battlesAtYours, newBattleAtYours } from "../game/game";

const side = (id: number, units: number, start: number, strength: number, fixed = 0) => ({ id, units, units_at_start: start, strength, fixed, stance: "steady" as const });
const engagement = (over: Partial<Engagement> = {}): Engagement => ({
  stage: "orbit",
  next_round_ticks: 3,
  round_ticks: 5,
  rounds: 2,
  attacker: side(2, 5, 7, 50),
  defender: side(1, 3, 5, 52, 22),
  forecast: { winner: "defender", ticks: 13 },
  last_round: { attacker_lost: 1, defender_lost: 1 },
  ...over,
});
const contest = (over: Partial<Contest> = {}): Contest => ({
  attacker: "rival",
  attacker_id: 2,
  stage: "orbit_battle",
  remaining_ticks: null,
  forces: { ships: 5, troops: 2 },
  hold_ticks: null,
  engagement: engagement(),
  options: null,
  ...over,
});

describe("who is who in a battle", () => {
  it("reads the viewer's part from the frame", () => {
    expect(roleIn(contest(), { owner_id: 1 }, 1)).toBe("defender");
    expect(roleIn(contest(), { owner_id: 1 }, 2)).toBe("attacker");
    expect(roleIn(contest(), { owner_id: 1 }, 3)).toBe("observer");
    // without a battle the defender is the world's holder
    expect(roleIn(contest({ stage: "hold", engagement: null }), { owner_id: 1 }, 1)).toBe("defender");
  });

  it("knows a relief: the world's own holder attacks, and the besieger defends", () => {
    const relief = contest({ attacker: "you", attacker_id: 1, engagement: engagement({ attacker: side(1, 5, 5, 50), defender: side(2, 3, 4, 30) }), remaining_ticks: 53 });
    expect(isRelief(relief, { owner_id: 1 })).toBe(true);
    expect(besiegerOf(relief, { owner_id: 1 })).toBe(2);
    expect(isRelief(contest(), { owner_id: 1 })).toBe(false);
    expect(besiegerOf(contest(), { owner_id: 1 })).toBe(2);
  });

  it("says who joins and who leaves under fire", () => {
    const b = { contest: contest(), owner_id: 1 };
    expect(partyToBattle(b, 1)).toBe(true);
    expect(partyToBattle(b, 3)).toBe(false);
    expect(leavesUnderFire(b, 1)).toBe(true);
    expect(leavesUnderFire(b, 2)).toBe(false);
    expect(leavesUnderFire({ contest: contest({ engagement: null, stage: "blockade" }), owner_id: 1 }, 1)).toBe(false);
  });
});

describe("the engine's forecast in words", () => {
  const names = { attacker: "Sovereign 2", defender: "You" };
  it("speaks from the viewer's side", () => {
    expect(battleOutlook(engagement(), "defender", false, names)).toEqual({ win: true, text: "You hold orbit", ticks: 13 });
    expect(battleOutlook(engagement(), "attacker", false, { attacker: "You", defender: "Sovereign 1" })).toEqual({ win: false, text: "Sovereign 1 holds orbit", ticks: 13 });
    const theirs = engagement({ forecast: { winner: "attacker", ticks: 20 } });
    expect(battleOutlook(theirs, "defender", false, names).text).toBe("Sovereign 2 takes orbit");
    expect(battleOutlook(theirs, "attacker", false, { attacker: "You", defender: "Sovereign 2" }).text).toBe("You take orbit");
    expect(battleOutlook(theirs, "observer", false, { attacker: "Sovereign 3", defender: "Sovereign 2" })).toEqual({ win: null, text: "Sovereign 3 takes orbit", ticks: 20 });
  });

  it("names a relief's outcome as winning back", () => {
    const e = engagement({ forecast: { winner: "attacker", ticks: 15 } });
    expect(battleOutlook(e, "attacker", true, { attacker: "You", defender: "Sovereign 2" }).text).toBe("You win back orbit");
    expect(battleOutlook({ ...e, stage: "surface" }, "attacker", true, { attacker: "You", defender: "Sovereign 2" }).text).toBe("You drive the occupiers out");
    expect(battleOutlook(e, "defender", true, { attacker: "Sovereign 2", defender: "You" }).text).toBe("Sovereign 2 wins back orbit");
  });

  it("keeps an unstated time unstated", () => {
    expect(Number.isNaN(battleOutlook(engagement({ forecast: { winner: "defender", ticks: Number.NaN } }), "defender", false, names).ticks)).toBe(true);
  });

  it("puts time and cost in plain words", () => {
    expect(aboutTime(15)).toBe(`in about ${fmtDuration(15)}`);
    expect(aboutTime(0)).toBe("at once");
    expect(lowerYou("You take orbit")).toBe("you take orbit");
    expect(lowerYou("Sovereign 2 holds orbit")).toBe("Sovereign 2 holds orbit");
    const s: StageForecast = { attack: 70, defence: 52, attacker_wins: true, attacker_losses: { ships: 2, troops: 0 }, defender_losses: { ships: 5, troops: 0 }, defence_known: true, ticks: 15 };
    expect(stageOutcome(s, "orbit")).toBe(`wins orbit in about ${fmtDuration(15)}, losing 2 warships`);
    expect(stageOutcome({ ...s, attacker_wins: false, attacker_losses: { ships: 7, troops: 4 } }, "orbit")).toBe(`loses orbit in about ${fmtDuration(15)}, losing 7 warships and 4 ground forces`);
    // an older module states no time
    expect(stageOutcome({ ...s, ticks: Number.NaN, attacker_losses: { ships: 0, troops: 0 } }, "the surface")).toBe("wins the surface, losing nothing");
  });

  it("shares a side's strength out to its fixed defences", () => {
    expect(fixedShare({ strength: 52, fixed: 22 })).toBeCloseTo(22 / 52);
    expect(fixedShare({ strength: 0, fixed: 0 })).toBe(0);
    expect(fixedShare({ strength: Number.NaN, fixed: 3 })).toBe(0);
  });
});

// ------------------------------------------------------------------ the log

const players: Player[] = [
  { id: 1, name: "Sovereign 1", you: true, colour: 0, personality: null, model: { tier: 1, name: "Foundation" }, worlds: 2, home: 1, training: null, defeated: false, defeated_tick: null },
  { id: 2, name: "Sovereign 2", you: false, colour: 1, personality: null, model: { tier: 1, name: "Foundation" }, worlds: 2, home: null, training: null, defeated: false, defeated_tick: null },
];
const frame = { players, you: 1, rival: null, transits: [], match: { players: 2 } } as unknown as Parameters<typeof eventLine>[2];
const spark = { id: 3, name: "Spark", owner: "rival", owner_id: 2 } as unknown as Body;
const helios = { id: 1, name: "Helios", owner: "you", owner_id: 1 } as unknown as Body;
const bodies = [spark, helios];

let n = 0;
function ev(kind: GameEvent["kind"], tick: number, text: string, data: GameEvent["data"] = { stage: "orbit" }, actor = 1, target = 2, body = 3): GameEvent {
  return {
    index: n++,
    tick,
    kind,
    tone: "info",
    body,
    infra: null,
    actor: actor === 1 ? "you" : "rival",
    actor_id: actor,
    target_id: target,
    text,
    transit: null,
    agent: null,
    strike: null,
    track: null,
    data,
  };
}

describe("battle notices in the log (the real engine's sentences)", () => {
  it("strips the world and the two names from the front", () => {
    expect(battleDetail("Spark. Sovereign 1 facing Sovereign 2. Round 1 cost the attackers 1 and the defenders 1.", "Spark", "Sovereign 1", "Sovereign 2")).toBe(
      "Round 1 cost the attackers 1 and the defenders 1.",
    );
    expect(battleDetail("Spark. A. B facing C. The Orbit battle began.", "Spark")).toBe("The Orbit battle began.");
  });

  it("distinguishes a new capture from relief even when the attacker now owns the world", () => {
    const captured = [{ ...spark, owner_id: 1 }];
    const landing = ev("landing_won", 82, "Spark. Sovereign 1 facing Sovereign 2. The landing force secured the surface.", { stage: "surface" });
    expect(eventLine(landing, captured, frame)).toBe("Your troops took the surface of Spark.");
    expect(eventLine({ ...landing, data: { stage: "surface", relief: true } }, captured, frame)).toBe("Your troops drove the occupiers off Spark.");
  });

  it("rewrites each from the viewer's side", () => {
    const line = (e: GameEvent) => eventLine(e, bodies, frame);
    expect(line(ev("battle_started", 47, "Spark. Sovereign 1 facing Sovereign 2. The Orbit battle began."))).toBe("Orbit battle at Spark: you attack Sovereign 2.");
    expect(line(ev("battle_started", 47, "Helios. Sovereign 2 facing Sovereign 1. The Orbit battle began.", { stage: "orbit" }, 2, 1, 1))).toBe(
      "Orbit battle at Helios: Sovereign 2 attacks you.",
    );
    expect(line(ev("battle_round", 52, "Spark. Sovereign 1 facing Sovereign 2. Round 1 cost the attackers 1 and the defenders 1.", { stage: "orbit", attacker_lost: 1, defender_lost: 1 }))).toBe(
      "Round 1 at Spark: you lost 1, Sovereign 2 lost 1.",
    );
    expect(line(ev("orbit_won", 67, "Spark. Sovereign 1 facing Sovereign 2. Orbit secured."))).toBe("You took orbit over Spark.");
    expect(line(ev("landing_won", 82, "Spark. Sovereign 1 facing Sovereign 2. The landing force secured the surface.", { stage: "surface" }))).toBe(
      "Your troops took the surface of Spark.",
    );
    expect(line(ev("stance_changed", 50, "Spark. Sovereign 1 facing Sovereign 2. Ordered Press for the next round."))).toBe("You ordered press at Spark, from the next round.");
    expect(line(ev("battle_retreat", 60, "Spark. Sovereign 1 facing Sovereign 2. Withdrew 3 warships and 4 ground forces to Helios.", null))).toBe(
      "You withdrew 3 warships and 4 ground forces from Spark to Helios.",
    );
    expect(line(ev("battle_retreat", 2, "Helios. Sovereign 1 facing Sovereign 2. Evacuated under fire, losing 1 units.", { stage: "orbit", attacker_lost: 0, defender_lost: 1 }, 1, 2, 1))).toBe(
      "You sent units away from Helios under fire, losing 1 warship.",
    );
    expect(line(ev("battle_round", 59, "Spark. Sovereign 1 facing Sovereign 2. Parting fire struck the withdrawing force.", { stage: "orbit", attacker_lost: 1, defender_lost: 0 }))).toBe(
      "Parting fire at Spark: you lost 1 warship withdrawing.",
    );
  });

  it("keeps rounds and stance orders quiet", () => {
    expect(eventTone(ev("battle_round", 52, "x", { stage: "orbit", attacker_lost: 1, defender_lost: 0 }))).toBe("info");
    expect(eventTone(ev("stance_changed", 52, "x"))).toBe("info");
  });

  it("folds a battle's rounds into one running line, and a new battle into a new one", () => {
    n = 0;
    const r = (tick: number, round: number, a: number, d: number, stage: "orbit" | "surface" = "orbit") =>
      ev("battle_round", tick, `Spark. Sovereign 1 facing Sovereign 2. Round ${round} cost the attackers ${a} and the defenders ${d}.`, { stage, attacker_lost: a, defender_lost: d });
    const events = [
      ev("battle_started", 47, "Spark. Sovereign 1 facing Sovereign 2. The Orbit battle began."),
      r(52, 1, 1, 1),
      r(57, 2, 0, 1),
      r(62, 3, 1, 1),
      r(67, 4, 0, 1),
      ev("orbit_won", 67, "Spark. Sovereign 1 facing Sovereign 2. Orbit secured."),
      ev("battle_started", 67, "Spark. Sovereign 1 facing Sovereign 2. The Surface battle began.", { stage: "surface" }),
      r(72, 1, 0, 1, "surface"),
    ];
    const entries = logEntries(events, bodies, 40, null);
    expect(entries.map((e) => e.event.kind)).toEqual(["battle_round", "battle_started", "orbit_won", "battle_round", "battle_started"]);
    const orbit = entries[3]!;
    expect(orbit.rounds).toEqual({ count: 4, attacker: 2, defender: 4 });
    expect(roundsLine(orbit.event, orbit.rounds!, bodies, frame)).toBe("Orbit battle at Spark, rounds 1–4: you lost 2, Sovereign 2 lost 4.");
    expect(entries[0]!.rounds).toEqual({ count: 1, attacker: 0, defender: 1 });
  });

  it("starts a new fold for a second battle at the same world", () => {
    n = 0;
    const r = (tick: number, round: number) => ev("battle_round", tick, `Spark. Sovereign 1 facing Sovereign 2. Round ${round} cost the attackers 1 and the defenders 0.`, { stage: "orbit", attacker_lost: 1, defender_lost: 0 });
    const events = [ev("battle_started", 10, "x"), r(15, 1), r(20, 2), ev("orbit_lost", 20, "x"), ev("battle_started", 40, "x"), r(45, 1)];
    const entries = logEntries(events, bodies, 40, null);
    const folds = entries.filter((e) => e.rounds);
    expect(folds.map((e) => e.rounds!.count)).toEqual([1, 2]);
  });
});

describe("the attack plate leads to the battle", () => {
  const world = (id: number, owner: Body["owner"], c: Contest | null): Body => ({ id, owner, owner_id: owner === "you" ? 1 : 2, contest: c }) as unknown as Body;
  const frame = (bodies: Body[]) => ({ you: 1, bodies });

  it("finds a battle someone else started for a world of yours, by who attacks", () => {
    const f = frame([world(10, "you", contest()), world(11, "rival", contest({ attacker: "you", attacker_id: 1 })), world(12, "you", null)]);
    expect(attackAt(f, 10)?.id).toBe(10);
    expect(attackAt(f, 10, 2)?.id).toBe(10);
    expect(attackAt(f, 10, 3)).toBeNull();
    // your own attack, and a quiet world, are not attacks on you
    expect(attackAt(f, 11)).toBeNull();
    expect(attackAt(f, 12)).toBeNull();
    expect(battlesAtYours(f)).toEqual([{ body: 10, player: 2 }]);
  });

  it("is not your relief, nor a siege without a battle", () => {
    const relief = contest({ attacker: "you", attacker_id: 1, engagement: engagement({ attacker: side(1, 5, 5, 50), defender: side(2, 3, 4, 30) }) });
    expect(attackAt(frame([world(10, "you", relief)]), 10)).toBeNull();
    expect(attackAt(frame([world(10, "you", contest({ stage: "hold", engagement: null }))]), 10)).toBeNull();
  });

  it("notices a battle that began since the last frame, once", () => {
    const before = frame([world(10, "you", contest({ stage: "blockade", engagement: null }))]);
    const now = frame([world(10, "you", contest())]);
    expect(newBattleAtYours(before, now)).toEqual({ body: 10, player: 2 });
    expect(newBattleAtYours(now, now)).toBeNull();
  });
});
