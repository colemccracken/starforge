/**
 * Every skirmish preset must hand the UI a frame the contract allows, and
 * land in the state its name promises. The contract checks are the
 * contract's own comments, read as rules.
 */
import { describe, expect, it } from "vitest";
import { checkFrame } from "./frameCheck";
import { MockSim } from "./mock";
import { PRESETS, PRESET_SEED, applyPreset } from "./presets";
import { forecastOf } from "../../lib/war";


const SKIRMISH = PRESETS.filter((p) => p.group === "skirmish");

describe("skirmish presets", () => {
  it("cover every state the brief asks for", () => {
    expect(SKIRMISH.map((p) => p.name)).toEqual([
      "sk-start",
      "sk-contested",
      "sk-remnant",
      "sk-rival-run",
      "sk-rival-known",
      "sk-window",
      "sk-raid-inbound",
      "sk-relay-cut",
      "sk-hostile",
      "sk-won-model",
      "sk-lost-model",
      "sk-won-conquest",
      "sk-lost-conquest",
    ]);
  });

  for (const p of SKIRMISH) {
    it(`${p.name} produces a contract-valid frame in its state`, () => {
      const sim = new MockSim(PRESET_SEED);
      const res = applyPreset(sim, p.name);
      const f = sim.frame(0);
      checkFrame(f, p.name);
      if (res.select !== null) expect(f.bodies.some((b) => b.id === res.select)).toBe(true);

      const mine = f.bodies.filter((b) => b.owner === "you");
      const sel = f.bodies.find((b) => b.id === res.select) ?? null;
      const rivalTransit = (kind: string) => f.transits.find((t) => t.owner === "rival" && t.kind === kind);
      switch (p.name) {
        case "sk-start":
          expect(f.tick).toBe(0);
          expect(mine).toHaveLength(1);
          expect(f.match.outcome).toBeNull();
          break;
        case "sk-contested":
          expect(f.bodies.some((b) => b.owner === "rival")).toBe(true);
          expect(rivalTransit("claim")?.destination).toBe(res.select);
          expect(f.events.some((e) => e.kind === "rival_sighted")).toBe(true);
          break;
        case "sk-remnant":
          expect(sel?.traits?.remnant).toBe(true);
          expect(sel?.site?.kind).toBe("dormant_array");
          expect(sel?.pacify).not.toBeNull();
          expect(sel?.garrison).toBeGreaterThan(0);
          break;
        case "sk-rival-run":
          expect(f.rival!.training?.target_tier).toBe(2);
          expect(f.rival!.training?.progress_ticks).toBeNull();
          expect(res.announce).toBe(true);
          break;
        case "sk-rival-known":
          expect(f.rival!.home).toBe(res.select);
          expect(f.rival!.training?.target_tier).toBe(f.match.winning_tier);
          expect(f.rival!.training?.progress_ticks).not.toBeNull();
          break;
        case "sk-window": {
          const opts = sel ? [sel.survey, sel.claim, sel.pacify] : [];
          expect(opts.some((o) => o?.window && o.enabled)).toBe(true);
          break;
        }
        case "sk-raid-inbound":
          expect(rivalTransit("raid")?.destination).toBe(res.select);
          expect(sel?.owner).toBe("you");
          break;
        case "sk-relay-cut":
          expect(sel?.relay?.status).toBe("cut");
          expect(sel?.relay?.restore_ticks).toBeGreaterThan(0);
          expect(f.training?.stalled).toBe(true);
          expect(f.events.some((e) => e.kind === "relay_cut" && e.actor === "rival")).toBe(true);
          break;
        case "sk-hostile":
          expect(sel?.owner).toBe("rival");
          expect(sel?.raid).not.toBeNull();
          expect(sel?.assault).not.toBeNull();
          break;
        case "sk-won-model":
          expect(f.match.outcome).toMatchObject({ winner: "you", path: "model" });
          expect(res.showEndCard).toBe(true);
          break;
        case "sk-lost-model":
          expect(f.match.outcome).toMatchObject({ winner: "rival", path: "model" });
          break;
        case "sk-won-conquest":
          expect(f.match.outcome).toMatchObject({ winner: "you", path: "conquest" });
          break;
        case "sk-lost-conquest":
          expect(f.match.outcome).toMatchObject({ winner: "rival", path: "conquest" });
          break;
        default:
          throw new Error(`no expectations for ${p.name}`);
      }
    });
  }

  // the war presets: a contract-valid frame, in the state each name promises
  for (const p of PRESETS.filter((x) => x.group === "war")) {
    it(`${p.name} produces a contract-valid frame in its state`, () => {
      const sim = new MockSim(PRESET_SEED);
      const res = applyPreset(sim, p.name);
      const f = sim.frame(0);
      // the start screen's preset is the one game's; the rest play the skirmish fixture
      checkFrame(f, p.name, res.start === "full" ? "full" : "skirmish");
      const sel = f.bodies.find((b) => b.id === res.select) ?? null;
      switch (p.name) {
        case "war-start":
          expect(res.start).toBe("full");
          break;
        case "war-slots-full":
          expect(sel?.orbital_slots?.used).toBe(sel?.orbital_slots?.total);
          break;
        case "war-building":
          expect(sel?.units?.some((u) => u.remaining_ticks !== null)).toBe(true);
          break;
        case "war-compose-win":
        case "war-compose-lose":
        case "war-compose-stale": {
          const c = res.composer!;
          const pv = sim.preview({ type: "send_fleet", origin: c.origin!, target: c.target!, ships: c.forces!.ships, troops: c.forces!.troops });
          expect(pv.ok).toBe(true);
          if (!pv.ok) break;
          const fc = forecastOf(pv.preview.forecast)!;
          if (p.name === "war-compose-win") expect(fc.result).toBe("occupation");
          if (p.name === "war-compose-lose") expect(fc.result).toBe("repelled_in_orbit");
          if (p.name === "war-compose-stale") expect(fc.stale).toBe(true);
          break;
        }
        case "war-fleet":
          expect(f.transits.filter((t) => t.kind === "fleet" && t.owner === "you")).toHaveLength(2);
          break;
        case "war-incoming":
          expect(f.transits.some((t) => t.kind === "fleet" && t.owner === "rival" && f.bodies.find((b) => b.id === t.destination)?.owner === "you")).toBe(true);
          expect(res.announce).toBe(true);
          break;
        case "war-blockading":
          expect(sel?.contest).toMatchObject({ attacker: "you", stage: "blockade" });
          break;
        case "war-holding":
          expect(sel?.contest).toMatchObject({ attacker: "you", stage: "hold" });
          break;
        case "war-besieged":
          expect(sel?.contest).toMatchObject({ attacker: "rival", stage: "hold" });
          expect(sel?.owner).toBe("you");
          break;
        case "war-relief":
          expect(sel?.contest?.attacker).toBe("rival");
          expect(f.transits.some((t) => t.owner === "you" && t.destination === res.select && t.arrive_tick - f.tick < 12)).toBe(true);
          break;
        case "war-captured":
          expect(sel?.owner).toBe("you");
          expect(sel?.pacifying_ticks).not.toBeNull();
          break;
        case "war-won-conquest":
          // stage 10: the rival lost its last world, and you hold every world either of you held
          expect(f.match.outcome).toMatchObject({ winner: "you", path: "conquest" });
          expect(f.events.some((e) => e.kind === "player_defeated" && e.actor_id === 2 && e.target_id === 1)).toBe(true);
          expect(f.bodies.some((b) => b.owner === "rival")).toBe(false);
          break;
        case "war-lost-conquest":
          expect(f.match.outcome).toMatchObject({ winner: "rival", path: "conquest" });
          expect(f.events.some((e) => e.kind === "player_defeated" && e.actor_id === 1 && e.target_id === 2)).toBe(true);
          expect(f.bodies.some((b) => b.owner === "you")).toBe(false);
          break;
        case "war-battle-orbit":
        case "war-battle-surface":
        case "war-battle-defend":
        case "war-battle-relief":
          // stage 12: battles in rounds (their states in detail: stage12.test.ts)
          expect(sel?.contest?.engagement).not.toBeNull();
          break;
        case "war-landing-wait":
          expect(sel?.contest?.options?.land).toEqual({ enabled: true, reason: null });
          break;
        default:
          throw new Error(`no expectations for ${p.name}`);
      }
    });
  }

  // the mind presets are skirmishes too; their states are checked in mind.test.ts
  for (const p of PRESETS.filter((x) => x.group === "mind")) {
    it(`${p.name} produces a contract-valid frame`, () => {
      const sim = new MockSim(PRESET_SEED);
      applyPreset(sim, p.name);
      checkFrame(sim.frame(0), p.name);
    });
  }

  it("stops stepping once the match is decided", () => {
    const sim = new MockSim(PRESET_SEED);
    applyPreset(sim, "sk-lost-model");
    const before = sim.frame(0);
    sim.step(30);
    expect(sim.frame(0).tick).toBe(before.tick);
  });
});
