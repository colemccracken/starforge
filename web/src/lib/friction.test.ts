import { describe, expect, it } from "vitest";
import type { Agent, Body, Frame, GameEvent, Incident } from "../sim/contract";
import { MockSim } from "../sim/mock/mock";
import { PRESET_SEED, applyPreset } from "../sim/mock/presets";
import { overdriveCandidate } from "./advisor";
import { newestAgent } from "./allocation";
import { runInterruption } from "./ascension";
import { anyStock, covers, cutOff, defaultResponse, incidentLeft, isOutage, openIncident, overdriven, purseFor, responsesInOrder } from "./friction";
import { agentOf } from "./log";

const sim = new MockSim();
applyPreset(sim, "fr-cutoff", PRESET_SEED);
const f: Frame = sim.frame(0);
const home = f.bodies.find((b) => b.owner === "you" && b.is_home)!;
const cut = f.bodies.find((b) => b.owner === "you" && b.disconnected)!;

const none = { common: 0, volatiles: 0, rare: 0 };

function incident(over: Partial<Incident> = {}): Incident {
  return {
    id: 1,
    kind: "reactor_fault",
    body: home.id,
    infra: "energy_producer",
    title: "Reactor fault",
    text: "Sustained overdrive strained the installation.",
    remaining_ticks: 20,
    responses: [
      { id: "continue", label: "Continue operation", effect: "Keep working.", cost: none, enabled: true, reason: null },
      { id: "shutdown", label: "Controlled shutdown", effect: "Offline for 8 ticks.", cost: { common: 60, volatiles: 20, rare: 12 }, enabled: true, reason: null },
    ],
    default_response: "continue",
    agent_note: null,
    ...over,
  };
}

describe("incidents", () => {
  it("shows the first open incident, or none", () => {
    expect(openIncident({ incidents: [] })).toBeNull();
    expect(openIncident({ incidents: [incident({ id: 4 }), incident({ id: 5 })] })!.id).toBe(4);
  });

  it("counts the clock down between frames and never below nothing", () => {
    const i = incident({ remaining_ticks: 20 });
    expect(incidentLeft(i, 100, 100)).toBe(20);
    expect(incidentLeft(i, 100, 107.5)).toBe(12.5);
    expect(incidentLeft(i, 100, 140)).toBe(0);
    // a clock behind the frame does not add time
    expect(incidentLeft(i, 100, 90)).toBe(20);
  });

  it("finds the default and puts it last", () => {
    const i = incident();
    expect(defaultResponse(i)!.id).toBe("continue");
    expect(responsesInOrder(i).map((r) => r.id)).toEqual(["shutdown", "continue"]);
    expect(defaultResponse(incident({ default_response: "nothing" }))).toBeNull();
  });

  it("recognises an outage only by the sim's sentence", () => {
    expect(isOutage("The incident took this installation offline. Service returns in 29 ticks.")).toBe(true);
    expect(isOutage("Offline: needs repair.")).toBe(false);
    expect(isOutage(null)).toBe(false);
  });
});

describe("overdrive and cut-off worlds", () => {
  it("lists only your worlds that run overdriven", () => {
    const on = { on: true, enabled: true, reason: null, effect: "e", delta: null, would_unstall: false };
    const bodies: Body[] = [
      { ...home, overdrive: on },
      { ...cut, overdrive: { ...on, on: false } },
      { ...home, id: 999, owner: "rival", overdrive: on },
    ];
    expect(overdriven({ bodies }).map((b) => b.id)).toEqual([home.id]);
  });

  it("finds the worlds cut off from your network", () => {
    expect(cutOff(f).map((b) => b.id)).toEqual([cut.id]);
  });

  it("pays a cut-off world's orders from its own stock, everything else from the pool", () => {
    const local = purseFor(f, cut.id);
    expect(local.local).toBe(true);
    expect(local.have).toEqual(cut.local_stock);
    const pool = purseFor(f, home.id);
    expect(pool.local).toBe(false);
    expect(pool.have).toEqual(f.stockpiles);
    expect(purseFor(f, null).local).toBe(false);
    // a cut-off world the frame gives no stock for falls back to the pool
    expect(purseFor({ ...f, bodies: [{ ...cut, local_stock: null }] }, cut.id).local).toBe(false);
  });

  it("suggests overdrive only where the frame offers the switch, and not while one runs or an incident is open", () => {
    const off = { on: false, enabled: true, reason: null, effect: "e", delta: null, would_unstall: false };
    const big = { ...home, id: 801, output: { energy: 300, capacity: 200, income: none }, overdrive: off };
    const small = { ...home, id: 802, output: { energy: 20, capacity: 10, income: none }, overdrive: off };
    const refused = { ...home, id: 803, output: { energy: 900, capacity: 900, income: none }, overdrive: { ...off, enabled: false, reason: "no" } };
    expect(overdriveCandidate({ bodies: [small, big, refused], incidents: [] })!.id).toBe(801);
    expect(overdriveCandidate({ bodies: [small, { ...big, overdrive: { ...off, on: true } }], incidents: [] })).toBeNull();
    expect(overdriveCandidate({ bodies: [small, big], incidents: [incident()] })).toBeNull();
    expect(overdriveCandidate({ bodies: [{ ...big, overdrive: null }], incidents: [] })).toBeNull();
  });

  it("checks a stock against a cost", () => {
    expect(covers({ common: 5, volatiles: 5, rare: 5 }, { common: 5, volatiles: 0, rare: 5 })).toBe(true);
    expect(covers({ common: 5, volatiles: 5, rare: 4 }, { common: 0, volatiles: 0, rare: 5 })).toBe(false);
    expect(anyStock(none)).toBe(false);
    expect(anyStock(null)).toBe(false);
    expect(anyStock({ common: 0, volatiles: 1, rare: 0 })).toBe(true);
  });
});

describe("agents and runs, by the frame's own fields", () => {
  const agents: Pick<Agent, "kind" | "name">[] = [
    { kind: "maintenance_overseer", name: "Maintenance Overseer" },
    { kind: "battle_coordinator", name: "Battle Coordinator" },
  ];
  const ev = (over: Partial<GameEvent>): GameEvent => ({
    index: 0,
    tick: 0,
    kind: "incident_resolved",
    tone: "info",
    body: null,
    infra: null,
    actor: null,
    text: "",
    transit: null,
    agent: null,
    strike: null,
    actor_id: null,
    target_id: null,
    ...over,
  });

  it("takes the agent from the event when the sim names it, even on a non-agent event", () => {
    const a = agentOf(ev({ kind: "incident_resolved", agent: "maintenance_overseer", text: "Helios. Controlled shutdown." }), agents);
    expect(a?.agent.name).toBe("Maintenance Overseer");
    expect(a?.act).toBe("Helios. Controlled shutdown.");
  });

  it("falls back to the sentence's opening name on older frames", () => {
    const a = agentOf(ev({ kind: "agent_acted", text: "Battle Coordinator reinforced Rime." }), agents);
    expect(a?.agent.name).toBe("Battle Coordinator");
    expect(a?.act).toBe("Reinforced Rime.");
    expect(agentOf(ev({ kind: "incident_opened", text: "Battle Coordinator nothing." }), agents)).toBeNull();
  });

  it("names the running agent deployed last, by deploy order", () => {
    const a = (name: string, deploy_order: number | null, over: Partial<Agent> = {}) => ({ name, deploy_order, active: true, suspended: false, ...over });
    expect(newestAgent([a("A", 1), a("B", 3), a("C", 2)])).toBe("B");
    expect(newestAgent([a("A", 1), a("B", 3, { suspended: true })])).toBe("A");
    expect(newestAgent([a("A", null)])).toBeNull();
  });

  it("prefers the run's own interruption to the log's", () => {
    const e = ev({ kind: "ascension_interrupted", text: "Ascension interrupted on Rime. The relay was cut." });
    expect(runInterruption({ interruption: "Available compute is below the run requirement." }, e)).toBe("Available compute is below the run requirement.");
    expect(runInterruption({ interruption: null }, e)).toBe("The relay was cut.");
    expect(runInterruption(null, null)).toBeNull();
  });
});
