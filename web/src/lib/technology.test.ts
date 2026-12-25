import { describe, expect, it } from "vitest";
import { engine } from "../test/engine";
import { fixtureGame } from "../test/fixtures";
import { installationEffect, technologyTree } from "./technology";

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
