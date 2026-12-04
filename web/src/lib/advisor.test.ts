import { describe, expect, it } from "vitest";
import type { Frame } from "../sim/contract";
import { idleUntil, newGame } from "../test/engine";
import { fixtureFrame } from "../test/fixtures";
import { ADVICE_HOLD, ADVICE_REST, Advisor, isUrgent, observations } from "./advisor";
import { incoming } from "./war";

const clone = (f: Frame): Frame => structuredClone(f);

/** Real skirmishes you do not play: what the bots bring about. */
const attacked = () => idleUntil("skirmish", ["aggressor"], (f) => incoming(f).length > 0, "a rival attack in sight", 4000, 10);
const runUnknown = () => idleUntil("skirmish", ["standard"], (f) => !!f.rival?.training && f.rival.training.progress_ticks === null, "a rival run");
const runKnown = () =>
  idleUntil("skirmish", ["standard"], (f) => f.rival?.training?.target_tier === f.match.winning_tier && f.rival.training.progress_ticks !== null, "the rival's winning run in view");
const decided = (rival: "standard" | "aggressor") => idleUntil("skirmish", [rival], (f) => !!f.match.outcome, "the rival's win", 4000, 10);

describe("advisor: what is true of a frame", () => {
  it("says nothing in the opening, or once the match is decided", () => {
    const opening = newGame("opening");
    opening.colony();
    expect(observations(opening.frame())).toEqual([]);
    // the rival's run won, and the rival's conquest
    expect(observations(decided("standard"))).toEqual([]);
    expect(observations(decided("aggressor"))).toEqual([]);
  });

  it("puts a rival attack on your world first", () => {
    const f = attacked();
    const o = observations(f)[0]!;
    expect(o.kind).toBe("inbound");
    if (o.kind !== "inbound") return;
    expect(o.transit.owner).toBe("rival");
    expect(o.target.owner).toBe("you");
    expect(isUrgent(o)).toBe(true);
  });

  it("does not treat a rival probe or colony package as a threat", () => {
    for (const kind of ["survey", "claim"] as const) {
      const f = clone(attacked());
      for (const t of f.transits) if (t.owner === "rival") t.kind = kind;
      expect(observations(f).some((o) => o.kind === "inbound")).toBe(false);
    }
  });

  it("explains a stall by the cut relay rather than by throughput", () => {
    // fixture: sk-relay-cut (a raid cut the relay your run needs)
    const all = observations(fixtureFrame("sk-relay-cut"));
    const cut = all.find((o) => o.kind === "relay_cut");
    expect(cut && cut.kind === "relay_cut" && cut.stalled).toBe(true);
    expect(cut && cut.kind === "relay_cut" && cut.restore).toBeGreaterThan(0);
    expect(all.some((o) => o.kind === "stalled")).toBe(false);
  });

  it("knows a rival run's progress only when the frame does, and which run wins", () => {
    const hidden = observations(runUnknown()).find((o) => o.kind === "rival_run");
    expect(hidden?.kind === "rival_run" && hidden.remaining).toBeNull();
    expect(hidden?.kind === "rival_run" && hidden.wins).toBe(false);
    expect(isUrgent(hidden!)).toBe(false);

    const known = observations(runKnown()).find((o) => o.kind === "rival_run");
    expect(known?.kind === "rival_run" && known.remaining).toBeGreaterThan(0);
    expect(known?.kind === "rival_run" && known.wins).toBe(true);
    expect(isUrgent(known!)).toBe(true);
  });

  it("mentions a launch window that opens soon on a world you do not hold", () => {
    // fixture: sk-window (waiting 60 ticks shortens the claim flight)
    const f = fixtureFrame("sk-window");
    const w = observations(f).find((o) => o.kind === "window");
    expect(w?.kind).toBe("window");
    if (w?.kind !== "window") return;
    expect(w.best).toBeLessThan(w.now);
    expect(w.wait).toBeGreaterThan(0);
    expect(w.body.owner).toBeNull();
  });

  it("orders observations by urgency", () => {
    // fixture: sk-relay-cut
    const f = clone(fixtureFrame("sk-relay-cut"));
    const raid = attacked().transits.find((t) => t.owner === "rival" && t.kind === "fleet")!;
    const target = f.bodies.find((b) => b.owner === "you")!;
    f.transits.push({ ...raid, destination: target.id });
    const kinds = observations(f).map((o) => o.kind);
    expect(kinds[0]).toBe("inbound");
    expect(kinds.indexOf("relay_cut")).toBeGreaterThan(0);
  });
});

describe("advisor: holding the line still", () => {
  it("says advice for a while, then rests it", () => {
    const f = runUnknown();
    const p = new Advisor();
    const first = p.pick(f, 0)!;
    expect(first).not.toBeNull();
    expect(isUrgent(first)).toBe(false);
    for (let t = 1; t < ADVICE_HOLD; t++) expect(p.pick(f, t)?.key).toBe(first.key);
    for (let t = ADVICE_HOLD; t < ADVICE_HOLD + ADVICE_REST; t++) expect(p.pick(f, t)?.key).not.toBe(first.key);
    // and once rested, it may be said again
    let back = false;
    for (let t = ADVICE_HOLD + ADVICE_REST; t < ADVICE_HOLD + ADVICE_REST * 10 && !back; t++) back = p.pick(f, t)?.key === first.key;
    expect(back).toBe(true);
  });

  it("falls quiet when every piece of advice has been said", () => {
    const f = runUnknown();
    const p = new Advisor();
    const said = new Set<string>();
    let quiet = false;
    for (let t = 0; t < ADVICE_HOLD * 20 && !quiet; t++) {
      const o = p.pick(f, t);
      if (o) said.add(o.key);
      else quiet = true;
    }
    expect(quiet).toBe(true);
    expect(said.size).toBe(observations(f).length);
  });

  it("keeps an urgent fact for as long as it is true", () => {
    const f = attacked();
    const p = new Advisor();
    const first = p.pick(f, 0)!;
    expect(first.kind).toBe("inbound");
    expect(p.pick(f, ADVICE_HOLD * 10)?.key).toBe(first.key);
  });

  it("lets something more urgent interrupt advice at once", () => {
    const p = new Advisor();
    expect(isUrgent(p.pick(runUnknown(), 0)!)).toBe(false);
    expect(p.pick(attacked(), 3)?.kind).toBe("inbound");
  });

  it("does not swap one fact for another of the same weight", () => {
    // fixture: sk-relay-cut
    const f = fixtureFrame("sk-relay-cut");
    const p = new Advisor();
    const first = p.pick(f, 0)!;
    expect(first.kind).toBe("relay_cut");
    // a second world loses its relay, and is listed ahead of the first
    const f2 = clone(f);
    const other = f2.bodies.find((b) => b.owner === "you" && b.relay?.status !== "cut")!;
    other.relay = { status: "cut", restore_ticks: 40 };
    f2.bodies = [other, ...f2.bodies.filter((b) => b.id !== other.id)];
    expect(observations(f2)[0]!.key).toBe(`cut:${other.id}`);
    expect(p.pick(f2, 1)?.key).toBe(first.key);
  });

  it("starts afresh on reset", () => {
    const f = runUnknown();
    const p = new Advisor();
    const first = p.pick(f, 0)!;
    p.pick(f, ADVICE_HOLD);
    p.reset();
    expect(p.pick(f, ADVICE_HOLD + 1)?.key).toBe(first.key);
  });
});
