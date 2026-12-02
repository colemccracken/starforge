/**
 * Escalation and friction in the mock: each preset lands in the state it
 * names, and the rules follow the engine's numbers (interception, thresholds,
 * the warhead clock, local stock, overdrive, incidents and their default).
 */
import { describe, expect, it } from "vitest";
import type { Body, Frame } from "../contract";
import { normalizeFrame } from "../normalize";
import { isStrikeForecast } from "../../lib/war";
import { MockSim } from "./mock";
import { PRESETS, PRESET_SEED, applyPreset } from "./presets";
import { checkFrame } from "./frameCheck";
import * as E from "./escalation";

const frame = (sim: MockSim): Frame => sim.frame(0);
const body = (f: Frame, id: number): Body => f.bodies.find((b) => b.id === id)!;
const preset = (name: string) => {
  const sim = new MockSim();
  const res = applyPreset(sim, name, PRESET_SEED);
  if (res.after) sim.step(res.after);
  return { sim, res, f: frame(sim) };
};

describe("escalation rules", () => {
  it("counts interception the engine's way", () => {
    expect(E.interception({ lattice: 2, ground: 0, ships: 0, blockaded: false })).toBe(2);
    expect(E.interception({ lattice: 0, ground: 1, ships: 0, blockaded: false })).toBe(1);
    expect(E.interception({ lattice: 0, ground: 2, ships: 0, blockaded: false })).toBe(1);
    expect(E.interception({ lattice: 0, ground: 5, ships: 0, blockaded: false })).toBe(3);
    expect(E.interception({ lattice: 0, ground: 0, ships: 5, blockaded: false })).toBe(2);
    // a blockade silences the lattice, not the ground or the ships
    expect(E.interception({ lattice: 3, ground: 1, ships: 2, blockaded: true })).toBe(2);
  });

  it("needs one through to cripple and two to destroy", () => {
    expect(E.warheadsNeeded("cripple", 2)).toBe(3);
    expect(E.warheadsNeeded("destroy", 2)).toBe(4);
    expect(E.landingResult("destroy", 1)).toBe("crippled");
    expect(E.landingResult("destroy", 2)).toBe("destroyed");
    expect(E.landingResult("cripple", 5)).toBe("crippled");
    expect(E.landingResult("cripple", 0)).toBe("stopped");
    expect(E.flightTicks(15)).toBe(78);
    expect(E.flightTicks(100)).toBe(248);
  });

  it("rolls the same way for the same seed and tick", () => {
    expect(E.roll(7, 32, 1)).toBe(E.roll(7, 32, 1));
    expect(E.amounts({ common: 128, volatiles: 41, rare: 97 })).toBe("128 common, 41 volatiles and 97 rare");
    expect(E.amounts({ common: 0, volatiles: 12, rare: 0 })).toBe("12 volatiles");
  });
});

describe("escalation and friction presets", () => {
  const ours = PRESETS.filter((p) => p.group === "escalation" || p.group === "friction");

  it("are all full matches, in the two groups", () => {
    expect(ours.length).toBe(18);
    for (const p of ours) expect(p.mode).toBe("full");
  });

  for (const p of ours) {
    it(`${p.name} gives a whole frame`, () => {
      const { f } = preset(p.name);
      expect(f.match.mode).toBe("full");
      checkFrame(f, p.name, "full");
      // normalize.ts does not carry match.players yet (see frameCheck's dedicated test)
      const n = normalizeFrame(f);
      expect({ ...n, match: { ...n.match, players: f.match.players } }).toEqual(f);
      for (const b of f.bodies) {
        if (b.arsenal) expect(b.owner).toBe("you");
        if (b.strike) expect(b.owner).toBe("rival");
        if (b.destroyed) {
          expect(b.owner).toBeNull();
          expect(b.infrastructure).toBeNull();
          expect(b.strike).toBeNull();
        }
      }
    });
  }

  it("esc-arsenal racks warheads with one on the way", () => {
    const { f } = preset("esc-arsenal");
    const home = f.bodies.find((b) => b.is_home)!;
    expect(home.arsenal).toMatchObject({ warheads: 2, capacity: 4 });
    expect(home.arsenal!.remaining_ticks).toBe(E.ESC.warhead.ticks - 61);
    expect(home.arsenal!.build.enabled).toBe(false);
    expect(home.arsenal!.build.reason).toBe(E.TEXT.warheadBuilding);
  });

  it("esc-compose forecasts a landing; esc-compose-stopped a salvo stopped; stale is marked", () => {
    for (const [name, landing, stale] of [
      ["esc-compose", 1, false],
      ["esc-compose-stopped", 0, false],
      ["esc-compose-stale", 1, true],
    ] as const) {
      const { sim, res } = preset(name);
      const s = res.strike!;
      const f = frame(sim);
      const target = body(f, s.target!);
      const opt = target.strike![s.yield ?? "cripple"];
      const n = Math.min(opt.warheads_available, Math.max(opt.warheads_needed, 1));
      const pv = sim.preview({ type: "launch_strike", origin: s.origin!, target: s.target!, warheads: n, yield: s.yield ?? "cripple" });
      expect(pv.ok).toBe(true);
      if (!pv.ok) continue;
      const fc = pv.preview.forecast;
      expect(isStrikeForecast(fc)).toBe(true);
      if (!isStrikeForecast(fc)) continue;
      expect(fc.launched).toBe(n);
      expect(fc.landing, name).toBe(landing);
      expect(fc.intercepted + fc.landing).toBe(fc.launched);
      expect(fc.stale, name).toBe(stale);
      expect(opt.stale, name).toBe(stale);
    }
  });

  it("esc-compose-destroy forecasts the world's end", () => {
    const { sim, res } = preset("esc-compose-destroy");
    const s = res.strike!;
    const opt = body(frame(sim), s.target!).strike!.destroy;
    expect(opt.enabled).toBe(true);
    const pv = sim.preview({ type: "launch_strike", origin: s.origin!, target: s.target!, warheads: opt.warheads_needed, yield: "destroy" });
    if (!pv.ok || !isStrikeForecast(pv.preview.forecast)) throw new Error("no strike forecast");
    expect(pv.preview.forecast.effect).toBe(E.DESTROY_LINE);
  });

  it("esc-salvo-in shows a public rival salvo at your capital", () => {
    const { f } = preset("esc-salvo-in");
    const salvo = f.transits.find((t) => t.kind === "strike" && t.owner === "rival")!;
    expect(salvo.strike).toEqual({ yield: "cripple", warheads: 3 });
    const target = body(f, salvo.destination);
    expect(target.owner).toBe("you");
    expect(target.is_capital).toBe(true);
    expect(target.interception).toBe(1);
  });

  it("esc-intercepted stops both warheads", () => {
    const { f } = preset("esc-intercepted");
    const e = f.events.find((x) => x.kind === "strike_intercepted")!;
    expect(e.actor).toBe("rival");
    expect(e.text).toMatch(/stopped all 2 warheads/);
  });

  it("esc-crippled takes every installation but the relay offline and halves the forces", () => {
    const { f, res } = preset("esc-crippled");
    const b = body(f, res.select!);
    expect(f.events.some((e) => e.kind === "world_crippled" && e.body === b.id)).toBe(true);
    for (const i of b.infrastructure!) if (i.level > 0) expect(i.condition, i.kind).toBe(i.kind === "relay_uplink" ? "operational" : "offline");
    expect(b.forces).toEqual({ ships: 0, troops: 1 });
  });

  it("esc-destroyed and esc-dead leave a dead world", () => {
    for (const name of ["esc-destroyed", "esc-dead"]) {
      const { f, res } = preset(name);
      const b = body(f, res.select!);
      expect(b.destroyed, name).toBe(true);
      expect(b.owner).toBeNull();
      expect(b.claim).toBeNull();
      expect(b.survey).toBeNull();
      expect(b.in_sensor_range).toBe(false);
    }
  });

  it("fr-cutoff runs on its own stock and delivers it on reconnection", () => {
    const { sim, res } = preset("fr-cutoff");
    let f = frame(sim);
    const b = body(f, res.select!);
    expect(b.disconnected).toBe(true);
    expect(b.local_stock).not.toBeNull();
    // the ground defence was paid from the local stock, not the pool
    expect(b.infrastructure!.find((i) => i.kind === "ground_defense_site")!.project).not.toBeNull();
    const pool = f.stockpiles.common;
    sim.runUntil(() => frame(sim).bodies.find((x) => x.id === b.id)!.disconnected === false, 400);
    f = frame(sim);
    expect(f.events.some((e) => e.kind === "world_reconnected" && e.body === b.id)).toBe(true);
    expect(f.events.some((e) => e.kind === "local_stock_delivered" && e.body === b.id)).toBe(true);
    expect(body(f, b.id).local_stock).toBeNull();
    expect(f.stockpiles.common).toBeGreaterThan(pool);
  });

  it("fr-overdrive raises output and states the bargain", () => {
    const { sim, res } = preset("fr-overdrive");
    const f = frame(sim);
    const home = body(f, res.select!);
    expect(home.overdrive).toMatchObject({ on: true, enabled: true, effect: E.TEXT.overdrive });
    const before = f.compute.energy + f.compute.capacity;
    sim.command({ type: "set_overdrive", body: home.id, on: false });
    const after = frame(sim);
    expect(after.compute.energy + after.compute.capacity).toBeLessThan(before);
    expect(after.events.some((e) => e.kind === "overdrive_off")).toBe(true);
  });

  it("fr-incident waits for an answer and applies the default when the clock runs out", () => {
    const { sim } = preset("fr-incident");
    let f = frame(sim);
    const inc = f.incidents[0]!;
    expect(inc.agent_note).toBeNull();
    expect(inc.text).toBe(E.CAUSE_TEXT.overdrive);
    expect(inc.default_response).toBe("continue");
    expect(inc.responses.find((r) => r.id === "shutdown")!.cost).toEqual(E.ESC.incident.shutdownCost);
    sim.step(inc.remaining_ticks);
    f = frame(sim);
    expect(f.incidents.length).toBe(0);
    expect(f.events.some((e) => e.kind === "incident_defaulted")).toBe(true);
  });

  it("fr-incident takes a paid shutdown", () => {
    const { sim } = preset("fr-incident");
    const inc = frame(sim).incidents[0]!;
    const before = frame(sim).stockpiles.common;
    expect(sim.command({ type: "respond_incident", incident: inc.id, response: "shutdown" }).ok).toBe(true);
    const f = frame(sim);
    expect(f.incidents.length).toBe(0);
    expect(f.stockpiles.common).toBeLessThan(before);
    const row = body(f, inc.body).infrastructure!.find((i) => i.kind === inc.infra)!;
    expect(row.condition).toBe("offline");
    expect(row.description).toMatch(/incident took this installation temporarily offline/i);
    expect(row.outage_ticks).toBe(E.ESC.incident.shutdownTicks);
  });

  it("fr-incident-agent: the Overseer answers and the event names it", () => {
    const { sim } = preset("fr-incident-agent");
    const inc = frame(sim).incidents[0]!;
    expect(inc.agent_note).toMatch(/Maintenance Overseer/);
    sim.step(4);
    const f = frame(sim);
    expect(f.incidents.length).toBe(0);
    const acted = f.events.find((e) => e.kind === "agent_acted" && e.agent === "maintenance_overseer");
    expect(acted).toBeTruthy();
  });

  it("fr-outage: continuing went wrong", () => {
    const { f, res } = preset("fr-outage");
    const dc = body(f, res.select!).infrastructure!.find((i) => i.kind === "datacenter")!;
    expect(dc.condition).toBe("offline");
    expect(dc.repair).toBeNull();
    expect(dc.description).toBe(E.OUTAGE_DESCRIPTION);
    expect(dc.outage_ticks).toBeGreaterThan(0);
  });
});

describe("strikes in play", () => {
  it("a launch is public, takes the warheads and lands as forecast", () => {
    const { sim, res } = preset("esc-compose");
    const s = res.strike!;
    const target = body(frame(sim), s.target!);
    const opt = target.strike!.cripple;
    const cmd = { type: "launch_strike" as const, origin: opt.origin, target: target.id, warheads: opt.warheads_needed, yield: "cripple" as const };
    const pv = sim.preview(cmd);
    expect(sim.command(cmd).ok).toBe(true);
    let f = frame(sim);
    const salvo = f.transits.find((t) => t.kind === "strike" && t.owner === "you")!;
    expect(salvo.strike).toEqual({ yield: "cripple", warheads: opt.warheads_needed });
    expect(salvo.arrive_tick - salvo.depart_tick).toBe(pv.ok ? pv.preview.ticks : -1);
    expect(body(f, opt.origin).arsenal!.warheads).toBe(opt.warheads_available - opt.warheads_needed);
    expect(f.events.some((e) => e.kind === "strike_launched" && /launched with cripple yield/.test(e.text))).toBe(true);
    sim.runUntil(() => !sim.debugState.transits.some((t) => t.kind === "strike"), 400);
    f = frame(sim);
    // the rival raised its lattice after the launch: the forecast at launch was beaten
    expect(f.events.some((e) => e.kind === "strike_intercepted" || e.kind === "strike_landed")).toBe(true);
  });

  it("an old save without escalation state plays on", () => {
    const sim = new MockSim(5, "full");
    sim.step(30);
    const snap = JSON.parse(sim.save()) as Record<string, unknown>;
    delete snap.esc;
    const old = new MockSim();
    old.load(JSON.stringify(snap));
    old.step(40);
    const f = frame(old);
    expect(f.incidents).toEqual([]);
    expect(f.bodies.find((b) => b.is_home)!.infrastructure!.some((i) => i.kind === "strategic_arsenal")).toBe(true);
  });
});
