/**
 * The table in the UI's pure logic: who is who (lib/players), the exchange
 * (lib/exchange), three-party forecasts and dated defences (lib/war), the
 * result at a table (lib/outcome), log lines and per-opponent news.
 */
import { describe, expect, it } from "vitest";
import type { Body, Frame, GameEvent, Player } from "../sim/contract";
import { analytical, firstFrame, idleUntil, surveyedAll } from "../test/engine";
import { fixtureFrame } from "../test/fixtures";
import { parseRivals, tableNews } from "../game/game";
import { ascensions } from "./ascension";
import { clampAmount, offerFor, priceOf } from "./exchange";
import { tableResultCopy } from "./outcome";
import { NameOf, actorOf, asSlot, isTable, markOf, nameOf, ownerName, pressingOrder, slotOf, standing, standings } from "./players";
import { eventLine, eventTone } from "./text";
import { fmtClock, fmtDuration } from "./format";
import { defenceIntel, forecastSides, unknownDefence } from "./war";

const clone = (f: Frame): Frame => structuredClone(f);
const body = (f: Frame, id: number): Body => f.bodies.find((b) => b.id === id)!;
const player = (f: Frame, id: number): Player => f.players.find((p) => p.id === id)!;

/** A real table of four a couple of minutes in, every world surveyed: each opponent's worlds known by owner. */
const table = (): Frame => surveyedAll("full", ["easy", "standard", "aggressor"]);
/** A world Sovereign 2 holds at that table. */
const held = (f: Frame): Body => f.bodies.find((b) => b.owner === "rival" && b.owner_id === 2)!;
/** A real duel: the full game against one rival. */
const duel = (): Frame => firstFrame("full", { rivals: ["standard"] });
/** Three aggressors at a table take an idle player's homeworld; the other three play on. */
const youDefeated = (): Frame => idleUntil("full", ["aggressor", "aggressor", "aggressor"], (f) => !!f.players.find((p) => p.you)?.defeated, "your defeat", 4000, 10);
/** Who took your homeworld, and which it was, by the engine's own events. */
function yourFall(f: Frame): { taker: number; world: Body } {
  const out = [...f.events].reverse().find((x) => x.kind === "player_defeated" && x.actor === "you")!;
  const lost = [...f.events].reverse().find((x) => x.kind === "world_lost")!;
  expect(lost.actor_id).toBe(out.target_id);
  return { taker: out.target_id!, world: body(f, lost.body!) };
}

function event(over: Partial<GameEvent>): GameEvent {
  return {
    index: 0,
    tick: 100,
    kind: "survey_launched",
    tone: "info",
    body: null,
    infra: null,
    actor: null,
    text: "",
    transit: null,
    agent: null,
    actor_id: null,
    target_id: null,
    strike: null,
    track: null,
    data: null,
    ...over,
  };
}

describe("players: identity at the table", () => {
  it("gives each slot a mark, so colour never carries a player alone", () => {
    expect([0, 1, 2, 3].map((n) => markOf(asSlot(n)))).toEqual(["star", "diamond", "triangle", "square"]);
    expect(asSlot(7)).toBe(0);
    expect(asSlot(null)).toBe(0);
  });

  it("reads a four-seat frame as a table, and a duel as a duel", () => {
    expect(isTable(table())).toBe(true);
    expect(isTable(duel())).toBe(false);
    expect(isTable(firstFrame("skirmish", { rivals: ["standard"] }))).toBe(false);
  });

  it("names the viewer 'you' and everyone else by the sim's name", () => {
    const f = table();
    expect(nameOf(f, f.you)).toBe("you");
    expect(NameOf(f, f.you)).toBe("You");
    expect(nameOf(f, 3)).toBe("Sovereign 3");
    expect(nameOf(f, 99)).toBe("the rival");
    expect(NameOf(f, null, "Someone")).toBe("Someone");
  });

  it("slots by the roster, falling back to the duel's for an id it does not list", () => {
    const f = table();
    expect(slotOf(f, f.you)).toBe(0);
    expect(slotOf(f, 3)).toBe(asSlot(player(f, 3).colour));
    expect(slotOf(f, 99)).toBe(1);
  });

  it("names a world's holder and an event's actor by id", () => {
    const f = table();
    const ember = held(f);
    expect(ownerName(f, ember.owner, ember.owner_id)).toBe("Sovereign 2");
    expect(ownerName(f, "you", 1)).toBe("you");
    expect(ownerName(f, null, null, "no one")).toBe("no one");
    expect(actorOf(f, { actor: "rival", actor_id: 3 })?.name).toBe("Sovereign 3");
    // an older event without an id: the lead opponent
    expect(actorOf(f, { actor: "rival", actor_id: null })?.id).toBe(f.rival!.id);
  });

  it("orders the table: the lead first, the rest by seat, the defeated last in the order they fell", () => {
    const f = table();
    const lead = f.rival!.id;
    const others = [2, 3, 4].filter((id) => id !== lead);
    const out = others[0]!;
    player(f, out).defeated = true;
    player(f, out).defeated_tick = 90;
    expect(pressingOrder(f).map((p) => p.id)).toEqual([lead, ...others.slice(1), out]);
    expect(standing(f).map((p) => p.id)).not.toContain(out);
  });

  it("puts the winner first in the standings, with the worlds the outcome recorded", () => {
    const f = fixtureFrame("tb-won-sovereign"); // fixture: tb-won-sovereign
    const rows = standings(f);
    expect(rows[0]!.player.you).toBe(true);
    expect(rows[0]!.winner).toBe(true);
    // a defeated player's count is 0 by definition (stage 8): its worlds are remnants; the card shows a dash
    const s3 = rows.find((r) => r.player.id === 3)!;
    expect(s3.player.defeated).toBe(true);
    expect(s3.worlds).toBe(0);
  });

  it("ranks those still standing above the defeated, the last to fall first", () => {
    const f = youDefeated();
    const rows = standings(f).slice(1);
    const firstOut = rows.findIndex((r) => r.player.defeated);
    expect(firstOut).toBeGreaterThan(-1);
    expect(rows.slice(firstOut).every((r) => r.player.defeated)).toBe(true);
    const ticks = rows.slice(firstOut).map((r) => r.player.defeated_tick ?? 0);
    expect([...ticks].sort((a, b) => b - a)).toEqual(ticks);
  });
});

describe("exchange", () => {
  it("keeps an amount inside the offer: at least one while anything can be bought", () => {
    expect(clampAmount(5, { max: 3 })).toBe(3);
    expect(clampAmount(0, { max: 3 })).toBe(1);
    expect(clampAmount(Number.NaN, { max: 3 })).toBe(1);
    expect(clampAmount(2.7, { max: 3 })).toBe(2);
    expect(clampAmount(4, { max: 0 })).toBe(0);
    expect(clampAmount(4, null)).toBe(0);
  });

  it("prices at the sim's rate and finds the offer for a pair", () => {
    const f = analytical().frame();
    const o = offerFor(f, "common", "rare")!;
    expect(o.enabled).toBe(true);
    expect(o.rate).toBeGreaterThan(1);
    expect(priceOf(o, 4)).toBe(4 * o.rate);
    expect(offerFor(f, "rare", "rare")).toBeNull();
  });
});

describe("war at a table", () => {
  it("names both parties a fleet fights at a three-party siege: the besieger in orbit, the holder below", () => {
    // a world Sovereign 2 holds, besieged by Sovereign 4 under a siege the engine fought on one of yours
    const siege = idleUntil("full", ["aggressor", "aggressor", "aggressor"], (f) => f.bodies.some((b) => b.owner === "you" && b.contest), "a siege of yours", 4000, 10);
    const contest = siege.bodies.find((b) => b.owner === "you" && b.contest)!.contest!;
    const ember = { ...held(table()), contest: { ...contest, attacker: "rival" as const, attacker_id: 4 } };
    expect(forecastSides(ember, "attack")).toEqual({ orbit: 4, surface: 2 });
    // a world nobody besieges: its holder at both stages
    const quiet = { ...ember, contest: null };
    expect(forecastSides(quiet, "attack")).toEqual({ orbit: 2, surface: 2 });
    // relieving your own world: the besieger in orbit, and on the surface only once it has landed
    const mine = { ...ember, owner: "you" as const, owner_id: 1 };
    expect(forecastSides(mine, "relief")).toEqual({ orbit: 4, surface: 4 });
    expect(forecastSides({ ...mine, contest: { ...ember.contest!, stage: "blockade" as const } }, "relief")).toEqual({ orbit: 4, surface: null });
  });

  it("calls a forecast unknown when a stage's defence was never seen", () => {
    const base = { orbit: null, surface: null, result: "occupation" as const, hold_ticks: 60, cut_ticks: null, summary: "", stale: false };
    expect(unknownDefence(base)).toBe(false);
    expect(unknownDefence({ ...base, result: "unknown" })).toBe(true);
    const stage = { attack: 10, defence: 0, attacker_wins: true, attacker_losses: { ships: 0, troops: 0 }, defender_losses: { ships: 0, troops: 0 }, defence_known: false, ticks: Number.NaN };
    expect(unknownDefence({ ...base, orbit: stage })).toBe(true);
  });

  it("keeps the last defence observation time fixed as the clock advances", () => {
    const d = { orbital: 22, surface: 14 };
    expect(defenceIntel({ owner: "you", defence: d, intel_tick: 500, garrison: null }, 500)).toEqual({ kind: "own", defence: d });
    expect(defenceIntel({ owner: "rival", defence: d, intel_tick: 500, garrison: null }, 500)).toEqual({ kind: "live", defence: d });
    const rival = { owner: "rival" as const, defence: d, intel_tick: 370, garrison: null };
    expect(defenceIntel(rival, 500)).toEqual({ kind: "seen", defence: d, observedTick: 370 });
    expect(defenceIntel(rival, 900)).toEqual(defenceIntel(rival, 500));
    // A salvo at 500 refreshed only interception. The last defence reading was at the start.
    const surveyed = { ...d, observed_tick: 0 };
    expect(defenceIntel({ owner: "rival", defence: surveyed, intel_tick: 500, garrison: null }, 500)).toEqual({ kind: "seen", defence: surveyed, observedTick: 0 });
    expect(defenceIntel({ owner: "rival", defence: null, intel_tick: null, garrison: null }, 500)).toEqual({ kind: "unknown" });
    // an engine that does not date what it saw keeps the garrison figure
    expect(defenceIntel({ owner: "rival", defence: null, intel_tick: null, garrison: 9 }, 500)).toEqual({ kind: "legacy", garrison: 9 });
    // an unheld world that is not a remnant has nothing to say
    expect(defenceIntel({ owner: null, defence: null, intel_tick: null, garrison: null }, 500)).toBeNull();
  });
});

describe("ascensions at a table", () => {
  it("lists every opponent's ascension, the lead first, each with its player", () => {
    const f = table();
    const run = { kind: "ascension" as const, target_tier: 5, target_name: "Ascension", progress_ticks: 30, required_ticks: 300, stalled: false, site: held(f).id, interruption: null };
    player(f, 3).training = { ...run };
    player(f, 4).training = { ...run, progress_ticks: null, required_ticks: null };
    f.rival = { ...f.rival!, id: 4 };
    const all = ascensions(f).filter((a) => a.side === "rival");
    expect(all.map((a) => a.player)).toEqual([4, 3]);
    expect(all[0]!.progress).toBeNull();
    expect(all[1]!.progress).toBeCloseTo(0.1);
  });
});

describe("the result at a table", () => {
  it("won by the model: the nearest rival, the standings", () => {
    const f = fixtureFrame("tb-won-model"); // fixture: tb-won-model
    const r = tableResultCopy(f.match.outcome!, f, f.events);
    expect(r.won).toBe(true);
    expect(r.kicker).toBe("Match won · the model");
    // the nearest: the opponent at the highest tier
    const top = Math.max(...f.players.filter((p) => !p.you).map((p) => p.model.tier));
    const near = f.players.find((p) => !p.you && p.model.tier === top)!;
    expect(r.line).toContain(`while ${near.name}, the nearest, was at ${near.model.name}`);
    expect(r.standings[0]!.player.you).toBe(true);
    // every seat, with the worlds the outcome recorded for it
    const recorded = new Map(f.match.outcome!.worlds.map((w) => [w.id, w.worlds]));
    expect(r.standings.map((s) => s.worlds)).toEqual(r.standings.map((s) => recorded.get(s.player.id)));
    expect(r.standings).toHaveLength(4);
  });

  it("won as the last sovereign: how many fell, the last of them, whose homeworlds you took", () => {
    const f = fixtureFrame("tb-won-sovereign"); // fixture: tb-won-sovereign
    const r = tableResultCopy(f.match.outcome!, f, f.events);
    expect(r.kicker).toBe("Match won · last sovereign standing");
    expect(r.line).toContain("Three rivals fell");
    // the last to fall, by the roster's own tick
    const last = f.players.filter((p) => !p.you).sort((x, y) => (y.defeated_tick ?? 0) - (x.defeated_tick ?? 0))[0]!;
    expect(r.line).toContain(`the last of them ${last.name} at ${fmtClock(last.defeated_tick!)}`);
    // in this game you took every one of their homeworlds
    expect(r.line).toContain("You took the homeworlds of Sovereign 2, Sovereign 3 and Sovereign 4.");
  });

  it("lost to another's model: who, and where you stood", () => {
    const f = fixtureFrame("tb-lost-model"); // fixture: tb-lost-model
    const r = tableResultCopy(f.match.outcome!, f, f.events);
    expect(r.won).toBe(false);
    expect(r.title).toBe(`Sovereign ${f.match.outcome!.winner_id} reached Strategic first.`);
    expect(r.line).toContain("Yours stands at");
  });

  it("your own defeat while others play on: who took your homeworld, who is closest to winning", () => {
    const f = youDefeated();
    const { taker, world } = yourFall(f);
    const r = tableResultCopy(f.match.outcome!, f, f.events);
    expect(r.out).toBe(true);
    expect(r.kicker).toBe("Defeated · out of the match");
    expect(r.title).toBe("You lost your homeworld.");
    expect(r.line).toContain(`Sovereign ${taker} took ${world.name} at ${fmtClock(player(f, f.you).defeated_tick!)}.`);
    const closest = r.standings[0]!.player;
    expect(closest.you).toBe(false);
    expect(r.line).toContain(`${closest.name} is closest to winning`);
  });

  it("your defeat, then the table decided: the final result, with your fall as its story", () => {
    const f = youDefeated();
    const { taker, world } = yourFall(f);
    // everyone but the one who took your homeworld has fallen since: it is the last sovereign standing
    for (const p of f.players) if (!p.you && p.id !== taker) Object.assign(p, { defeated: true, defeated_tick: f.tick });
    const r = tableResultCopy({ ...f.match.outcome!, winner_id: taker, path: "conquest" }, f, f.events);
    expect(r.out).toBe(false);
    expect(r.kicker).toBe("Match lost · conquest");
    expect(r.title).toBe(`Sovereign ${taker} is the last sovereign standing.`);
    expect(r.line).toContain(`Sovereign ${taker} took ${world.name} at`);
    expect(r.line).not.toContain("plays on");
    // a hosted server's word wins over the frame either way
    expect(tableResultCopy(f.match.outcome!, f, f.events, false).out).toBe(true);
    const going = youDefeated();
    expect(tableResultCopy(going.match.outcome!, going, going.events, true).kicker).toMatch(/^Match lost/);
  });
});

describe("the log at a table", () => {
  const f = table();
  const ember = held(f).id;
  const name = held(f).name;

  it("names the acting opponent where a duel said 'Rival'", () => {
    expect(eventLine(event({ kind: "raid_launched", actor: "rival", actor_id: 3, body: ember }), f.bodies, f)).toBe(`Sovereign 3's raid launched toward ${name}.`);
    expect(eventLine(event({ kind: "world_captured", actor: "rival", actor_id: 4, target_id: 2, body: ember }), f.bodies, f)).toBe(`Sovereign 4 took ${name} from Sovereign 2.`);
    expect(eventLine(event({ kind: "world_lost", actor: "rival", actor_id: 4, body: ember }), f.bodies, f)).toBe(`${name} lost to Sovereign 4.`);
  });

  it("keeps the duel's words in a duel", () => {
    const one = duel();
    const b = one.bodies.find((x) => x.owner === "you")!;
    expect(eventLine(event({ kind: "raid_launched", actor: "rival", actor_id: 2, body: b.id }), one.bodies, one)).toBe(`Rival raid launched toward ${b.name}.`);
  });

  it("writes the table's own events", () => {
    // out the moment the homeworld goes: to whoever took it, or to nobody when it was destroyed
    expect(eventLine(event({ kind: "player_defeated", actor: "rival", actor_id: 2, target_id: 4, text: "Sovereign 2 was defeated." }), f.bodies, f)).toBe(
      "Sovereign 2 lost their homeworld to Sovereign 4 and is out of the match.",
    );
    expect(eventLine(event({ kind: "player_defeated", actor: "rival", actor_id: 2, text: "Sovereign 2 was defeated." }), f.bodies, f)).toBe(
      "Sovereign 2 lost their homeworld and is out of the match.",
    );
    expect(eventLine(event({ kind: "player_defeated", actor: "you", actor_id: 1, target_id: 4, text: "Sovereign 1 was defeated." }), f.bodies, f)).toBe(
      "You lost your homeworld to Sovereign 4. You are out of the match.",
    );
    expect(eventLine(event({ kind: "siege_withdrawn", actor: "rival", actor_id: 4, body: ember }), f.bodies, f)).toBe(`Sovereign 4 withdrew from the siege of ${name}.`);
    expect(eventLine(event({ kind: "siege_withdrawn", actor: "you", actor_id: 1, body: ember }), f.bodies, f)).toBe(`Your fleet withdrew from the siege of ${name}.`);
    expect(
      eventLine(
        event({ kind: "training_relay_located", actor: "rival", body: ember, text: `${name} supplies the most compute of the surveyed colonies vulnerable to your raid (strength 6).` }),
        f.bodies,
        f,
      ),
    ).toBe(`Raid target: ${name} supplies the most compute of Sovereign 2's surveyed colonies your raid can cut (raid strength 6).`);
  });

  it("puts back the durations the sim leaves to duration_ticks", () => {
    expect(eventLine(event({ kind: "relay_cut", actor: "you", actor_id: 1, target_id: 2, body: ember, duration_ticks: 90 }), f.bodies, f)).toBe(
      `${name}'s relay cut for ${fmtDuration(90)}. It is out of Sovereign 2's network.`,
    );
  });

  it("trusts a viewer-relative tone from an engine that names players, and reads kind and side otherwise", () => {
    // between two others: plain news, not bad for you
    expect(eventTone(event({ kind: "world_captured", actor: "rival", actor_id: 4, target_id: 2, tone: "info" }))).toBe("info");
    // an older event with only a side: the side decides
    expect(eventTone(event({ kind: "world_captured", actor: "rival", tone: "info" }))).toBe("bad");
  });
});

describe("game: per-opponent news and the remembered table", () => {
  it("reports the first of each kind of change, the lead first", () => {
    const prev = table();
    const f = clone(prev);
    player(f, 3).defeated = true;
    player(f, 4).training = { kind: "training", target_tier: 3, target_name: "Strategic", progress_ticks: null, required_ticks: null, stalled: false, site: null, interruption: null };
    expect(tableNews(prev, f)).toEqual({ defeated: 3, run: 4 });
    expect(tableNews(prev, prev)).toEqual({});
  });

  it("reads the remembered rivals, refusing anything it does not know", () => {
    expect(parseRivals('["easy","aggressor"]')).toEqual(["easy", "aggressor"]);
    // an empty table is a table: the player set it to play alone
    expect(parseRivals("[]")).toEqual([]);
    expect(parseRivals('["easy","easy","easy","easy"]')).toBeNull();
    expect(parseRivals('["nobody"]')).toBeNull();
    expect(parseRivals("not json")).toBeNull();
    expect(parseRivals(null)).toBeNull();
  });
});
