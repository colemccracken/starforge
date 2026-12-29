/**
 * The contract's frame invariants (test/frameCheck), held against the real
 * engine: a new game under each ruleset and table, played on by its bots
 * for a while, every frame checked as the page would read it.
 */
import { describe, expect, it } from "vitest";
import type { MatchMode, Personality } from "./contract";
import { checkFrame, checkStage10, expectNormalizes } from "../test/frameCheck";
import { newGame } from "../test/engine";

const STEP = 60;
const LONG = 1800;

function playOn(mode: MatchMode, rivals: readonly Personality[] | undefined, label: string, check: (f: ReturnType<ReturnType<typeof newGame>["frame"]>, at: string) => void): void {
  const game = newGame(mode, { rivals });
  let f = game.frame();
  check(f, `${label} @0`);
  for (let t = STEP; t <= LONG && !f.match.outcome; t += STEP) {
    f = game.step(STEP);
    check(f, `${label} @${f.tick}`);
  }
}

describe("real frames keep the contract", () => {
  it("keeps the original map assessment on reload and clears it for older saves and the tutorial", () => {
    const { sim } = newGame("full", { seed: 141, rivals: ["easy"] });
    const report = sim.parity;
    expect(report).toMatchObject({ passed: true, attempts: 2, sample_step: 1, window_ticks: 240 });
    expect(report?.checks).toHaveLength(8);
    expect(report).toMatchObject({ spacing: 64, planet_focus: "asteroid_belt", home_moons: 2 });
    expect(report).not.toHaveProperty("archetype");
    expect(sim.frame(0)).not.toHaveProperty("parity");
    const snapshot = sim.save();
    sim.newGame(141, "full", []);
    expect(sim.parity).toEqual(report);
    sim.newGame(141, "full", ["standard", "aggressor"]);
    expect(sim.parity).toMatchObject({ spacing: 64, planet_focus: "asteroid_belt", home_moons: 2 });
    expect(sim.parity?.checks[0]?.seat_ticks).toHaveLength(3);
    sim.load(snapshot);
    expect(sim.parity).toEqual(report);
    const legacy = JSON.parse(snapshot);
    delete legacy.scenario.parity.spacing;
    delete legacy.scenario.parity.planet_focus;
    legacy.scenario.parity.archetype = "twin_moons";
    sim.load(JSON.stringify(legacy));
    expect(sim.parity).toEqual(legacy.scenario.parity);
    delete legacy.scenario.parity;
    sim.load(JSON.stringify(legacy));
    expect(sim.parity).toBeUndefined();
    sim.load(snapshot);
    sim.newGame(42, "opening");
    expect(sim.parity).toBeUndefined();
  });

  it("the opening", () => {
    playOn("opening", undefined, "opening", (f, at) => checkStage10(f, at));
  });

  for (const [label, mode, rivals] of [
    ["skirmish, one rival", "skirmish", ["standard"]],
    ["the full game, one rival", "full", ["standard"]],
    ["the full game, a table of four", "full", ["easy", "standard", "aggressor"]],
    ["the full game, alone", "full", []],
  ] as const) {
    it(label, () => {
      playOn(mode, rivals, label, (f, at) => {
        checkStage10(f, at);
        checkFrame(f, at, mode);
        expectNormalizes(f);
      });
    });
  }

  it("a war: three aggressors take an idle player's worlds until it is out", () => {
    const game = newGame("full", { rivals: ["aggressor", "aggressor", "aggressor"] });
    let f = game.frame();
    const seen = new Set<string>();
    for (let i = 0; i < 400 && !f.match.outcome; i++) {
      f = game.step(10);
      const at = `aggressors @${f.tick}`;
      checkStage10(f, at);
      checkFrame(f, at, "full");
      for (const b of f.bodies) if (b.contest) seen.add(b.contest.stage);
    }
    // the war reached the player: a fleet in orbit over a world of theirs, and the end
    expect(seen.size).toBeGreaterThan(0);
    expect(f.match.outcome?.winner).toBe("rival");
    expect(f.players.find((p) => p.you)?.defeated).toBe(true);
  });
});
