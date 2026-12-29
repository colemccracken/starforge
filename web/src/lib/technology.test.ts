import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { engine } from "../test/engine";
import { fixtureFrame, fixtureGame } from "../test/fixtures";
import type { InfraKind } from "../sim/contract";
import { INFRA_NAME } from "./format";
import { installationEffect, installationStats, levelChange, productionChanges, technologyTree } from "./technology";

const full = engine().rules("full");

describe("Technology tree", () => {
  it("aligns research, prerequisites and specialization with playable ages", () => {
    const { tracks } = technologyTree(full, false);
    expect(tracks.map((t) => t.first.track)).toEqual(["economy", "training", "inference", "defense", "military"]);
    for (const { first, levels } of tracks) {
      expect(levels.map((l) => l.level)).toEqual(first.track === "economy" ? [1, 2, 3, 4] : [2, 3, 4]);
      levels.forEach((node, i) => {
        expect(node.level).toBe(node.tier);
        expect(node.specialization).toBe(node.level === 4);
        expect(node.requires).toEqual(i ? ["datacenter", levels[i - 1]!.id] : ["datacenter"]);
      });
    }
  });

  it("documents every project in the player reference", () => {
    const reference = readFileSync(new URL("../../../STARFORGE_REFERENCE.md", import.meta.url), "utf8");
    const section = reference.split("### Core Technology Branches")[1]!.split("\n### ")[0]!;
    for (const { levels } of technologyTree(full, false).tracks) {
      for (const { choices } of levels) {
        for (const { name } of choices) expect(section).toContain(name);
      }
    }
  });

  it("offers two independent gains at every level after Foundation", () => {
    const { byChoice, tracks } = technologyTree(full, false);
    expect(byChoice.size).toBe(31);
    for (const { levels } of tracks) {
      for (const node of levels) {
        expect(node.choices).toHaveLength(node.level === 1 ? 1 : 2);
        expect(node.choices[0]!.effect).toBe(node.gain);
        if (node.level > 1) {
          const other = node.choices[1]!;
          expect(byChoice.get(other.id)).toBe(node);
          expect(other.effect).toBe(node.alternative!.effect);
          expect(other.effect).not.toBe(node.gain);
        }
      }
    }
    const training = byChoice.get("training_3")!;
    expect(training.choices[0]!.effect).toContain("10%");
    expect(training.description).toContain("20%");
  });

  it("follows the arsenal's research and same-world prerequisites and quotes every upgrade", () => {
    const { buildings, tracks } = technologyTree(full, false);
    expect(buildings).toHaveLength(10);
    for (const u of buildings) {
      expect(u.levels.map((l) => l.level)).toEqual(Array.from({ length: 5 - u.tier }, (_, i) => i + u.tier));
      expect(installationEffect(u)).not.toMatch(/^$|undefined|NaN/);
    }
    const ordnance = tracks.find((t) => t.first.track === "military")!.levels[1]!;
    const arsenal = buildings.find((u) => u.id === "strategic_arsenal")!;
    expect(arsenal.requires).toEqual(expect.arrayContaining([ordnance.id, "datacenter"]));
    expect(arsenal.datacenter_level).toBe(3);
    expect(buildings.find((u) => u.id === "ascension_complex")?.datacenter_level).toBe(4);
  });

  it("respects the selected table, opening and victory tier", () => {
    const solo = technologyTree(full, true);
    expect(solo.buildings.some((b) => b.id === "strategic_arsenal")).toBe(false);
    expect(solo.tracks.some((t) => t.first.track === "military")).toBe(false);
    expect(solo.tracks).toHaveLength(4);
    const skirmish = technologyTree(engine().rules("skirmish"), false);
    expect(skirmish.tracks.length).toBeGreaterThan(0);
    expect(skirmish.tracks.every((t) => t.levels.at(-1)?.level === 2)).toBe(true);
    const opening = technologyTree(engine().rules("opening"), false);
    expect(opening.tracks).toHaveLength(0);
    expect(opening.buildings).toHaveLength(3);
  });

  it("respects the single-project paths in older saves", () => {
    const research = fixtureFrame("mind-paths").research!;
    const tracks = research.tracks.map(t => ({ ...t, choice_levels: [] }));
    const tree = technologyTree(full, false, { ...research, tracks });
    expect(tree.byChoice.size).toBe(16);
    expect(tree.byChoice.has("military_4_alt")).toBe(false);
  });

  it("follows the selected technology in a live skirmish", () => {
    const game = fixtureGame("mind-agents"); // fixture: mind-agents
    const rules = engine().rules("skirmish");
    const pair = () => technologyTree(rules, false, game.frame().research).byChoice.get("military_2")!;
    expect(pair().choices.map(c => c.status)).toEqual(["Ready", "Ready"]);
    const run = game.order({ type: "start_research", track: "military", technology: "military_2_alt" });
    expect(pair().choices.map(c => c.status)).toEqual(["Locked", "Running"]);
    game.step(run.research!.projects[0]!.required_ticks);
    expect(pair().preferred.id).toBe("military_2_alt");
    expect(pair().choices.map(c => c.status)).toEqual(["Excluded", "Complete"]);
  });

  it("mixes an alternate and a primary project without awarding the skipped bonus", () => {
    const game = fixtureGame("mind-choices"); // fixture: mind-choices
    const before = game.frame().training_option!;
    const pair = () => technologyTree(full, false, game.frame().research).byChoice.get("training_3")!;
    for (const technology of ["training_2_alt", "training_3"]) {
      const run = game.order({ type: "start_research", track: "training", technology });
      const project = run.research!.projects[0]!;
      expect(project.technology).toBe(technology);
      game.step(project.required_ticks);
      if (technology === "training_2_alt") expect(pair().choices.map(c => c.status)).toEqual(["Ready", "Ready"]);
    }
    const after = game.frame().training_option!;
    expect(after.required_throughput).toBe(before.required_throughput - 50);
    expect(after.required_ticks).toBe(Math.ceil(before.required_ticks * 0.9));
    expect(after.cost).toEqual(before.cost);
    expect(pair().choices.map(c => c.status)).toEqual(["Complete", "Excluded"]);
  });

  it("distinguishes pending, abandoned and completed specializations in a running game", () => {
    const game = fixtureGame("mind-paths"); // fixture: mind-paths
    const tree = () => technologyTree(full, false, game.frame().research);
    const statuses = (id: string) => tree().byChoice.get(id)!.choices.map(c => c.status);
    game.order({ type: "start_research", track: "military", technology: "military_4_alt" });
    expect(statuses("military_4")).toEqual(["Locked", "Running"]);
    expect(statuses("training_4")).toEqual(["Locked", "Locked"]);
    expect(tree().pending?.first.track).toBe("military");
    expect(tree().chosen).toBeUndefined();
    game.order({ type: "cancel_research", track: "military" });
    expect(tree().pending).toBeUndefined();
    expect(statuses("training_4")).toEqual(["Ready", "Ready"]);
    const run = game.order({ type: "start_research", track: "training", technology: "training_4_alt" });
    game.step(run.research!.projects[0]!.required_ticks);
    expect(tree().chosen?.first.track).toBe("training");
    expect(statuses("training_4")).toEqual(["Excluded", "Complete"]);
    expect(statuses("military_4")).toEqual(["Excluded", "Excluded"]);
    expect(statuses("military_3")).toEqual(["Complete", "Excluded"]);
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
        Array.from({ length: 4 }, (_, index) => totals[index] === undefined ? "—" : String(totals[index]) + (percent ? "%" : "")),
      );
      expect(documented, name).toEqual(expected);
    }
  });

  it("quotes a direct orbital unlock and respects the gas giant cap", () => {
    const [solar] = installationStats(building("solar_array"), full.strike, "gas_giant");
    expect(levelChange(solar!, 1)).toBeNull();
    expect(levelChange(solar!, 2)).toEqual({ name: "Energy", before: 0, after: 76 });
    expect(levelChange(solar!, 3)).toEqual({ name: "Energy", before: 76, after: 114 });
    expect(levelChange(solar!, 4)).toBeNull();
  });

  it("keeps mine scaling, stepped interception and single-level buildings distinct", () => {
    const stats = (id: string) => installationStats(building(id), full.strike).map((s) => s.totals);
    expect(stats("mining_site")).toEqual([[100, 150, 200, 250]]);
    expect(stats("military_works")).toEqual([[12, 24, 36, 48], [6, 12, 18, 24], [1, 1, 2, 2]]);
    expect(stats("defense_lattice")).toEqual([[undefined, 44, 66, 88], [undefined, 2, 3, 4]]);
    expect(stats("strategic_arsenal")).toEqual([[undefined, undefined, 12, 16]]);
    expect(stats("ascension_complex")).toEqual([[undefined, undefined, undefined, 1]]);
    expect(installationStats(building("military_works"), null)).toHaveLength(2);
  });

  it("counts Distributed Reserves and Payload Fabrication once per installation", () => {
    const { research } = fixtureFrame("mind-paths"); // fixture: mind-paths
    const military = research!.tracks.find(t => t.kind === "military")!;
    military.completed = ["military_2_alt", "military_3", "military_4_alt"];
    military.level = 4;
    const stats = (id: string) => installationStats(building(id), full.strike, undefined, research, full.unlocks);
    expect(stats("military_works")[1]!.totals).toEqual([10, 16, 22, 28]);
    const yard = stats("shipyard_ring")[0]!;
    expect(levelChange(yard, 2)).toEqual({ name: "Warship support", before: 0, after: 4 + 2 * building("shipyard_ring").effect.warship_support! });
    expect(stats("strategic_arsenal")[0]!.totals).toEqual([undefined, undefined, 16, 20]);
    expect(levelChange(stats("strategic_arsenal")[0]!, 4)).toEqual({ name: "Warhead storage", before: 16, after: 20 });
  });

  it("includes the paired Orbital Mesh gain for either build order", () => {
    const frame = fixtureFrame("solo-midgame"); // fixture: solo-midgame
    const world = frame.bodies.find(b => b.intel === "owned" && b.kind === "habitable_planet")!;
    for (const kind of ["solar_array", "compute_platform"] as const) {
      const orbital = world.infrastructure!.find(i => i.kind === kind)!;
      const paired = kind === "solar_array" ? "capacity" : "energy";
      const before = world.output![paired];
      const changes = productionChanges(world, {
        ...orbital, level: 0, effect: { ...orbital.effect!, paired_gain: 60 },
      });
      expect(changes[1]).toEqual({ name: paired === "energy" ? "Energy" : "Capacity", before, after: before + 60 });
    }
  });

  it("compares orbital energy against actual world output", () => {
    const frame = fixtureFrame("solo-midgame"); // fixture: solo-midgame
    for (const kind of ["habitable_planet", "gas_giant"] as const) {
      const world = frame.bodies.find((b) => b.intel === "owned" && b.kind === kind)!;
      const solar = world.infrastructure!.find((i) => i.kind === "solar_array")!;
      const before = world.output!.energy;
      const gain = kind === "gas_giant" ? 76 : 38; // First build at L2, or an existing L2 array to L3.
      expect(productionChanges(world, solar)).toEqual([{ name: "Energy", before, after: before + gain }]);
    }
  });
});
