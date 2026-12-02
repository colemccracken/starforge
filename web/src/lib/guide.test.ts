import { describe, expect, it } from "vitest";
import { MockSim } from "../sim/mock/mock";
import { applyPreset } from "../sim/mock/presets";
import { bestClaimTarget, bestSurveyTarget, computeProject, raiseTarget, sideToRaise } from "./guide";

describe("guidance targets", () => {
  it("points the first survey at a planet that can be surveyed now", () => {
    const f = new MockSim(482913).frame(0);
    const t = bestSurveyTarget(f)!;
    expect(t.intel).toBe("obscured");
    expect(t.survey!.enabled).toBe(true);
    expect(["moon", "asteroid_cluster"]).not.toContain(t.kind);
  });

  it("sticks with a preferred target while it remains valid", () => {
    const f = new MockSim(482913).frame(0);
    const other = f.bodies.find((b) => b.kind === "gas_giant")!;
    expect(bestSurveyTarget(f, other.id)!.id).toBe(other.id);
    expect(bestSurveyTarget(f, f.bodies.find((b) => b.is_home)!.id)!.intel).toBe("obscured");
  });

  it("finds the claimable world once surveyed", () => {
    const sim = new MockSim(482913);
    applyPreset(sim, "surveyed");
    const f = sim.frame(0);
    expect(bestClaimTarget(f)!.intel).toBe("surveyed");
  });

  it("sends the player to the limiter's family", () => {
    const sim = new MockSim(482913);
    applyPreset(sim, "bottleneck");
    const f = sim.frame(0);
    expect(sideToRaise(f)).toBe("energy");
    const t = raiseTarget(f, "energy")!;
    expect(t.infra).toBe("energy_producer");
    expect(t.body.intel).toBe("owned");
    expect(computeProject(f)).toBeNull();
  });

  it("reports compute work in progress", () => {
    const sim = new MockSim(482913);
    applyPreset(sim, "upgrading");
    const p = computeProject(sim.frame(0))!;
    expect(p.infra).toBe("datacenter");
    expect(p.remaining).toBeGreaterThan(0);
  });
});
