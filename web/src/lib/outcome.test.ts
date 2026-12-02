import { describe, expect, it } from "vitest";
import type { Frame } from "../sim/contract";
import { MockSim } from "../sim/mock/mock";
import { PRESET_SEED, applyPreset } from "../sim/mock/presets";
import { resultCopy } from "./outcome";

function decided(preset: string): Frame {
  const sim = new MockSim(PRESET_SEED);
  applyPreset(sim, preset);
  return sim.frame(0);
}

describe("result copy", () => {
  it("maps each of the four results to its own card", () => {
    const cards = ["sk-won-model", "sk-lost-model", "sk-won-conquest", "sk-lost-conquest"].map((p) => {
      const f = decided(p);
      return { f, c: resultCopy(f.match.outcome!, f) };
    });
    expect(cards.map(({ c }) => c.won)).toEqual([true, false, true, false]);
    expect(cards.map(({ c }) => c.kicker)).toEqual([
      "Match won · the model",
      "Match lost · the model",
      "Match won · conquest",
      "Match lost · conquest",
    ]);
    expect(new Set(cards.map(({ c }) => c.title)).size).toBe(4);
  });

  it("names the tiers and worlds from the frame", () => {
    const won = decided("sk-won-model");
    const c = resultCopy(won.match.outcome!, won);
    expect(c.title).toBe(`${won.model.tier_name}, first.`);
    expect(c.line).toContain(won.rival!.model.tier_name);

    const lost = decided("sk-lost-model");
    const l = resultCopy(lost.match.outcome!, lost);
    expect(l.title).toBe(`${lost.rival!.name} reached Strategic first.`);
    expect(l.line).toBe(`Yours stands at ${lost.model.tier_name}.`);

    const fell = decided("sk-lost-conquest");
    const home = fell.bodies.find((b) => b.is_home)!;
    expect(resultCopy(fell.match.outcome!, fell).title).toBe(`${home.name} has fallen.`);
  });

  it("does not name a homeworld the player never found", () => {
    const f = structuredClone(decided("sk-won-conquest"));
    f.rival!.home = null;
    expect(resultCopy(f.match.outcome!, f).title).toBe("The rival homeworld has fallen.");
  });
});
