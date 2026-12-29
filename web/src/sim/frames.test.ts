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
  it("resolves the same map by system name or number without disturbing the active game", () => {
    const { sim } = newGame("full", { seed: 482913, rivals: ["easy"] });
    const identity = { name: "Vaelora", seed: "482913", spectral_class: "F2" };
    const snapshot = sim.save();
    expect(sim.system).toEqual(identity);
    expect(sim.resolveSeed("  vAeLoRa ")).toEqual(identity);
    expect(sim.resolveSeed("482 913")).toEqual(identity);
    expect(sim.resolveSeed("42abc")).toBeNull();
    expect(sim.resolveSeed("0")?.seed).toBe("0");
    expect(sim.save()).toBe(snapshot);
    sim.newGame("Vaelora", "full", ["easy"]);
    expect(sim.save()).toBe(snapshot);
    expect(sim.frame(0)).not.toHaveProperty("system");
  });

  it("preserves exact large seed addresses through new games, names and reloads", () => {
    const { sim } = newGame("full");
    for (const seed of ["9007199254740993", "18446744073709551615"]) {
      sim.newGame(seed, "full", []);
      const identity = sim.system!;
      expect(identity.seed).toBe(seed);
      const snapshot = sim.save();
      sim.newGame(identity.name, "full", []);
      expect(sim.save()).toBe(snapshot);
      sim.newGame(0, "full", []);
      sim.load(snapshot);
      expect(sim.system).toEqual(identity);
    }
  });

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
    delete legacy.scenario.parity.star;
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
    for (const [seed, rate, year] of [[9861, 50, 7196], [31504, 75, 4798], [20892, 100, 3598], [27061, 125, 2879], [40268, 150, 2399]] as const) {
      const game = newGame("full", { seed });
      expect(game.sim.parity).toMatchObject({
        spacing: 93, planet_focus: "asteroid_belt", home_moons: 2, orbit_speed_percent: rate, passed: true,
        star: { kind: "yellow_white", habitable_inner: 608, habitable_outer: 912 },
      });
      const home = game.home();
      expect(home.orbit.period_ticks).toBe(year);
      const moons = game.frame().bodies.filter(b => b.orbit.parent === home.id);
      expect(moons.map(b => b.orbit.period_ticks)).toEqual([180, 180]);
    }
  });

  it("keeps every home and habitable planet in the star's zone across modes and table sizes", () => {
    for (const [seed, kind, radius, spectrum] of [
      [6, "red_dwarf", 520, "M8"], [2, "orange_dwarf", 600, "K7"],
      [0, "yellow_dwarf", 680, "G3"], [1, "yellow_white", 760, "F6"],
    ] as const) {
      for (const mode of ["skirmish", "full"] as const) {
        const game = newGame(mode, { seed, rivals: mode === "full" ? ["standard", "easy", "easy"] : [] });
        const star = game.sim.parity!.star!;
        expect(star.kind).toBe(kind);
        expect(game.sim.system?.spectral_class).toBe(spectrum);
        expect(game.home().orbit.radius).toBe(radius);
        for (const body of game.frame().bodies) {
          if (body.kind === "habitable_planet") {
            expect(body.orbit.radius).toBeGreaterThanOrEqual(star.habitable_inner);
            expect(body.orbit.radius).toBeLessThanOrEqual(star.habitable_outer);
          }
          if (body.kind === "ice_world") expect(body.orbit.radius).toBeGreaterThan(star.habitable_outer);
        }
      }
    }
  });

  it("treats a pre-speed save as normal speed and keeps its existing orbits", () => {
    const { sim } = newGame("full", { seed: 42 });
    const old = JSON.parse(sim.save());
    delete old.scenario.parity.orbit_speed_percent;
    delete old.scenario.parity.star;
    const orbits = sim.frame(0).bodies.map(b => b.orbit);
    sim.newGame(0, "full", ["easy"]);
    expect(sim.parity).toMatchObject({ orbit_speed_percent: 50 });
    sim.load(JSON.stringify(old));
    expect(sim.parity).toMatchObject({ orbit_speed_percent: 100 });
    expect(sim.parity?.star).toBeUndefined();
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
