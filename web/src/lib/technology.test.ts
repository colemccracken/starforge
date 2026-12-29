import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { engine, fromSave } from "../test/engine";
import { fixtureFrame, fixtureGame } from "../test/fixtures";
import type { InfraKind, TrackKind } from "../sim/contract";
import { INFRA_NAME } from "./format";
import { installationEffect, installationStats, levelChange, productionChanges, technologyTree } from "./technology";

const full = engine().rules("full");

describe("Technology tree", () => {
  it("aligns track progression and prerequisites with playable ages", () => {
    const { tracks } = technologyTree(full, false);
    expect(tracks.map((t) => t.kind)).toEqual(["economy", "training", "inference", "defense", "military"]);
    for (const { kind, levels } of tracks) {
      expect(levels.map((l) => l.level)).toEqual(kind === "economy" ? [1, 2, 3, 4] : [2, 3, 4]);
      levels.forEach((node, i) => {
        expect(node.choices.every(c => c.level === node.level)).toBe(true);
        expect(node.requires).toEqual(i ? ["datacenter", levels[i - 1]!.id] : ["datacenter"]);
      });
    }
  });

  it("documents the age, price and compute requirements of every project", () => {
    const reference = readFileSync(new URL("../../../STARFORGE_REFERENCE.md", import.meta.url), "utf8");
    const section = reference.split("### Core Technology Branches")[1]!.split("\n### ")[0]!;
    for (const { levels } of technologyTree(full, false).tracks) {
      for (const { choices } of levels) {
        for (const { level, name, cost, ticks, throughput } of choices) {
          const line = section.split("\n").find(row => row.startsWith(`| ${level} | **${name}** |`));
          const materials = [cost.common, cost.volatiles, cost.rare].join(" / ");
          expect(line, name).toContain(`| ${ticks} | ${throughput} | ${materials} |`);
        }
      }
    }
  });

  it("lists every project independently with its own gain, cost, duration and reservation", () => {
    const { byChoice, tracks } = technologyTree(full, false);
    const research = full.unlocks.filter(u => u.kind === "research");
    expect(byChoice.size).toBe(research.length);
    for (const { levels } of tracks) {
      for (const node of levels) {
        expect(node.choices.length).toBeGreaterThanOrEqual(node.level === 1 ? 1 : 4);
        for (const c of node.choices) {
          expect(byChoice.get(c.id)).toBe(node);
          expect(research.find(u => u.id === c.id)).toMatchObject({
            level: c.level, name: c.name, gain: c.effect,
            ticks: c.ticks, throughput: c.throughput, cost: c.cost,
            requires: node.requires,
          });
        }
      }
    }
  });

  it("follows the arsenal's research and same-world prerequisites and quotes every upgrade", () => {
    const { buildings, tracks } = technologyTree(full, false);
    expect(buildings).toHaveLength(10);
    for (const u of buildings) {
      expect(u.levels.map((l) => l.level)).toEqual(Array.from({ length: 5 - u.tier }, (_, i) => i + u.tier));
      expect(installationEffect(u)).not.toMatch(/^$|undefined|NaN/);
    }
    const ordnance = tracks.find((t) => t.kind === "military")!.levels[1]!;
    const arsenal = buildings.find((u) => u.id === "strategic_arsenal")!;
    expect(arsenal.requires).toEqual(expect.arrayContaining([ordnance.id, "datacenter"]));
    expect(arsenal.datacenter_level).toBe(3);
    expect(buildings.find((u) => u.id === "ascension_complex")?.datacenter_level).toBe(4);
  });

  it("respects the selected table, opening and victory tier", () => {
    const solo = technologyTree(full, true);
    expect(solo.buildings.some((b) => b.id === "strategic_arsenal")).toBe(false);
    expect(solo.tracks.some((t) => t.kind === "military")).toBe(false);
    expect(solo.tracks).toHaveLength(4);
    const skirmish = technologyTree(engine().rules("skirmish"), false);
    expect(skirmish.tracks.length).toBeGreaterThan(0);
    expect(skirmish.tracks.every((t) => t.levels.at(-1)?.level === 2)).toBe(true);
    const opening = technologyTree(engine().rules("opening"), false);
    expect(opening.tracks).toHaveLength(0);
    expect(opening.buildings).toHaveLength(3);
  });

  it("filters the catalog to the projects available in an older save", () => {
    const research = fixtureFrame("mind-paths").research!; // fixture: mind-paths
    const tracks = research.tracks.map(t => ({ ...t, options: t.options.filter(o => o.id === `${t.kind}_${o.level}`) }));
    const tree = technologyTree(full, false, { ...research, tracks });
    expect(tree.byChoice.size).toBe(16);
    expect(tree.byChoice.has("military_4_alt")).toBe(false);
    expect(tree.byChoice.has("escort_drives")).toBe(false);
  });

  it("keeps the other projects available after one finishes in a skirmish", () => {
    const game = fixtureGame("mind-agents"); // fixture: mind-agents
    const rules = engine().rules("skirmish");
    const level = () => technologyTree(rules, false, game.frame().research).byChoice.get("military_2")!;
    const ids = level().choices.map(c => c.id);
    const run = game.order({ type: "start_research", track: "military", technology: "escort_drives" });
    expect(level().preferred).toMatchObject({ id: "escort_drives", status: "Running" });
    expect(level().choices.find(c => c.id === "military_2")!.status).toBe("Ready");
    game.step(run.research!.projects[0]!.required_ticks);
    expect(level().choices.map(c => c.id)).toEqual(ids);
    for (const c of level().choices) expect(c.status).toBe(c.id === "escort_drives" ? "Complete" : "Ready");
  });

  it("tracks sibling projects by ID across a pause and a targeted cancellation", () => {
    const game = fixtureGame("mind-same-track"); // fixture: mind-same-track
    const rules = engine().rules(game.frame().match.mode);
    const research = game.frame().research!;
    const choices = (state: typeof research) => technologyTree(rules, false, state).byChoice.get("training_2")!.choices;
    const sibling = research.projects.find(p => p.technology === "training_2_alt")!;
    const original = research.projects.find(p => p.technology === "training_2")!;
    expect(choices(research).find(c => c.id === original.technology)).toMatchObject({ status: "Running", project: original });
    expect(choices(research).find(c => c.id === sibling.technology)).toMatchObject({ status: "Running", project: sibling });
    sibling.paused = true;
    expect(choices(research).find(c => c.id === sibling.technology)!.status).toBe("Paused");
    expect(choices(research).find(c => c.id === original.technology)!.status).toBe("Running");

    const after = game.order({ type: "cancel_research", track: "training", technology: sibling.technology });
    expect(after.research!.projects).toEqual([original]);
    expect(choices(after.research!).find(c => c.id === sibling.technology)!.status).toBe("Ready");
    expect(choices(after.research!).find(c => c.id === original.technology)!.status).toBe("Running");
  });

  it("opens the next age after one project and keeps earlier projects available", () => {
    const game = fixtureGame("mind-choices"); // fixture: mind-choices
    const before = game.frame().training_option!;
    const choices = (id: string) => technologyTree(full, false, game.frame().research).byChoice.get(id)!.choices;
    for (const technology of ["training_2_alt", "training_3"]) {
      const run = game.order({ type: "start_research", track: "training", technology });
      const project = run.research!.projects[0]!;
      expect(project.technology).toBe(technology);
      game.step(project.required_ticks);
      if (technology === "training_2_alt") expect(choices("training_3").every(c => c.status === "Ready")).toBe(true);
    }
    const after = game.frame().training_option!;
    expect(after.required_throughput).toBe(before.required_throughput - 50);
    expect(after.required_ticks).toBe(Math.ceil(before.required_ticks * 0.9));
    expect(after.cost).toEqual(before.cost);
    expect(choices("training_3").find(c => c.id === "training_3")!.status).toBe("Complete");
    expect(choices("training_2").find(c => c.id === "training_2")!.status).toBe("Ready");
  });

  it("restores five simultaneous level four projects and lets each track return to level two", () => {
    let game = fixtureGame("mind-paths"); // fixture: mind-paths
    const projects: Record<TrackKind, [string, string]> = {
      economy: ["rare_sorting", "fast_surveys"],
      training: ["tensor_streaming", "batch_packing"],
      inference: ["flagship_clusters", "solar_tracking"],
      defense: ["spare_parts", "home_watch"],
      military: ["forward_bases", "troop_drills"],
    };
    for (const round of [0, 1] as const) {
      for (const { kind: track } of game.frame().research!.tracks) {
        game.order({ type: "start_research", track, technology: projects[track][round] });
      }
      const active = game.step(1).research!;
      expect(active.projects).toHaveLength(5);
      game = fromSave(game.save());
      expect(game.frame().research).toEqual(active);
      const done = game.step(Math.max(...active.projects.map(p => p.required_ticks - p.progress_ticks))).research!;
      for (const t of done.tracks) {
        expect(t.level).toBe(4);
        expect(t.completed).toContain(projects[t.kind][round]);
        expect(t.options.filter(o => o.level === 4 && o.enabled)).toHaveLength(3);
      }
    }
    for (const t of fromSave(game.save()).frame().research!.tracks) {
      expect(t.completed).toEqual(expect.arrayContaining(projects[t.kind]));
    }
  });

  it("allows parallel Transcendent projects and further purchases at level four", () => {
    const game = fixtureGame("mind-paths"); // fixture: mind-paths
    const status = (id: string) => {
      const node = technologyTree(full, false, game.frame().research).byChoice.get(id)!;
      return node.choices.find(c => c.id === id)!.status;
    };
    game.order({ type: "start_research", track: "military", technology: "military_4_alt" });
    expect(status("military_4_alt")).toBe("Running");
    expect(status("military_4")).toBe("Ready");
    expect(status("training_4")).toBe("Ready");
    game.order({ type: "start_research", track: "military", technology: "military_4" });
    expect(status("military_4")).toBe("Running");
    expect(status("military_4_alt")).toBe("Running");
    const run = game.order({ type: "start_research", track: "training", technology: "training_4_alt" });
    game.step(Math.max(...run.research!.projects.map(p => p.required_ticks)));
    expect(status("military_4_alt")).toBe("Complete");
    expect(status("training_4_alt")).toBe("Complete");
    expect(status("military_4")).toBe("Complete");
    expect(status("forward_bases")).toBe("Ready");
    expect(status("training_4")).toBe("Ready");
    expect(status("military_2_alt")).toBe("Ready");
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
    military.completed.push("forward_bases");
    expect(stats("military_works")[1]!.totals).toEqual([12, 18, 24, 30]);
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
