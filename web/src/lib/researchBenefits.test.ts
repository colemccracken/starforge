import { describe, expect, it } from "vitest";
import { engine, newGame } from "../test/engine";
import { fixtureFrame, fixtureGame } from "../test/fixtures";
import type { Frame, GuideRules } from "../sim/contract";
import { researchBenefits } from "./researchBenefits";

const full = engine().rules("full");
const rows = (id: string, frame: Frame | null = null) => researchBenefits(full, frame, id);
const changes = (id: string, frame: Frame | null = null) => rows(id, frame).map(r => [r.before, r.after]);

describe("research benefits", () => {
  it("covers every project in the full and skirmish catalogs with readable values", () => {
    for (const rules of [full, engine().rules("skirmish")]) {
      const projects = rules.unlocks.filter(u => u.kind === "research");
      expect(projects).toHaveLength(rules.mode === "full" ? 61 : 21);
      for (const p of projects) {
        const lines = researchBenefits(rules, null, p.id);
        expect(lines.length, p.name).toBeGreaterThan(0);
        for (const line of lines) {
          expect(line.icon).toBeTruthy();
          expect(line.label.length, p.name).toBeLessThanOrEqual(18);
          expect(line.after, p.name).toBeTruthy();
          expect(JSON.stringify(line), p.name).not.toMatch(/NaN|undefined|Infinity/);
        }
      }
    }
    expect(rows("datacenter")).toEqual([]);
    expect(researchBenefits(engine().rules("opening"), null, "economy_1")).toEqual([]);
  });

  it("uses the game's rates, percentages and seconds per tick", () => {
    expect(changes("economy_2_alt")).toEqual([["10s", "0s"]]);
    expect(changes("economy_3_alt")).toEqual([["5:1", "3:1"]]);
    expect(changes("economy_4_alt")).toEqual([["50%", "90%"], ["5s", "1s"]]);
    const tuned: GuideRules = {
      ...full, tick_seconds: 2, mining: { ...full.mining, retool_ticks: 3 },
      recycling: { ticks: 9, refund_percent: 35 },
    };
    expect(researchBenefits(tuned, null, "economy_2_alt")[0]).toMatchObject({ before: "6s", after: "0s" });
    expect(researchBenefits(tuned, null, "economy_4_alt")[1]).toMatchObject({ before: "18s", after: "2s" });
  });

  it("includes all earned increments without counting the selected project twice", () => {
    const frame = fixtureFrame("mind-paths"); // fixture: mind-paths
    expect(changes("economy_2", frame)).toEqual([["90%", "78%"], ["135%", "150%"]]);
    expect(changes("economy_4", frame)).toEqual([["130%", "180%"], ["150%", "165%"]]);
    expect(changes("fast_surveys", frame)).toEqual([["78%", "58%"]]);
    expect(changes("inference_4", frame)).toEqual([["144%", "160%"], ["144%", "160%"]]);
    expect(changes("home_watch", frame)).toEqual([["360", "405"]]);
    expect(changes("defense_3_alt", frame)).toEqual([["43s", "8s"], ["36s", "8s"]]);
  });

  it("compares fresh training quotes before and after an actual purchase", () => {
    const game = fixtureGame("mind-choices"); // fixture: mind-choices
    for (const id of ["training_2_alt", "training_3", "training_2"]) {
      const before = game.frame();
      const offer = rows(id, before)[0]!;
      const run = game.order({ type: "start_research", track: "training", technology: id });
      const after = game.step(run.research!.projects[0]!.required_ticks);
      const cost = (f: Frame) => id === "training_2_alt"
        ? String(f.training_option!.required_throughput)
        : `${f.training_option!.required_ticks}s`;
      expect(offer).toMatchObject({ before: cost(before), after: cost(after) });
      expect(rows(id, after)[0]).toEqual(offer);
    }
  });

  it("uses the first run a future project can affect and rounds training durations up", () => {
    const early = fixtureFrame("mind-choices"); // fixture: mind-choices
    const late = fixtureFrame("mind-paths"); // fixture: mind-paths
    expect(changes("batch_packing", early)).toEqual([["1050", "840"]]);
    expect(changes("sample_reuse", early)).toEqual([["1400", "1120"]]);
    expect(changes("training_3_alt", early)).toEqual([["1200", "0"]]);
    expect(changes("tensor_streaming", early)).toEqual([["775", "740"]]);
    expect(changes("training_4", late)).toEqual([["240s", "195s"]]);
    expect(changes("final_validation", late)).toEqual([["240s", "225s"]]);

    const custom = structuredClone(full);
    custom.tiers.at(-1)!.training!.ticks = 301;
    expect(researchBenefits(custom, null, "final_validation")[0]).toMatchObject({ before: "301s", after: "286s" });
  });

  it("stacks unit assembly discounts, support and agent costs from unrelated projects", () => {
    const frame = fixtureFrame("mind-paths"); // fixture: mind-paths
    const track = (kind: string) => frame.research!.tracks.find(t => t.kind === kind)!;
    track("military").completed.push("military_2_alt", "military_3_alt", "troop_drills");
    track("inference").completed.push("inference_4_alt");
    expect(changes("ship_assembly", frame)).toEqual([["22s", "18s"]]);
    expect(changes("military_3_alt", frame)).toEqual([["28s", "22s"], ["15s", "9s"]]);
    expect(changes("forward_bases", frame)[0]).toEqual(["10", "12"]);
    expect(changes("research_cache", frame)).toEqual([["28", "16"]]);
    expect(changes("optimizer_cache", frame)).toEqual([["15", "7"]]);
    expect(changes("solar_tracking", frame)).toEqual([["38", "44"]]);
    expect(changes("tensor_relays", frame)).toEqual([["38", "44"]]);
  });

  it("places shared ordnance permission last and omits it when a sibling has granted it", () => {
    const frame = fixtureFrame("mind-paths"); // fixture: mind-paths
    expect(rows("ship_assembly").at(-1)?.after).toBe("Cripple");
    expect(rows("ship_assembly", frame)).toHaveLength(1);
    expect(rows("military_3", frame).at(-1)?.after).toBe("Cripple");
    expect(changes("military_4_alt", frame)).toEqual([["90s", "60s"], ["12", "16"], ["Locked", "Open"]]);
    frame.research!.tracks.find(t => t.kind === "military")!.completed.push("siege_drives");
    expect(changes("military_4_alt", frame)).toEqual([["90s", "60s"], ["12", "16"]]);
    expect(changes("military_4", frame)[0]).toEqual(["80s", "40s"]);
  });

  it("uses active agent strengths, skipping suspended agents and raid effects in solo games", () => {
    const frame = fixtureFrame("mind-choices"); // fixture: mind-choices
    const scout = frame.agents.find(a => a.kind === "scout_director")!;
    scout.active = true;
    expect(changes("home_watch", frame)).toEqual([["335", "380"]]);
    scout.suspended = true;
    expect(changes("home_watch", frame)).toEqual([["260", "305"]]);
    const solo = newGame("full", { rivals: [] }).frame();
    expect(changes("defense_3_alt", solo)).toEqual([["36s", "8s"]]);
  });

  it("shows separate costs and durations for incident responses", () => {
    expect(changes("spare_parts")).toEqual([["60", "30"], ["20", "10"], ["12", "6"]]);
    expect(changes("hot_standby")).toEqual([["8s", "5s"]]);
    expect(changes("incident_buffer")).toEqual([["24s", "36s"]]);
  });
});
