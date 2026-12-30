import { describe, expect, it } from "vitest";
import { engine, newGame } from "../test/engine";
import { fixtureFrame, fixtureGame } from "../test/fixtures";
import type { Frame, GuideRules } from "../sim/contract";
import { fmtDuration } from "./format";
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
    expect(changes("economy_2_alt")).toEqual([[fmtDuration(10), fmtDuration(0)]]);
    expect(changes("economy_3_alt")).toEqual([["5:1", "3:1"]]);
    expect(changes("economy_4_alt")).toEqual([["50%", "90%"], [fmtDuration(5), fmtDuration(1)]]);
    const tuned: GuideRules = {
      ...full, tick_seconds: 2, mining: { ...full.mining, retool_ticks: 3 },
      recycling: { ticks: 9, refund_percent: 35 },
    };
    expect(researchBenefits(tuned, null, "economy_2_alt")[0]).toMatchObject({ before: fmtDuration(6), after: fmtDuration(0) });
    expect(researchBenefits(tuned, null, "economy_4_alt")[1]).toMatchObject({ before: fmtDuration(18), after: fmtDuration(2) });
  });

  it("includes all earned increments without counting the selected project twice", () => {
    const frame = fixtureFrame("mind-paths"); // fixture: mind-paths
    expect(changes("economy_2", frame)).toEqual([["90%", "78%"], ["135%", "150%"]]);
    expect(changes("economy_4", frame)).toEqual([["130%", "180%"], ["150%", "165%"]]);
    expect(changes("fast_surveys", frame)).toEqual([["78%", "58%"]]);
    expect(changes("inference_4", frame)).toEqual([["144%", "160%"], ["144%", "160%"]]);
    expect(changes("home_watch", frame)).toEqual([["360", "405"]]);
    expect(changes("defense_3_alt", frame)).toEqual([[fmtDuration(43), fmtDuration(8)], [fmtDuration(36), fmtDuration(8)]]);
  });

  it("stacks colony and escort upgrades on the same crewed drive", () => {
    const frame = newGame("full").frame();
    frame.research!.tracks.find(t => t.kind === "military")!.completed.push("escort_drives");
    expect(changes("fast_claims", frame)).toEqual([["85%", "70%"]]);
    expect(changes("escort_drives", frame)).toEqual([["100%", "85%"]]);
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
        : fmtDuration(f.training_option!.required_ticks);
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
    expect(changes("training_4", late)).toEqual([[fmtDuration(240), fmtDuration(195)]]);
    expect(changes("final_validation", late)).toEqual([[fmtDuration(240), fmtDuration(225)]]);

    const custom = structuredClone(full);
    custom.tiers.at(-1)!.training!.ticks = 301;
    expect(researchBenefits(custom, null, "final_validation")[0]).toMatchObject({ before: fmtDuration(301), after: fmtDuration(286) });
  });

  it("stacks unit assembly discounts, support and agent costs from unrelated projects", () => {
    const frame = fixtureFrame("mind-paths"); // fixture: mind-paths
    const track = (kind: string) => frame.research!.tracks.find(t => t.kind === kind)!;
    track("military").completed.push("military_2_alt", "military_3_alt", "troop_drills");
    track("inference").completed.push("inference_4_alt");
    expect(changes("ship_assembly", frame)).toEqual([[fmtDuration(22), fmtDuration(18)]]);
    expect(changes("military_3_alt", frame)).toEqual([[fmtDuration(28), fmtDuration(22)], [fmtDuration(15), fmtDuration(9)]]);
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
    expect(changes("military_4_alt", frame)).toEqual([[fmtDuration(90), fmtDuration(60)], ["12", "16"], ["Locked", "Open"]]);
    frame.research!.tracks.find(t => t.kind === "military")!.completed.push("siege_drives");
    expect(changes("military_4_alt", frame)).toEqual([[fmtDuration(90), fmtDuration(60)], ["12", "16"]]);
    expect(changes("military_4", frame)[0]).toEqual([fmtDuration(80), fmtDuration(40)]);
  });

  it("uses active agent strengths, skipping suspended agents and raid effects in solo games", () => {
    const frame = fixtureFrame("mind-choices"); // fixture: mind-choices
    const scout = frame.agents.find(a => a.kind === "scout_director")!;
    scout.active = true;
    expect(changes("home_watch", frame)).toEqual([["335", "380"]]);
    scout.suspended = true;
    expect(changes("home_watch", frame)).toEqual([["260", "305"]]);
    const solo = newGame("full", { rivals: [] }).frame();
    expect(changes("defense_3_alt", solo)).toEqual([[fmtDuration(36), fmtDuration(8)]]);
  });

  it("shows separate costs and durations for incident responses", () => {
    expect(changes("spare_parts")).toEqual([["60", "30"], ["20", "10"], ["12", "6"]]);
    expect(changes("hot_standby")).toEqual([[fmtDuration(8), fmtDuration(5)]]);
    expect(changes("incident_buffer")).toEqual([[fmtDuration(24), fmtDuration(36)]]);
  });
});
