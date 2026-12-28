import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { engine } from "../test/engine";
import { fixtureFrame, fixtureGame } from "../test/fixtures";
import type { InfraKind } from "../sim/contract";
import { INFRA_NAME } from "./format";
import { installationEffect, installationStats, levelChange, productionChanges, technologyTree } from "./technology";

const full = engine().rules("full");

describe("Technology tree", () => {
  it("places every playable research track on the diagram and preserves both levels", () => {
    const { tracks, paths, independent } = technologyTree(full, false);
    expect(tracks).toHaveLength(12);
    expect(Object.fromEntries(paths.map(({ first, parents }) => [first.track, parents.map((u) => u.id)]))).toEqual({
      model_distillation: ["power_systems_1", "datacenter_systems_1"],
      embodied_intelligence: ["extraction_and_industry_1", "propulsion_and_logistics_1"],
      swarm_tactics: ["orbital_warfare_1", "planetary_warfare_1"],
    });
    const diagram = [...paths.flatMap(({ first, parents }) => [...parents, first]), ...independent.map((t) => t.first)];
    expect(new Set(diagram)).toEqual(new Set(tracks.map((t) => t.first)));
    for (const { first, levels } of tracks) {
      expect(levels.map((l) => l.level)).toEqual([1, 2]);
      expect(levels[1]!.requires).toContain(first.id);
    }
  });

  it("follows the arsenal's research and same-world prerequisites and quotes every upgrade", () => {
    const { buildings, tracks } = technologyTree(full, false);
    expect(buildings).toHaveLength(12);
    for (const u of buildings) {
      expect(u.levels.map((l) => l.level)).toEqual(Array.from({ length: u.max_level }, (_, i) => i + 1));
      expect(installationEffect(u)).not.toMatch(/^$|undefined|NaN/);
    }
    const ordnance = tracks.find((t) => t.first.track === "strategic_ordnance")!.first;
    const arsenal = buildings.find((u) => u.id === "strategic_arsenal")!;
    expect(arsenal.requires).toEqual(expect.arrayContaining([ordnance.id, "datacenter"]));
    expect(arsenal.datacenter_level).toBe(3);
    expect(buildings.find((u) => u.id === "ascension_complex")?.datacenter_level).toBe(4);
  });

  it("respects the selected table, opening and victory tier", () => {
    const solo = technologyTree(full, true);
    expect(solo.buildings.some((b) => b.id === "strategic_arsenal")).toBe(false);
    expect(solo.tracks.some((t) => t.first.track === "strategic_ordnance")).toBe(false);
    expect(solo.paths.map((p) => p.first.track)).toEqual(["model_distillation", "embodied_intelligence"]);
    const skirmish = technologyTree(engine().rules("skirmish"), false);
    expect(skirmish.tracks.length).toBeGreaterThan(0);
    expect(skirmish.tracks.every((t) => t.levels.length === 1)).toBe(true);
    const opening = technologyTree(engine().rules("opening"), false);
    expect(opening.tracks).toHaveLength(0);
    expect(opening.buildings).toHaveLength(3);
  });

  it("distinguishes pending, abandoned and completed specializations in a running game", () => {
    const game = fixtureGame("mind-paths"); // fixture: mind-paths
    const tree = () => technologyTree(full, false, game.frame().research);
    game.order({ type: "start_research", track: "swarm_tactics" });
    expect(tree().pending?.first.track).toBe("swarm_tactics");
    expect(tree().chosen).toBeUndefined();
    game.order({ type: "cancel_research", track: "swarm_tactics" });
    expect(tree().pending).toBeUndefined();
    const run = game.order({ type: "start_research", track: "model_distillation" });
    game.step(run.research!.projects[0]!.required_ticks);
    expect(tree().chosen?.first.track).toBe("model_distillation");
    expect(tree().pending).toBeUndefined();
  });
});

describe("Installation progression", () => {
  const catalog = technologyTree(full, false);
  const building = (id: string) => catalog.buildings.find((b) => b.id === id)!;

  it("quotes total benefits and marginal gains for every valid building level", () => {
    for (const mode of ["opening", "skirmish", "full"] as const) {
      const tree = technologyTree(engine().rules(mode), false);
      for (const u of tree.buildings) {
        const stats = installationStats(u, tree.strike);
        for (const { level } of u.levels) {
          const changes = stats.map((s) => levelChange(s, level)).filter((c) => c !== null);
          expect(changes.some((c) => c.after > c.before), `${mode} ${u.id} level ${level}`).toBe(true);
          for (const c of changes) {
            expect(Number.isFinite(c.after)).toBe(true);
            expect(c.after).toBeGreaterThanOrEqual(c.before);
          }
        }
      }
    }
  });

  it("keeps the player reference in sync with the full game’s level totals", () => {
    const reference = readFileSync(new URL("../../../STARFORGE_REFERENCE.md", import.meta.url), "utf8");
    const section = reference.split("### Installation benefits by level")[1]!.split("\n### ")[0]!;
    const rows = section.split("\n").filter((line) => line.startsWith("| ")).slice(2)
      .map((row) => row.split("|").slice(1, -1).map((s) => s.trim()));
    for (const u of catalog.buildings) {
      const name = INFRA_NAME[u.id as InfraKind];
      const documented = rows.filter(([family]) => family === name).map((row) => row.slice(2));
      const expected = installationStats(u, full.strike).map(({ totals, percent }) =>
        Array.from({ length: 5 }, (_, index) => totals[index] === undefined ? "—" : String(totals[index]) + (percent ? "%" : "")),
      );
      expect(documented, name).toEqual(expected);
    }
  });

  it("accounts for the gas giant cap, the volatile bonus and different skirmish rates", () => {
    const harvest = building("harvest_platform");
    expect(installationStats(harvest, full.strike).map((s) => s.totals)).toEqual([
      [1, 2, 3, 4, 5], [1, 2, 3, 4, 5], [2, 4, 6],
    ]);
    const giant = installationStats(harvest, full.strike, "gas_giant");
    expect(giant.map((s) => levelChange(s, 4))).toEqual([null, null]);
    expect(giant.map((s) => levelChange(s, 2))).toEqual([
      { name: "Common", before: 1, after: 2 }, { name: "Volatiles", before: 2, after: 4 },
    ]);
    const skirmish = technologyTree(engine().rules("skirmish"), false);
    const platform = skirmish.buildings.find((u) => u.id === harvest.id)!;
    expect(installationStats(platform, null, "gas_giant")[1]!.totals[1]).toBe(8);
  });

  it("keeps mine scaling, stepped interception and single-level buildings distinct", () => {
    const stats = (id: string) => installationStats(building(id), full.strike).map((s) => s.totals);
    expect(stats("mining_site")).toEqual([[100, 150, 200, 250, 300]]);
    expect(stats("ground_defense_site")).toEqual([[12, 24, 36, 48, 60], [1, 1, 2, 2, 3]]);
    expect(stats("defense_lattice")).toEqual([[22, 44, 66, 88, 110], [1, 2, 3, 4, 5]]);
    expect(stats("strategic_arsenal")).toEqual([[4, 8]]);
    expect(stats("ascension_complex")).toEqual([[1]]);
    expect(installationStats(building("ground_defense_site"), null)).toHaveLength(1);
  });

  it("compares both materials against the actual world income with a mine present", () => {
    const frame = fixtureFrame("solo-midgame"); // fixture: solo-midgame
    for (const kind of ["habitable_planet", "gas_giant"] as const) {
      const world = frame.bodies.find((b) => b.intel === "owned" && b.kind === kind)!;
      const platform = world.infrastructure!.find((i) => i.kind === "harvest_platform")!;
      const { common, volatiles } = world.output!.income;
      expect(productionChanges(world, platform)).toEqual([
        { name: "Common", before: common, after: common + 1 },
        { name: "Volatiles", before: volatiles, after: volatiles + (kind === "gas_giant" ? 2 : 1) },
      ]);
    }
  });
});
