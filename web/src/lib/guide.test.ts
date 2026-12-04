import { describe, expect, it } from "vitest";
import { firstFrame, newGame } from "../test/engine";
import { bestClaimTarget, bestSurveyTarget, computeProject, raiseTarget, sideToRaise } from "./guide";

describe("guidance targets", () => {
  it("points the first survey at a planet that can be surveyed now", () => {
    const f = firstFrame("opening");
    const t = bestSurveyTarget(f)!;
    expect(t.intel).toBe("obscured");
    expect(t.survey!.enabled).toBe(true);
    expect(["moon", "asteroid_cluster"]).not.toContain(t.kind);
  });

  it("sticks with a preferred target while it remains valid", () => {
    const f = firstFrame("opening");
    const other = f.bodies.find((b) => b.kind === "gas_giant" && b.intel === "obscured")!;
    expect(bestSurveyTarget(f, other.id)!.id).toBe(other.id);
    expect(bestSurveyTarget(f, f.bodies.find((b) => b.is_home)!.id)!.intel).toBe("obscured");
  });

  it("finds the claimable world once surveyed", () => {
    const game = newGame("opening");
    game.survey(bestSurveyTarget(game.frame())!.id);
    expect(bestClaimTarget(game.frame())!.intel).toBe("surveyed");
  });

  it("sends the player to the limiter's family", () => {
    const game = newGame("opening");
    // capacity first: the datacenter raised, energy is what limits
    const f = game.upgrade(game.home().id, "datacenter");
    expect(sideToRaise(f)).toBe("energy");
    const t = raiseTarget(f, "energy")!;
    expect(t.infra).toBe("energy_producer");
    expect(t.body.intel).toBe("owned");
    expect(computeProject(f)).toBeNull();
  });

  it("reports compute work in progress", () => {
    const game = newGame("opening");
    game.order({ type: "upgrade", body: game.home().id, infra: "datacenter" });
    const p = computeProject(game.step(3))!;
    expect(p.infra).toBe("datacenter");
    expect(p.remaining).toBeGreaterThan(0);
  });
});
