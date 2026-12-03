import { describe, expect, it } from "vitest";
import type { Body, Frame, GameEvent, Infra, Transit } from "../sim/contract";
import { MockSim } from "../sim/mock/mock";
import { PRESET_SEED, applyPreset } from "../sim/mock/presets";
import { normalizeFrame } from "../sim/normalize";
import {
  arsenals,
  clampWarheads,
  inTime,
  incomingSalvos,
  interceptCount,
  interceptionNote,
  oddsAt,
  openingCount,
  outgoingSalvos,
  salvoAnswers,
  salvosOf,
  stockOf,
  strikeTargets,
  strikesExist,
} from "./strike";
import { afterName, eventLine, launchOf } from "./text";

function frameOf(preset: string): Frame {
  const sim = new MockSim();
  applyPreset(sim, preset, PRESET_SEED);
  return sim.frame(0);
}

const base = frameOf("esc-arsenal");
const mine = base.bodies.find((b) => b.owner === "you" && b.is_home)!;
const theirs = base.bodies.find((b) => b.owner === "rival")!;
const neutral = base.bodies.find((b) => b.owner === null && !b.destroyed)!;

function body(over: Partial<Body>): Body {
  return { ...mine, ...over };
}

function strike(id: number, owner: "you" | "rival", origin: number, destination: number, arrive: number, warheads = 2): Transit {
  return { id, kind: "strike", owner, origin, destination, owner_id: owner === "you" ? 1 : 2, depart_tick: 0, arrive_tick: arrive, forces: null, strike: { yield: "cripple", warheads } };
}

function event(over: Partial<GameEvent>): GameEvent {
  return { index: 0, tick: 0, kind: "strike_landed", tone: "info", body: null, infra: null, actor: null, text: "", transit: null, agent: null, actor_id: null, target_id: null, strike: null, track: null, data: null, ...over };
}

describe("salvos in flight", () => {
  const transits: Transit[] = [
    strike(1, "you", mine.id, theirs.id, 300),
    strike(2, "rival", theirs.id, mine.id, 200, 3),
    strike(3, "rival", theirs.id, neutral.id, 250),
    { ...strike(4, "you", mine.id, theirs.id, 100), kind: "assault", strike: null },
  ];
  const f = { bodies: base.bodies, transits };

  it("sorts strikes soonest first and leaves other craft out", () => {
    expect(salvosOf(f).map((s) => s.transit.id)).toEqual([2, 3, 1]);
  });

  it("tells the rival's salvo at you from yours and from the rival's elsewhere", () => {
    expect(salvosOf(f).map((s) => s.side)).toEqual(["incoming", "other", "outgoing"]);
    expect(incomingSalvos(f).map((s) => s.transit.id)).toEqual([2]);
    expect(outgoingSalvos(f).map((s) => s.transit.id)).toEqual([1]);
    expect(incomingSalvos(f)[0]!.warheads).toBe(3);
  });

  it("knows nothing of a strike whose payload the frame does not carry", () => {
    const s = salvosOf({ bodies: base.bodies, transits: [{ ...strike(9, "rival", theirs.id, mine.id, 50), strike: null }] })[0]!;
    expect(s.yield).toBeNull();
    expect(s.warheads).toBeNull();
  });
});

describe("arsenals and targets", () => {
  it("lists your arsenals with the most warheads first, and adds them up", () => {
    const build = { cost: { common: 360, volatiles: 235, rare: 440 }, ticks: 90, enabled: true, reason: null };
    const a = body({ id: 901, arsenal: { warheads: 1, capacity: 4, build, remaining_ticks: 30 } });
    const b = body({ id: 902, arsenal: { warheads: 3, capacity: 8, build, remaining_ticks: null } });
    const f = { bodies: [a, b, { ...theirs, arsenal: { warheads: 9, capacity: 9, build, remaining_ticks: null } }] };
    expect(arsenals(f).map((x) => x.id)).toEqual([902, 901]);
    expect(stockOf(f)).toEqual({ warheads: 4, capacity: 12, building: 1 });
  });

  it("knows whether the match has strikes at all, as the sim says", () => {
    expect(strikesExist(base)).toBe(true);
    const sim = new MockSim();
    applyPreset(sim, "sk-hostile", PRESET_SEED);
    const skirmish = normalizeFrame(sim.frame(0));
    expect(skirmish.match.strikes).toBe(false);
    expect(strikesExist(skirmish)).toBe(false);
    // where there are none, the interception figure is not sent
    expect(skirmish.bodies.every((b) => b.interception === null)).toBe(true);
  });

  it("answers for an older engine by what its frame shows", () => {
    const { strikes: _drop, ...older } = base.match;
    expect(normalizeFrame({ ...base, match: older as typeof base.match }).match.strikes).toBe(true);
    const bare = { ...base, match: older as typeof base.match, research: null, transits: [], bodies: base.bodies.map((b) => ({ ...b, arsenal: null, strike: null, infrastructure: null })) };
    expect(normalizeFrame(bare).match.strikes).toBe(false);
  });

  it("never offers a dead world as a target", () => {
    const opt = { origin: mine.id, ticks: 100, warheads_needed: 2, warheads_available: 4, effect: "", enabled: true, reason: null, stale: false };
    const live = { ...theirs, strike: { cripple: opt, destroy: opt } };
    const dead = { ...live, id: 777, destroyed: true };
    expect(strikeTargets({ bodies: [live, dead] }).map((b) => b.id)).toEqual([live.id]);
  });
});

describe("warhead counts", () => {
  const opt = (n: number) => ({ origin: mine.id, ticks: 100, warheads_needed: n, warheads_available: 4, effect: "", enabled: true, reason: null, stale: false });

  it("opens with what the sim says gets through, within the arsenal, at least one", () => {
    expect(openingCount(opt(3), 6)).toBe(3);
    expect(openingCount(opt(5), 2)).toBe(2);
    expect(openingCount(null, 4)).toBe(1);
    expect(openingCount(opt(2), 0)).toBe(1);
  });

  it("clamps a stepped count to the arsenal", () => {
    expect(clampWarheads(0, 4)).toBe(1);
    expect(clampWarheads(7, 4)).toBe(4);
    expect(clampWarheads(2.6, 4)).toBe(2);
  });
});

describe("odds against a world's interception", () => {
  it("subtracts what the defences stop from what is coming, never below nothing", () => {
    expect(oddsAt(body({ interception: 1 }), 3)).toEqual({ stops: 1, coming: 3, landing: 2 });
    expect(oddsAt(body({ interception: 4 }), 2)).toEqual({ stops: 4, coming: 2, landing: 0 });
  });

  it("says nothing it does not know", () => {
    expect(oddsAt(body({ interception: null }), 3)).toEqual({ stops: null, coming: 3, landing: null });
    expect(oddsAt(body({ interception: 1 }), null)).toEqual({ stops: 1, coming: null, landing: null });
    expect(oddsAt(null, 2).landing).toBeNull();
  });
});

describe("answers to a salvo", () => {
  const lattice = (over: Partial<Infra>): Infra => {
    const row = mine.infrastructure!.find((i) => i.kind === "defense_lattice")!;
    return { ...row, ...over };
  };
  const target = (rows: Infra[]) => body({ infrastructure: rows });

  it("takes the interception sentence out of the sim's description", () => {
    expect(interceptionNote("Adds 22 fixed orbital defence per working level. Each working level intercepts one warhead per salvo.")).toBe(
      "Each working level intercepts one warhead per salvo.",
    );
    expect(interceptionNote("Builds warships.")).toBeNull();
    expect(interceptionNote(null)).toBeNull();
  });

  it("offers the defences' upgrade with the frame's cost and time", () => {
    const up = { cost: { common: 1, volatiles: 2, rare: 3 }, ticks: 20, enabled: true, reason: null };
    const a = salvoAnswers({ bodies: [] }, target([lattice({ level: 1, project: null, repair: null, upgrade: up })]));
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ kind: "build", label: "Upgrade the defence lattice to level 2", ticks: 20, cost: up.cost, enabled: true });
  });

  it("prefers the repair when the frame offers one, and says when work is already under way", () => {
    const fix = { cost: { common: 5, volatiles: 0, rare: 0 }, ticks: 8, enabled: true, reason: null };
    const rep = salvoAnswers({ bodies: [] }, target([lattice({ level: 2, project: null, repair: fix, upgrade: null })]));
    expect(rep[0]).toMatchObject({ kind: "repair", label: "Repair the defence lattice", ticks: 8 });
    const busy = salvoAnswers({ bodies: [] }, target([lattice({ level: 0, project: { kind: "upgrade", remaining_ticks: 12, total_ticks: 16 }, repair: null, upgrade: null })]));
    expect(busy[0]).toMatchObject({ label: "Building the defence lattice", ticks: 12, enabled: false });
  });

  it("offers warships from your other living worlds that have them", () => {
    const t = target([]);
    const fleet = body({ id: 903, name: "Fleet", forces: { ships: 4, troops: 1 } });
    const empty = body({ id: 904, name: "Empty", forces: { ships: 0, troops: 3 } });
    const dead = body({ id: 905, name: "Dead", destroyed: true, forces: { ships: 6, troops: 0 } });
    const a = salvoAnswers({ bodies: [t, fleet, empty, dead, { ...theirs, forces: { ships: 9, troops: 0 } }] }, t);
    expect(a.map((x) => x.label)).toEqual(["Station warships from Fleet"]);
    expect(a[0]!.forces).toEqual({ ships: 4, troops: 0 });
  });

  it("says whether an order is done before the salvo lands", () => {
    expect(inTime(20, 30)).toBe(true);
    expect(inTime(30, 30)).toBe(false);
    expect(inTime(null, 30)).toBeNull();
  });
});

describe("what a salvo did", () => {
  it("reads the counts out of the sim's sentences", () => {
    expect(interceptCount("Antares. 4 intercepted, 4 penetrated.")).toEqual({ stopped: 4, of: 8 });
    expect(interceptCount("Rime. Defences stopped all 3 warheads.")).toEqual({ stopped: 3, of: 3 });
    expect(interceptCount("Rime. Defences stopped the warhead.")).toEqual({ stopped: 1, of: 1 });
    expect(interceptCount("Rime. The salvo arrived and did nothing.")).toBeNull();
  });

  it("reads a launch out of the sim's sentence", () => {
    expect(launchOf("Antares. 8 warheads launched with cripple yield. Arrival at tick 2912.")).toEqual({ warheads: 8, yield: "cripple" });
    expect(launchOf("Antares. 1 warhead launched with destroy yield.")).toEqual({ warheads: 1, yield: "destroy" });
    expect(launchOf("Something else.")).toBeNull();
  });

  it("drops the world's name the sim puts in front", () => {
    expect(afterName("Antares. 4 intercepted, 4 penetrated.", "Antares")).toBe("4 intercepted, 4 penetrated.");
    expect(afterName("Rime. Mine switched.", "Antares")).toBe("Rime. Mine switched.");
  });
});

describe("log lines for escalation and friction", () => {
  const bodies = [mine, theirs];
  const line = (over: Partial<GameEvent>) => eventLine(event(over), bodies);

  it("names who launched, at what, and with what", () => {
    expect(line({ kind: "strike_launched", body: theirs.id, actor: "you", text: `${theirs.name}. 3 warheads launched with destroy yield. Arrival at tick 400.` })).toBe(
      `Strike launched at ${theirs.name}: 3 warheads, destroy yield.`,
    );
    expect(line({ kind: "strike_launched", body: mine.id, actor: "rival", text: `${mine.name}. 1 warhead launched with cripple yield.` })).toBe(
      `Rival strike launched at your world ${mine.name}: 1 warhead, cripple yield.`,
    );
  });

  it("keeps the sim's counts on a landing and a stop", () => {
    expect(line({ kind: "strike_landed", body: theirs.id, actor: "you", text: `${theirs.name}. 2 intercepted, 1 penetrated.` })).toBe(
      `Your salvo hit ${theirs.name}: 2 intercepted, 1 penetrated.`,
    );
    expect(line({ kind: "strike_intercepted", body: mine.id, actor: "rival", text: `${mine.name}. Defences stopped all 2 warheads.` })).toBe(
      `Rival salvo at ${mine.name} stopped. Defences stopped all 2 warheads.`,
    );
  });

  it("does not say a world was destroyed twice", () => {
    expect(line({ kind: "world_destroyed", body: theirs.id, actor: "you", text: `${theirs.name}. The world was destroyed.` })).toBe(`${theirs.name} destroyed.`);
    expect(line({ kind: "world_destroyed", body: mine.id, actor: "rival", text: `${mine.name}. The world was destroyed.` })).toBe(`${mine.name} destroyed by the rival.`);
    // anything else the sim says about it stands
    expect(line({ kind: "world_destroyed", body: mine.id, actor: "rival", text: `${mine.name}. Its fleet was lost with it.` })).toBe(
      `${mine.name} destroyed by the rival. Its fleet was lost with it.`,
    );
  });

  it("says what happened to an incident nobody answered", () => {
    expect(line({ kind: "incident_defaulted", body: mine.id, text: `${mine.name}. The installation will return to service in 36 ticks.` })).toBe(
      `${mine.name}: no answer in time. The installation will return to service in 36 ticks.`,
    );
  });

  it("falls back to the sim's sentence when the world is unknown", () => {
    expect(line({ kind: "world_crippled", body: 99999, text: "Somewhere. Something went offline." })).toBe("Somewhere. Something went offline.");
  });
});
