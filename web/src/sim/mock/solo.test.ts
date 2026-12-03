/**
 * Stage 9, the solo game: the full rules with an empty table. The mock's
 * solo frames must be whole frames (frameCheck, which runs the solo rules
 * whenever `match.players` is 1), survive normalize unchanged, step for a
 * long while without anything that needs another player, and end only in a
 * win by the model.
 */
import { describe, expect, it } from "vitest";
import { normalizeFrame } from "../normalize";
import { MockSim } from "./mock";
import { PRESETS, applyPreset } from "./presets";
import { checkFrame } from "./frameCheck";

function solo(seed = 42): MockSim {
  const sim = new MockSim(seed);
  sim.newGame(seed, "full", []);
  return sim;
}

describe("a solo game in the mock", () => {
  it("starts with one seat, no rival, no strike machinery, and the duel's system with the second home unclaimed", () => {
    const sim = solo();
    const f = sim.frame(0);
    checkFrame(f, "solo tick 0", "full");
    expect(f.match).toMatchObject({ mode: "full", players: 1, strikes: false, outcome: null });
    expect(f.players).toHaveLength(1);
    expect(f.players[0]).toMatchObject({ id: 1, you: true, personality: null, training: null });
    expect(f.rival).toBeNull();
    // the same number of worlds as a duel on this seed: nothing removed, one home fewer
    const duel = new MockSim(42);
    duel.newGame(42, "full", ["standard"]);
    expect(f.bodies).toHaveLength(duel.frame(0).bodies.length);
    expect(f.bodies.filter((b) => b.owner !== null).map((b) => b.owner)).toEqual(["you"]);
    // the first run is the game's: three worlds, as the first steps teach
    expect(f.training_option?.required_worlds).toBe(duel.frame(0).training_option?.required_worlds);
  });

  it("is a whole frame through normalize, unchanged", () => {
    const f = solo().frame(0);
    expect(normalizeFrame(f)).toEqual(f);
  });

  it("plays on for twenty minutes with nothing that needs another player", () => {
    const sim = solo(7);
    let from = 0;
    for (let i = 0; i < 12; i++) {
      sim.step(100);
      const f = sim.frame(from);
      checkFrame(f, `solo +${f.tick}`, "full");
      expect(f.match.outcome).toBeNull();
      from = f.next_event_index;
    }
  });

  it("ends only in a win by the model, and never by being the last one standing", () => {
    const sim = solo();
    sim.debugTier(5);
    sim.debugOutcome("you", "model");
    const f = sim.frame(0);
    checkFrame(f, "solo won", "full");
    expect(f.match.outcome).toMatchObject({ winner: "you", path: "model", winner_id: 1 });
    expect(f.match.outcome?.worlds).toEqual([{ id: 1, worlds: 1 }]);
    expect(f.events.find((e) => e.kind === "match_won")?.text).toBe("Your model reached Superintelligence.");
  });

  it("saves and continues alone", () => {
    const sim = solo(9);
    sim.step(40);
    const snap = sim.save();
    const back = new MockSim(1);
    back.load(snap);
    const f = back.frame(0);
    expect(f.match.players).toBe(1);
    expect(f.rival).toBeNull();
    back.step(60);
    checkFrame(back.frame(0), "solo reloaded", "full");
  });

  it("keeps one to three rivals exactly as before", () => {
    for (const rivals of [["easy"], ["standard", "aggressor"], ["easy", "standard", "aggressor"]] as const) {
      const sim = new MockSim(5);
      sim.newGame(5, "full", [...rivals]);
      const f = sim.frame(0);
      expect(f.match.players).toBe(rivals.length + 1);
      expect(f.match.strikes).toBe(true);
      expect(f.rival).not.toBeNull();
    }
  });

  it("reaches every solo preset as a valid frame", () => {
    const names = PRESETS.filter((p) => p.group === "solo").map((p) => p.name);
    expect(names).toEqual(["solo-start", "solo-fresh", "solo-midgame", "solo-won"]);
    for (const name of names) {
      const sim = new MockSim(1);
      const res = applyPreset(sim, name);
      const f = sim.frame(0);
      checkFrame(f, name, "full");
      expect(f.match.players, name).toBe(1);
      if (name === "solo-start") expect(res).toMatchObject({ start: "full", rivals: [] });
      if (name === "solo-won") expect(f.match.outcome?.winner).toBe("you");
      if (name === "solo-midgame") {
        expect(f.model.tier).toBe(2);
        expect(f.bodies.filter((b) => b.owner === "you").length).toBeGreaterThanOrEqual(5);
        // the one fight a solo game has: a force bound for the remnant
        const remnant = f.bodies.find((b) => b.traits?.remnant);
        expect(f.transits.some((t) => t.destination === remnant?.id && (t.kind === "pacify" || t.kind === "fleet"))).toBe(true);
      }
    }
  });
});
