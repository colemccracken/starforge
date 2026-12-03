/**
 * The mock's mind: the engine's allocation order, the commands that change
 * it, and every mind and full-match preset landing in the state it names.
 */
import { describe, expect, it } from "vitest";
import type { Frame } from "../contract";
import { allocate } from "./mind";
import { MockSim } from "./mock";
import { PRESETS, applyPreset } from "./presets";

function invariant(f: Frame) {
  const c = f.compute;
  expect(c.upkeep + c.training + c.agents + c.research + c.free).toBe(c.throughput);
  expect(c.free).toBeGreaterThanOrEqual(0);
}

function preset(name: string): { sim: MockSim; f: Frame } {
  const sim = new MockSim(1);
  applyPreset(sim, name);
  return { sim, f: sim.frame(0) };
}

describe("allocate", () => {
  it("serves training, then agents in deployment order, then research", () => {
    const a = allocate({ budget: 200, training: { required: 100, held: false }, agents: [40, 40], research: { projects: [30], site: true } });
    expect(a).toMatchObject({ training: 100, agents: 80, suspended: [false, false], research: 0, researchPaused: [true], free: 20 });
  });

  it("sheds everything behind a load that does not fit, even if later ones would", () => {
    const a = allocate({ budget: 120, training: null, agents: [50, 90, 10], research: { projects: [5], site: true } });
    expect(a.suspended).toEqual([false, true, true]);
    expect(a.researchPaused).toEqual([true]);
    expect(a.free).toBe(70);
  });

  it("holds a run's reservation while its site is cut, but stalls it", () => {
    const a = allocate({ budget: 900, training: { required: 775, held: true }, agents: [], research: { projects: [], site: true } });
    expect(a).toMatchObject({ training: 775, trainingStalled: true, free: 125 });
  });

  it("reserves nothing for a run that does not fit", () => {
    const a = allocate({ budget: 500, training: { required: 600, held: false }, agents: [20], research: { projects: [], site: true } });
    expect(a).toMatchObject({ training: 0, trainingStalled: true, agents: 0, suspended: [true], free: 500 });
  });

  it("pauses research without its site even when it fits", () => {
    const a = allocate({ budget: 500, training: null, agents: [], research: { projects: [55], site: false } });
    expect(a).toMatchObject({ research: 0, researchPaused: [true], free: 500 });
  });

  it("serves research projects in start order, each by itself (stage 11)", () => {
    // 160 left after the agent: the first two fit, the third (105) does not, the fourth (40) still does
    const a = allocate({ budget: 200, training: null, agents: [40], research: { projects: [55, 55, 105, 40], site: true } });
    expect(a.researchPaused).toEqual([false, false, true, false]);
    expect(a).toMatchObject({ research: 150, free: 10 });
  });
});

describe("MockSim: the mind", () => {
  it("offers six agents and eight tracks in a skirmish, none in the opening", () => {
    const sim = new MockSim(1, "skirmish");
    const f = sim.frame(0);
    expect(f.agents.map((a) => a.kind)).toHaveLength(6);
    expect(f.research?.tracks).toHaveLength(8);
    expect(f.agents.every((a) => !a.deploy.enabled && a.deploy.reason === "Reach Analytical to deploy agents.")).toBe(true);
    const o = new MockSim(1).frame(0);
    expect(o.agents).toEqual([]);
    expect(o.research).toBeNull();
    expect(o.model.benefits).toEqual([]);
  });

  it("deploys and retires an agent, moving its reservation", () => {
    const { sim, f } = preset("mind-agents");
    const free = f.compute.free;
    expect(sim.command({ type: "deploy_agent", agent: "scout_director" }).ok).toBe(true);
    const g = sim.frame(0);
    expect(g.compute.agents).toBe(24);
    expect(g.compute.free).toBe(free - 24);
    expect(g.agents.find((a) => a.kind === "scout_director")).toMatchObject({ active: true, suspended: false, deploy: { enabled: false } });
    expect(sim.command({ type: "retire_agent", agent: "scout_director" }).ok).toBe(true);
    expect(sim.frame(0).compute.free).toBe(free);
    invariant(sim.frame(0));
  });

  it("starts and cancels research; one project per track, throughput the only other limit", () => {
    const { sim } = preset("mind-agents");
    expect(sim.command({ type: "start_research", track: "power_systems" }).ok).toBe(true);
    let f = sim.frame(0);
    expect(f.research?.active).toMatchObject({ track: "power_systems", target_level: 1, progress_ticks: 0, paused: false });
    expect(f.research?.projects).toHaveLength(1);
    expect(f.compute.research).toBe(55);
    expect(f.research?.tracks.find((t) => t.kind === "power_systems")?.next?.reason).toBe("Power Systems already has a research project.");
    // another track is no bar
    expect(f.research?.tracks.find((t) => t.kind === "sensors_and_intelligence")?.next?.enabled).toBe(true);
    expect(sim.command({ type: "start_research", track: "sensors_and_intelligence" }).ok).toBe(true);
    f = sim.frame(0);
    expect(f.research?.projects.map((p) => p.track)).toEqual(["power_systems", "sensors_and_intelligence"]);
    expect(f.compute.research).toBe(110);
    invariant(f);
    sim.step(10);
    expect(sim.frame(0).research?.projects.every((p) => p.progress_ticks >= 10)).toBe(true);
    // with two running, a cancel must name its track
    expect(sim.command({ type: "cancel_research" }).ok).toBe(false);
    expect(sim.command({ type: "cancel_research", track: "power_systems" }).ok).toBe(true);
    f = sim.frame(0);
    expect(f.research?.projects.map((p) => p.track)).toEqual(["sensors_and_intelligence"]);
    expect(f.research?.active?.track).toBe("sensors_and_intelligence");
    expect(f.events.at(-1)?.text).toBe("Power Systems abandoned. Progress and setup materials are lost.");
    // research events name their track, as the engine's do
    expect(f.events.at(-1)?.track).toBe("power_systems");
    expect(sim.command({ type: "cancel_research" }).ok).toBe(true);
    f = sim.frame(0);
    expect(f.research?.active).toBeNull();
    expect(f.research?.projects).toEqual([]);
    expect(f.compute.research).toBe(0);
  });

  it("takes a save from before stage 11 with its one project", () => {
    const { sim } = preset("mind-research");
    const old = JSON.parse(sim.save()) as { mind: { projects?: unknown; project?: unknown } };
    old.mind.project = (old.mind.projects as unknown[])[0];
    delete old.mind.projects;
    const back = new MockSim(1, "skirmish");
    back.load(JSON.stringify(old));
    expect(back.frame(0).research?.projects.map((p) => p.track)).toEqual(["datacenter_systems"]);
  });

  it("completes research and shows the level in effect", () => {
    const { sim } = preset("mind-research");
    sim.runUntil(() => !sim.frame(0).research?.active, 200);
    const t = sim.frame(0).research!.tracks.find((x) => x.kind === "datacenter_systems")!;
    expect(t.level).toBe(1);
    expect(t.effect).toBe("Datacenter capacity increases by 28%.");
  });

  it("charges for a training run and can abandon it", () => {
    const { sim, f } = preset("mind-agents");
    expect(f.training_option?.cost.rare).toBeGreaterThan(0);
    sim.grant({ rare: 200 });
    expect(sim.command({ type: "start_training" }).ok).toBe(true);
    expect(sim.frame(0).training?.kind).toBe("training");
    expect(sim.command({ type: "cancel_training" }).ok).toBe(true);
    const g = sim.frame(0);
    expect(g.training).toBeNull();
    expect(g.events.at(-1)?.kind).toBe("training_cancelled");
  });

  it("keeps the allocation invariant every tick of a contested run", () => {
    const { sim } = preset("mind-contest");
    for (let i = 0; i < 60; i++) {
      sim.step(1);
      invariant(sim.frame(0));
    }
  });
});

describe("mind and full presets", () => {
  for (const p of PRESETS.filter((x) => x.group === "mind" || x.group === "full")) {
    it(`${p.name}: ${p.note}`, () => {
      const { f } = preset(p.name);
      expect(f.match.mode).toBe(p.mode);
      invariant(f);
      const deployed = f.agents.filter((a) => a.active);
      switch (p.name) {
        case "mind-agents":
          expect(f.model.tier).toBe(2);
          expect(deployed).toHaveLength(0);
          expect(f.agents.some((a) => a.deploy.enabled)).toBe(true);
          break;
        case "mind-suspended":
          expect(deployed.length).toBeGreaterThanOrEqual(3);
          expect(deployed.filter((a) => a.suspended)).toHaveLength(1);
          break;
        case "mind-research":
          expect(f.research?.active?.paused).toBe(false);
          expect(f.research?.active?.progress_ticks).toBeGreaterThan(0);
          break;
        case "mind-paused":
          expect(f.research?.active?.paused).toBe(true);
          expect(f.compute.research).toBe(0);
          expect(deployed.every((a) => !a.suspended)).toBe(true);
          break;
        case "mind-parallel": {
          const ps = f.research!.projects;
          expect(ps.filter((x) => !x.paused)).toHaveLength(3);
          // the newest is the one shed; the older three keep their compute
          expect(ps.map((x) => x.paused)).toEqual([false, false, false, true]);
          expect(f.compute.research).toBe(3 * ps[0]!.throughput);
          expect(f.research!.active?.track).toBe(ps[0]!.track);
          expect(f.events.at(-1)?.text).toBe("Propulsion and Logistics paused until its site and compute are available.");
          break;
        }
        case "mind-contest":
          expect(f.training?.stalled).toBe(true);
          expect(deployed.every((a) => a.suspended)).toBe(true);
          expect(f.research?.active?.paused).toBe(true);
          break;
        case "mind-tierup":
          expect(f.training!.required_ticks - f.training!.progress_ticks).toBeLessThanOrEqual(3);
          expect(f.training?.stalled).toBe(false);
          expect(f.model.next_benefits.length).toBeGreaterThan(0);
          break;
        case "full-start":
          expect(f.match.winning_tier).toBe(5);
          break;
        case "full-complex": {
          expect(f.model.tier).toBe(4);
          expect(f.training_option).toMatchObject({ kind: "ascension", enabled: true });
          const site = f.bodies.find((b) => b.id === f.training_option!.site)!;
          expect(site.infrastructure!.find((i) => i.kind === "ascension_complex")!.level).toBe(1);
          break;
        }
        case "full-ascending":
          expect(f.training).toMatchObject({ kind: "ascension", stalled: false });
          expect(f.training!.site).not.toBeNull();
          break;
        case "full-interrupted":
          expect(f.training).toMatchObject({ kind: "ascension", stalled: true });
          expect(f.bodies.find((b) => b.id === f.training!.site)!.relay?.status).toBe("cut");
          break;
        case "full-rival-asc": {
          const r = f.rival!.training!;
          expect(r.kind).toBe("ascension");
          const site = f.bodies.find((b) => b.id === r.site)!;
          expect(site.owner).toBe("rival");
          expect(site.raid?.enabled || site.assault !== null).toBe(true);
          expect(f.events.some((e) => e.kind === "rival_ascension_started")).toBe(true);
          break;
        }
        case "full-won":
          expect(f.match.outcome).toMatchObject({ winner: "you", path: "model" });
          expect(f.model.tier).toBe(5);
          break;
        case "full-lost":
          expect(f.match.outcome).toMatchObject({ winner: "rival", path: "model" });
          expect(f.rival!.model.tier).toBe(5);
          break;
      }
    });
  }

  it("an ascension that runs its course wins the match", () => {
    const { sim } = preset("full-ascending");
    sim.runUntil(() => !!sim.frame(0).match.outcome, 400);
    const f = sim.frame(0);
    expect(f.match.outcome).toMatchObject({ winner: "you", path: "model" });
    expect(f.model.tier).toBe(5);
  });

  it("taking the rival's ascension site ends its sequence", () => {
    const { sim, f } = preset("full-rival-asc");
    const site = f.rival!.training!.site!;
    const st = sim.debugState;
    const b = st.bodies.find((x) => x.id === site)!;
    b.owner = "you";
    b.owner_id = 1;
    b.intel = "owned";
    sim.step(1);
    const g = sim.frame(0);
    expect(g.rival!.training).toBeNull();
    expect(g.events.some((e) => e.kind === "rival_ascension_interrupted")).toBe(true);
  });
});
