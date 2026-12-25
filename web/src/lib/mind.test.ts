/**
 * The mind's display logic, pure and frame-only: allocation and shed state,
 * reservation previews, the ascension readers and the log's folding.
 */
import { describe, expect, it } from "vitest";
import type { Body, Compute, Frame, GameEvent } from "../sim/contract";
import { analytical, newGame } from "../test/engine";
import { fixtureFrame, fixtureGame } from "../test/fixtures";
import { normalizeFrame, type RawFrame } from "../sim/normalize";
import { fragilityLine, newestProject, reserve, shedFirst, shedOf, shedSentence, splitOf, worstExposure } from "./allocation";
import { ascensionOf, ascensions, counters, interruptionReason, latestAscensionNote, raidStrength } from "./ascension";
import { agentOf, foldable, foldedLine, logEntries, FOLD_WINDOW } from "./log";
import { findMindAction, previewAction, resolveAction } from "./previewMath";
import { observations } from "./advisor";

/** The real Analytical model, a full game against one rival: agents and research open, none deployed or started. */
const ready: Frame = analytical().frame();

/** One research project running. */
function researching(): Frame {
  const game = analytical();
  game.order({ type: "start_research", track: "datacenter_systems" });
  return game.step(1);
}

/** A cut relay leaves only the most recently started research paused. */
function parallelProjects(): Frame {
  return fixtureFrame("mind-parallel"); // fixture: mind-parallel
}

/** Four agents deployed into nearly all the free throughput; the same blockade suspends the last ones deployed. */
function suspended(): Frame {
  const game = analytical();
  for (const agent of ["maintenance_overseer", "logistics_coordinator", "scout_director", "economic_optimizer"] as const) game.order({ type: "deploy_agent", agent });
  return game.until((f) => f.agents.some((a) => a.suspended), 400, "a suspended agent");
}

/** A full game where you surveyed every world, then left the rival to it until it began its ascension. */
let rivalAscendingFrame: Frame | null = null;
function rivalAscending(): Frame {
  if (!rivalAscendingFrame) {
    const game = newGame("full", { rivals: ["easy"] });
    game.surveyAll();
    rivalAscendingFrame = game.until((f) => ascensions(f).some((a) => a.side === "rival"), 4000, "the rival's ascension", 25);
  }
  return structuredClone(rivalAscendingFrame);
}

const C: Compute = { energy: 500, capacity: 400, throughput: 400, limiter: "capacity", upkeep: 20, training: 100, agents: 80, research: 55, free: 145 };

describe("allocation", () => {
  it("splits throughput in the contract's five parts and sums back", () => {
    const s = splitOf(C);
    expect(Object.values(s).reduce((a, b) => a + b, 0)).toBe(C.throughput);
  });

  it("previews a reservation as a move out of free", () => {
    const r = reserve(C, "agents", 54);
    expect(r.after.agents).toBe(134);
    expect(r.after.free).toBe(91);
    expect(r.delta).toBe(54);
    const back = reserve(C, "agents", -32);
    expect(back.after.free).toBe(177);
  });

  it("names what sheds first in the contract's order", () => {
    expect(shedFirst({ research: true, agents: 2, training: true })).toEqual({ kind: "research", name: null });
    expect(shedFirst({ research: true, project: "Adaptive Power Routing", agents: 2, training: true })).toEqual({ kind: "research", name: "Adaptive Power Routing" });
    expect(shedFirst({ research: false, agents: 2, newAgent: "Scout Director", training: true })).toEqual({ kind: "agent", name: "Scout Director" });
    expect(shedFirst({ research: false, agents: 1, training: true })).toEqual({ kind: "agent", name: null });
    expect(shedFirst({ research: false, agents: 0, training: true, ascension: true })).toEqual({ kind: "training", ascension: true });
    expect(shedFirst({ research: false, agents: 0, training: false })).toBeNull();
  });

  it("says nothing about fragility while the worst cut still fits", () => {
    const body = { name: "Rime" } as Body;
    expect(fragilityLine(100, { body, loss: 60 }, { kind: "research", name: null })).toBeNull();
    expect(fragilityLine(40, { body, loss: 60 }, { kind: "research", name: null })).toBe("A cut relay on Rime would pause research first.");
    expect(fragilityLine(40, { body, loss: 60 }, { kind: "research", name: "Adaptive Power Routing" })).toBe("A cut relay on Rime would pause Adaptive Power Routing first.");
    expect(fragilityLine(40, { body, loss: 60 }, { kind: "training", ascension: true })).toBe("A cut relay on Rime would interrupt the ascension first.");
  });

  it("reads shed state from the frame, last first", () => {
    const paused = parallelProjects();
    const s = shedOf(paused);
    expect(s.researchPaused).toBe(true);
    expect(s.research).toBeGreaterThan(0);
    expect(shedSentence(paused)).toMatch(/^Route Optimization paused\./);

    const asleep = suspended();
    const t = shedOf(asleep);
    expect(t.agents.length).toBeGreaterThan(0);
    expect(t.agents.length).toBeLessThan(asleep.agents.filter((a) => a.active).length);
    expect(shedSentence(asleep)).toContain("suspended");

    expect(shedSentence(ready)).toBeNull();
  });

  it("counts each research project by itself (stage 11)", () => {
    const f = parallelProjects();
    const s = shedOf(f);
    const newer = f.research!.projects.find((p) => p.track === "propulsion_and_logistics")!;
    expect(s.projects.map((p) => p.track)).toEqual(["propulsion_and_logistics"]);
    expect(s.research).toBe(newer.throughput);
    // the newest of those still running: the one the sim would pause next
    expect(newestProject(f.research)?.track).toBe("extraction_and_industry");
    expect(shedSentence(f)).toMatch(/^Route Optimization paused\. \d+ more throughput runs it/);
    const allPaused = structuredClone(f);
    for (const p of allPaused.research!.projects) p.paused = true;
    expect(shedSentence(allPaused)).toMatch(/^4 research projects paused\. \d+ more throughput runs them all/);
  });

  it("finds the world whose cut relay would cost the most throughput", () => {
    const f = ready;
    const w = worstExposure(f);
    expect(w).not.toBeNull();
    expect(w!.body.owner).toBe("you");
    expect(w!.loss).toBeGreaterThan(0);
    expect(w!.loss).toBeLessThanOrEqual(f.compute.throughput);
  });
});

describe("mind previews", () => {
  it("offers a choice between faster construction and a second research project at Analytical", () => {
    const game = analytical();
    game.order({ type: "start_research", track: "datacenter_systems" });
    const building = game.order({ type: "deploy_agent", agent: "economic_optimizer" });
    const second = (f: Frame) => findMindAction(f, "research", "sensors_and_intelligence")!;
    expect(second(building).option.enabled).toBe(false);
    expect(findMindAction(building, "deploy", "research_director")!.option.enabled).toBe(true);
    game.order({ type: "retire_agent", agent: "economic_optimizer" });
    const scouting = game.order({ type: "deploy_agent", agent: "scout_director" });
    expect(second(scouting).option.enabled).toBe(true);
  });

  it("previews a deploy as free throughput moving to agents", () => {
    const f = ready;
    const action = findMindAction(f, "deploy", "scout_director")!;
    expect(action).not.toBeNull();
    expect(action.throughput).toBeGreaterThan(0);
    const p = previewAction(f, action);
    expect(p.allocation!.after.agents - p.allocation!.before.agents).toBe(action.throughput);
    expect(p.verdict).toMatch(new RegExp(`^Free ${f.compute.free} → ${f.compute.free - action.throughput}\\.`));
  });

  it("a retire frees the agent's throughput, or nothing while it is suspended", () => {
    const f = suspended();
    const running = f.agents.find((a) => a.active && !a.suspended)!;
    const asleep = f.agents.find((a) => a.active && a.suspended)!;
    const r = previewAction(f, findMindAction(f, "retire", running.kind)!);
    expect(r.allocation!.after.free).toBe(f.compute.free + running.throughput);
    const s = previewAction(f, findMindAction(f, "retire", asleep.kind)!);
    expect(s.allocation!.delta).toBe(0);
    expect(s.verdict).toBe("Suspended, it holds no throughput now.");
  });

  it("previews a second project beside a running one as its own share (stage 11)", () => {
    const f = researching();
    expect(f.research!.projects).toHaveLength(1);
    const action = findMindAction(f, "research", "sensors_and_intelligence")!;
    expect(action.option.enabled).toBe(true);
    const p = previewAction(f, action);
    expect(p.allocation!.after.research - p.allocation!.before.research).toBe(action.throughput);
    expect(p.verdict).toMatch(new RegExp(`^Free ${f.compute.free} → ${f.compute.free - action.throughput}\\.`));
    // the running track itself is refused, in the sim's words
    expect(findMindAction(f, "research", "datacenter_systems")!.option.reason).toBe("FlashAttention already has a research project.");
  });

  it("resolves pins for mind actions and refuses unknown ones", () => {
    const f = researching();
    expect(resolveAction(f, { bodyId: null, kind: "research", name: "power_systems" })).not.toBeNull();
    expect(resolveAction(f, { bodyId: null, kind: "deploy", name: "nobody" })).toBeNull();
    expect(resolveAction(f, { bodyId: null, kind: "retire", name: "battle_coordinator" })).toBeNull();
  });
});

describe("the ascension, read from the frame", () => {
  it("knows your sequence and where it channels", () => {
    const f = fixtureFrame("full-ascending"); // fixture: full-ascending
    const a = ascensionOf(f, "you")!;
    expect(a.site?.id).toBe(f.training!.site);
    expect(a.progress).toBeGreaterThan(0);
    expect(a.stalled).toBe(false);
  });

  it("an interrupted sequence says why, in the sim's words", () => {
    const f = fixtureFrame("full-interrupted"); // fixture: full-interrupted
    expect(ascensionOf(f, "you")!.stalled).toBe(true);
    const note = latestAscensionNote(f.events, "you");
    expect(note?.kind).toBe("ascension_interrupted");
    expect(interruptionReason(note)).toBe("Reconnect the site to resume.");
  });

  it("lists the frame's own options against the rival's sequence, site first", () => {
    const f = rivalAscending();
    const a = ascensionOf(f, "rival")!;
    expect(a.site).not.toBeNull();
    const list = counters(f, a);
    expect(list.length).toBeGreaterThan(0);
    expect(list[0]!.body.id).toBe(a.site!.id);
    expect(list.every((c) => c.option === (c.kind === "raid" ? c.body.raid : c.body.assault))).toBe(true);
    // never against your own sequence
    expect(counters(f, ascensionOf(fixtureFrame("full-ascending"), "you"))).toEqual([]); // fixture: full-ascending
  });

  it("reads a raid's strength only when the sim sends a number", () => {
    const base = { cost: { common: 1, volatiles: 1, rare: 1 }, ticks: 1, origin: 1, enabled: true, reason: null, window: null };
    expect(raidStrength({ ...base, raid_strength: 52 } as typeof base)).toBe(52);
    expect(raidStrength({ ...base, strength: 61, defence: 40, cut_ticks: 60 } as typeof base)).toBe(61);
    expect(raidStrength({ ...base, strength: Number.NaN } as typeof base)).toBeNull();
    expect(raidStrength(base)).toBeNull();
    expect(raidStrength({ ...base, raid_strength: "52" } as unknown as typeof base)).toBeNull();
    expect(raidStrength(null)).toBeNull();
  });

  it("the advisor holds the rival's ascension above everything but an inbound strike", () => {
    const f = rivalAscending();
    const kinds = observations(f).map((o) => o.kind);
    expect(kinds).toContain("rival_ascension");
    expect(kinds).not.toContain("rival_run");
    expect(observations(f, new Set(["rival_ascension"])).map((o) => o.kind)).not.toContain("rival_ascension");
  });

  it("is empty outside an ascension", () => {
    expect(ascensions(ready)).toEqual([]);
  });
});

describe("the log", () => {
  const ev = (index: number, tick: number, kind: GameEvent["kind"], text: string, body: number | null = null, infra: GameEvent["infra"] = null): GameEvent => ({
    index,
    tick,
    kind,
    tone: "warn",
    body,
    infra,
    actor: "rival",
    actor_id: 2,
    target_id: null,
    transit: null,
    agent: null,
    data: null,
    strike: null,
    track: null,
    text,
  });
  const bodies = [{ id: 1, owner: "you" }, { id: 2, owner: "rival" }] as Body[];

  it("folds repeated expedition sightings but keeps first contact and news", () => {
    const events = [
      ev(0, 10, "rival_sighted", "Rival expedition sighted"),
      ev(1, 20, "rival_sighted", "Rival expedition sighted"),
      ev(2, 30, "rival_sighted", "Rival expedition sighted"),
      ev(3, 35, "rival_sighted", "Rival colony sighted on Rime", 2),
      ev(4, 40, "rival_sighted", "Rival expedition sighted"),
      ev(5, 45, "rival_sighted", "Rival expedition sighted near home", 1),
      ev(6, 50, "rival_sighted", "Rime's relay supplies the most compute", 2),
    ];
    const out = logEntries(events, bodies, 40, 0);
    // newest first: relay target, your world, the fold of 4/2/1, the colony, first contact
    expect(out.map((e) => [e.event.index, e.count])).toEqual([
      [6, 1],
      [5, 1],
      [4, 3],
      [3, 1],
      [0, 1],
    ]);
    expect(foldedLine(out[2]!)).toBe("Rival expeditions sighted ×3.");
    expect(out[2]!.since).toBe(20);
    expect(foldedLine(out[0]!)).toBeNull();
  });

  it("starts a new fold after a quiet spell", () => {
    const events = [ev(1, 0, "rival_sighted", "Rival expedition sighted"), ev(2, FOLD_WINDOW + 50, "rival_sighted", "Rival expedition sighted")];
    expect(logEntries(events, bodies, 40, null).map((e) => e.count)).toEqual([1, 1]);
    expect(foldable(events[0]!, bodies, 1)).toBe(false);
  });

  it("attributes an agent's act to the agent, keeping the sim's words", () => {
    const agents = [{ kind: "maintenance_overseer" as const, name: "Maintenance Overseer" }];
    const e = { ...ev(1, 1, "agent_acted", "Maintenance Overseer ordered repairs to the datacenter at Scoria."), actor: null };
    expect(agentOf(e, agents)).toEqual({ agent: agents[0], act: "Ordered repairs to the datacenter at Scoria." });
    expect(agentOf({ ...e, kind: "relay_cut" }, agents)).toBeNull();
  });
});

describe("normalize: the mind's fields", () => {
  it("fills neutral defaults for a module that predates agents and research", () => {
    const raw = structuredClone(ready) as unknown as Record<string, unknown>;
    delete raw.agents;
    delete raw.research;
    const model = raw.model as Record<string, unknown>;
    delete model.benefits;
    delete model.next_benefits;
    const compute = raw.compute as Record<string, unknown>;
    delete compute.agents;
    delete compute.research;
    const opt = raw.training_option as Record<string, unknown> | null;
    if (opt) {
      delete opt.kind;
      delete opt.cost;
      delete opt.site;
    }
    const n = normalizeFrame(raw as unknown as RawFrame);
    expect(n.agents).toEqual([]);
    expect(n.research).toBeNull();
    expect(n.model.benefits).toEqual([]);
    expect(n.model.next_benefits).toEqual([]);
    expect(n.compute.agents).toBe(0);
    expect(n.compute.research).toBe(0);
    if (n.training_option) {
      expect(n.training_option.kind).toBe("training");
      expect(n.training_option.site).toBeNull();
      expect(n.training_option.cost).toEqual({ common: 0, volatiles: 0, rare: 0 });
    }
  });
});

describe("normalize: research in parallel (stage 11)", () => {
  it("makes a list of one from a module that sends only `active`", () => {
    const f = researching();
    const raw = structuredClone(f) as unknown as { research: Record<string, unknown> };
    delete raw.research.projects;
    const n = normalizeFrame(raw as unknown as RawFrame);
    expect(n.research!.projects).toEqual([f.research!.active]);
    expect(n.research!.active).toEqual(f.research!.active);
    raw.research.active = null;
    expect(normalizeFrame(raw as unknown as RawFrame).research!.projects).toEqual([]);
  });

  it("keeps a stage 11 module's list as sent, and fills `active` from it if missing", () => {
    const f = parallelProjects();
    const raw = structuredClone(f) as unknown as { research: Record<string, unknown> };
    delete raw.research.active;
    const n = normalizeFrame(raw as unknown as RawFrame);
    expect(n.research!.projects).toHaveLength(4);
    expect(n.research!.active).toEqual(f.research!.projects[0]);
  });
});

it("receives specialization prerequisites and locked orders from the engine", () => {
  const paths = ready.research!.tracks.filter((t) => t.parents?.length);
  expect(Object.fromEntries(paths.map((t) => [t.kind, t.parents]))).toEqual({
    model_distillation: ["power_systems", "datacenter_systems"],
    embodied_intelligence: ["extraction_and_industry", "propulsion_and_logistics"],
    swarm_tactics: ["orbital_warfare", "planetary_warfare"],
  });
  for (const path of paths) {
    const action = findMindAction(ready, "research", path.kind)!;
    expect(action.option.enabled).toBe(false);
    expect(action.option.reason).toContain("Complete level 1");
  }
});

it("lets the player switch paths until a specialization completes", () => {
  const game = fixtureGame("mind-paths"); // fixture: mind-paths
  const training = (f: Frame) => findMindAction(f, "research", "model_distillation")!.option;
  expect(training(game.frame()).enabled).toBe(true);
  const first = game.order({ type: "start_research", track: "swarm_tactics" });
  expect(training(first).reason).toContain("Abandon Swarm Tactics");
  const cancelled = game.order({ type: "cancel_research", track: "swarm_tactics" });
  expect(training(cancelled).enabled).toBe(true);
  const building = game.order({ type: "start_research", track: "embodied_intelligence" });
  const complete = game.step(building.research!.projects[0]!.required_ticks);
  expect(training(complete).reason).toContain("Already specialized in Embodied Intelligence");
  expect(findMindAction(complete, "research", "reliability_systems")!.option.enabled).toBe(true);
});
