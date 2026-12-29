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
    const { sim } = newGame("full", { seed: 181, rivals: ["easy"] });
    const report = sim.parity;
    expect(report).toMatchObject({ passed: true, attempts: 2, sample_step: 1, window_ticks: 240 });
    expect(report?.checks).toHaveLength(8);
    const settings = { spacing: 91, planet_focus: "ice", home_moons: 2, orbit_speed_percent: 150 };
    expect(report).toMatchObject(settings);
    expect(report).not.toHaveProperty("archetype");
    expect(sim.frame(0)).not.toHaveProperty("parity");
    const snapshot = sim.save();
    sim.newGame(181, "full", []);
    expect(sim.parity).toEqual(report);
    sim.newGame(181, "full", ["standard", "aggressor"]);
    expect(sim.parity).toMatchObject(settings);
    expect(sim.parity?.checks[0]?.seat_ticks).toHaveLength(3);
    sim.load(snapshot);
    expect(sim.parity).toEqual(report);
    const legacy = JSON.parse(snapshot);
    delete legacy.scenario.parity.orbit_speed_percent;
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

  it("changes the home year independently of spacing, planet focus, moon count and local moon periods", () => {
    for (const [seed, rate, year] of [[855, 50, 7196], [647, 75, 4798], [5098, 100, 3598], [4, 125, 2879], [7386, 150, 2399]] as const) {
      const game = newGame("full", { seed });
      expect(game.sim.parity).toMatchObject({
        spacing: 93, planet_focus: "asteroid_belt", home_moons: 2, orbit_speed_percent: rate, passed: true,
      });
      const home = game.home();
      expect(home.orbit.period_ticks).toBe(year);
      const moons = game.frame().bodies.filter(b => b.orbit.parent === home.id);
      expect(moons.map(b => b.orbit.period_ticks)).toEqual([180, 180]);
    }
  });

  it("treats a pre-speed save as normal speed and keeps its existing orbits", () => {
    const { sim } = newGame("full", { seed: 42 });
    const old = JSON.parse(sim.save());
    delete old.scenario.parity.orbit_speed_percent;
    const orbits = sim.frame(0).bodies.map(b => b.orbit);
    sim.newGame(0, "full", ["easy"]);
    expect(sim.parity).toMatchObject({ orbit_speed_percent: 50 });
    sim.load(JSON.stringify(old));
    expect(sim.parity).toMatchObject({ orbit_speed_percent: 100 });
    expect(sim.frame(0).bodies.map(b => b.orbit)).toEqual(orbits);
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
