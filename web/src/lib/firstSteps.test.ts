import { describe, expect, it } from "vitest";
import type { Frame } from "../sim/contract";
import { MockSim } from "../sim/mock/mock";
import { firstSteps, mindAwake } from "./firstSteps";

/** A game's first frame (full rules, one Standard rival), cloned so a test can shape it. */
function start(): Frame {
  const sim = new MockSim(42);
  sim.newGame(42, "full", ["standard"]);
  return structuredClone(sim.frame(0));
}

/** Reveal `n` worlds besides home, as surveys would. */
function survey(f: Frame, n: number): Frame {
  let left = n;
  for (const b of f.bodies) {
    if (left === 0) break;
    if (b.intel === "obscured" && !b.owner) {
      b.intel = "surveyed";
      left--;
    }
  }
  return f;
}

describe("the first steps of a game", () => {
  it("starts where the opening started, on a survey, with nothing done", () => {
    const f = start();
    expect(f.opening).toBeNull();
    expect(firstSteps(f)).toEqual({ current: "survey_a_world", completed: [], finished: false });
  });

  it("moves to claiming once any other world is surveyed, and stays there until the run's worlds are held", () => {
    const f = survey(start(), 1);
    expect(firstSteps(f)?.current).toBe("claim_a_world");
    const opt = f.training_option!;
    opt.owned_worlds = opt.required_worlds - 1;
    expect(firstSteps(f)?.current).toBe("claim_a_world");
  });

  it("asks for throughput once the worlds are held, and for the run once throughput is there too", () => {
    const f = survey(start(), 2);
    const opt = f.training_option!;
    opt.owned_worlds = opt.required_worlds;
    opt.available_throughput = opt.required_throughput - 1;
    expect(firstSteps(f)?.current).toBe("raise_throughput");
    opt.available_throughput = opt.required_throughput;
    expect(firstSteps(f)).toEqual({
      current: "start_training",
      completed: ["survey_a_world", "claim_a_world", "raise_throughput"],
      finished: false,
    });
  });

  it("follows the run while it trains, and is done at Analytical", () => {
    const f = survey(start(), 2);
    f.training = { kind: "training", target_tier: 2, target_name: "Analytical", progress_ticks: 10, required_ticks: 240, required_throughput: 90, stalled: false } as Frame["training"];
    expect(firstSteps(f)?.current).toBe("complete_training");
    f.training = null;
    f.model = { ...f.model, tier: 2 };
    expect(firstSteps(f)).toBeNull();
  });

  it("leaves a frame with the opening's own thread, and a decided game, alone", () => {
    const sim = new MockSim(42);
    expect(sim.frame(0).opening).not.toBeNull();
    expect(firstSteps(sim.frame(0))).toBeNull();
    const f = start();
    f.match = { ...f.match, outcome: { winner: "rival", path: "conquest", tick: 9, worlds: [] } as unknown as Frame["match"]["outcome"] };
    expect(firstSteps(f)).toBeNull();
  });
});

describe("the mind before it matters", () => {
  it("stays shut while every agent and track is locked, and opens when one can be done", () => {
    const f = start();
    expect(f.agents.length).toBeGreaterThan(0);
    for (const a of f.agents) a.deploy = { enabled: false, reason: "Reach Analytical to deploy agents." };
    for (const t of f.research?.tracks ?? []) if (t.next) t.next.enabled = false;
    if (f.research) {
      f.research.active = null;
      f.research.projects = [];
    }
    expect(mindAwake(f)).toBe(false);
    f.agents[0]!.deploy = { enabled: true, reason: null };
    expect(mindAwake(f)).toBe(true);
  });

  it("stays open past the first tier even when nothing is affordable, and never opens where the rules have no mind", () => {
    const f = start();
    for (const a of f.agents) a.deploy = { enabled: false, reason: "Not enough rare materials" };
    for (const t of f.research?.tracks ?? []) if (t.next) t.next.enabled = false;
    f.model = { ...f.model, tier: 2 };
    expect(mindAwake(f)).toBe(true);
    expect(mindAwake(new MockSim(42).frame(0))).toBe(false);
  });
});
