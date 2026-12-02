/**
 * The mock's war follows the engine's rules closely enough to design
 * against: forecasts equal outcomes, capture damages and settles a world,
 * a fallen capital starts a collapse that relocation or recapture ends, and
 * units are paid up front, supported and queued one mixed queue per world.
 */
import { describe, expect, it } from "vitest";
import type { Body, Frame } from "../contract";
import { MockSim } from "./mock";
import { PRESET_SEED, applyPreset } from "./presets";
import * as W from "./war";
import { forecastOf } from "../../lib/war";

function preset(name: string): MockSim {
  return presetWith(name).sim;
}

function presetWith(name: string) {
  const sim = new MockSim(PRESET_SEED);
  const res = applyPreset(sim, name);
  return { sim, res };
}

const frame = (sim: MockSim): Frame => sim.frame(sim.debugState.next_event);
const body = (sim: MockSim, id: number): Body => frame(sim).bodies.find((b) => b.id === id)!;
const home = (f: Frame) => f.bodies.find((b) => b.is_home)!;
const events = (sim: MockSim) => sim.frame(0).events;

describe("battle arithmetic", () => {
  it("matches the engine's reports", () => {
    // "Orbital strength 30 against 22. Warships lost on attack 1, on defence 0."
    const a = W.battle({ ships: 3, troops: 6 }, { ships: 0, troops: 0, lattice: 22, fixed: 26 }, 72);
    expect(a.orbit).toMatchObject({ attack: 30, defence: 22, attacker_wins: true, attacker_losses: { ships: 1, troops: 0 } });
    // "Landing strength 72 against 26. Ground forces lost on attack 1, on defence 0."
    expect(a.surface).toMatchObject({ attack: 72, defence: 26, attacker_wins: true, attacker_losses: { ships: 0, troops: 1 } });
    expect(a.result).toBe("occupation");
    expect(a.hold_ticks).toBe(72);
  });

  it("ties go to the defender, and a fleet beaten in orbit loses its troops", () => {
    const tie = W.battle({ ships: 2, troops: 3 }, { ships: 2, troops: 0, lattice: 0, fixed: 0 }, 36);
    expect(tie.result).toBe("repelled_in_orbit");
    expect(tie.orbit!.attacker_losses).toEqual({ ships: 2, troops: 3 });
    expect(W.survivors({ ships: 2, troops: 3 }, tie)).toEqual({ ships: 0, troops: 0 });
  });

  it("blockades with no troops, and fails a landing it cannot win", () => {
    expect(W.battle({ ships: 3, troops: 0 }, { ships: 1, troops: 2, lattice: 0, fixed: 0 }, 36).result).toBe("blockade");
    expect(W.battle({ ships: 3, troops: 1 }, { ships: 0, troops: 2, lattice: 0, fixed: 0 }, 36).result).toBe("repelled_on_surface");
  });
});

describe("a fleet order", () => {
  it("lands exactly as its forecast said", () => {
    const { sim, res } = presetWith("war-compose-win");
    const f = frame(sim);
    const h = home(f);
    const target = body(sim, res.composer!.target!);
    const cmd = { type: "send_fleet" as const, origin: h.id, target: target.id, ships: 4, troops: 6 };
    const p = sim.preview(cmd);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    const fc = forecastOf(p.preview.forecast)!;
    expect(fc.result).toBe("occupation");
    expect(fc.stale).toBe(false);
    expect(p.preview.cost).toEqual({ common: 0, volatiles: 0, rare: 0 });
    expect(sim.command(cmd).ok).toBe(true);
    // the forces leave at once; flights cannot be recalled
    expect(body(sim, h.id).forces).toEqual({ ships: 0, troops: 0 });
    sim.runUntil(() => !sim.debugState.transits.some((t) => t.kind === "fleet" && t.owner === "you"), 600);
    const c = body(sim, target.id).contest!;
    expect(c.attacker).toBe("you");
    expect(c.stage).toBe("hold");
    const lost = { ships: (fc.orbit?.attacker_losses.ships ?? 0) + (fc.surface?.attacker_losses.ships ?? 0), troops: (fc.orbit?.attacker_losses.troops ?? 0) + (fc.surface?.attacker_losses.troops ?? 0) };
    expect(c.forces).toEqual({ ships: 4 - lost.ships, troops: 6 - lost.troops });
    expect(c.remaining_ticks).toBeLessThanOrEqual(fc.hold_ticks!);
    expect(events(sim).some((e) => e.kind === "occupation_started")).toBe(true);
  });

  it("is lost in orbit when the forecast says so", () => {
    const { sim, res } = presetWith("war-compose-lose");
    const f = frame(sim);
    const h = home(f);
    const target = body(sim, res.composer!.target!);
    const cmd = { type: "send_fleet" as const, origin: h.id, target: target.id, ships: 4, troops: 6 };
    const p = sim.preview(cmd);
    if (!p.ok) throw new Error(p.message);
    expect(forecastOf(p.preview.forecast)!.result).toBe("repelled_in_orbit");
    sim.command(cmd);
    sim.runUntil(() => !sim.debugState.transits.some((t) => t.kind === "fleet" && t.owner === "you"), 600);
    expect(body(sim, target.id).contest).toBeNull();
    expect(events(sim).some((e) => e.kind === "orbit_lost")).toBe(true);
  });

  it("needs a warship to carry ground forces", () => {
    const sim = preset("war-slots-full");
    const f = frame(sim);
    const h = home(f);
    const target = f.bodies.find((b) => b.owner === "rival")!;
    const p = sim.preview({ type: "send_fleet", origin: h.id, target: target.id, ships: 0, troops: 2 });
    expect(p.ok && p.preview.enabled).toBe(false);
    expect(p.ok && p.preview.reason).toBeTruthy();
  });

  it("withdraws a siege by sending its fleet home; the last warship takes the troops", () => {
    const hold = preset("war-holding");
    const f = frame(hold);
    const siege = f.bodies.find((b) => b.contest?.attacker === "you")!;
    const strand = hold.preview({ type: "send_fleet", origin: siege.id, target: home(f).id, ships: 3, troops: 0 });
    expect(strand.ok && strand.preview.enabled).toBe(false);
    const all = { type: "send_fleet" as const, origin: siege.id, target: home(f).id, ships: 3, troops: 4 };
    expect(hold.command(all).ok).toBe(true);
    expect(body(hold, siege.id).contest).toBeNull();
  });
});

describe("capture", () => {
  it("leaves the world damaged and settling", () => {
    const sim = preset("war-captured");
    const f = frame(sim);
    const w = f.bodies.find((b) => b.owner === "you" && b.pacifying_ticks !== null)!;
    expect(w.pacifying_ticks).toBeGreaterThan(80);
    expect(w.pacifying_ticks).toBeLessThanOrEqual(W.WAR.pacifyTicks);
    expect(w.is_capital).toBe(false);
    for (const inf of w.infrastructure!) {
      if (inf.level === 0) continue;
      if (inf.kind === "defense_lattice" || inf.kind === "ground_defense_site") expect(inf.condition).toBe("offline");
      else expect(inf.condition).not.toBe("operational");
    }
    expect(events(sim).some((e) => e.kind === "world_captured")).toBe(true);
  });
});

describe("collapse", () => {
  it("starts when your capital falls and ends the match when it runs out", () => {
    const sim = preset("war-collapse");
    const f = frame(sim);
    expect(f.collapse).not.toBeNull();
    expect(f.collapse!.remaining_ticks).toBeLessThanOrEqual(W.WAR.collapseTicks);
    expect(f.bodies.some((b) => b.owner === "you" && b.is_capital)).toBe(false);
    expect(f.bodies.some((b) => b.owner === "you" && b.relocate)).toBe(true);
    sim.step(f.collapse!.remaining_ticks + 1);
    const end = frame(sim);
    expect(end.match.outcome).toMatchObject({ winner: "rival", path: "conquest" });
  });

  it("is averted by moving the capital, which takes the time the preview said", () => {
    const sim = preset("war-collapse");
    const f = frame(sim);
    // the preset is short of common for the move (stage 8); the grant covers it
    const to = f.bodies.find((b) => b.owner === "you" && b.relocate)!;
    sim.grant(W.WAR.relocateCost);
    const p = sim.preview({ type: "relocate_capital", body: to.id });
    if (!p.ok) throw new Error(p.message);
    expect(p.preview.ticks).toBe(W.WAR.relocateTicks);
    expect(sim.command({ type: "relocate_capital", body: to.id }).ok).toBe(true);
    expect(body(sim, to.id).relocate?.enabled).toBe(false);
    sim.step(W.WAR.relocateTicks + 1);
    const g = frame(sim);
    expect(g.collapse).toBeNull();
    expect(body(sim, to.id).is_capital).toBe(true);
    const kinds = events(sim).map((e) => e.kind);
    expect(kinds).toContain("capital_relocated");
    expect(kinds).toContain("collapse_averted");
  });

  it("counts the rival down too, in public", () => {
    const f = frame(preset("war-rival-collapse"));
    expect(f.rival!.collapse).not.toBeNull();
    expect(f.collapse).toBeNull();
  });
});

describe("units", () => {
  it("are paid up front, queued one mixed queue per world, and cancelled with a refund of the waiting ones", () => {
    const sim = preset("war-slots-full");
    const f = frame(sim);
    const h = home(f);
    // make room: the preset fills support
    sim.debugForces(h.id, { ships: 0, troops: 0 });
    const before = frame(sim).stockpiles;
    const unit = W.WAR.unit.warship;
    expect(sim.command({ type: "build_unit", body: h.id, unit: "warship", count: 3 }).ok).toBe(true);
    const paid = frame(sim).stockpiles;
    expect(before.common - paid.common).toBeGreaterThanOrEqual(3 * unit.cost.common - 1);
    expect(body(sim, h.id).units!.find((u) => u.unit === "warship")!.queued).toBe(3);
    sim.step(2);
    expect(sim.command({ type: "cancel_units", body: h.id, unit: "warship" }).ok).toBe(true);
    const after = frame(sim).stockpiles;
    // two waiting refunded; the one in progress finishes
    expect(after.common - paid.common).toBeGreaterThanOrEqual(2 * unit.cost.common - 1);
    const w = body(sim, h.id).units!.find((u) => u.unit === "warship")!;
    expect(w.queued).toBe(1);
    sim.step(unit.ticks);
    expect(body(sim, h.id).forces!.ships).toBe(1);
  });

  it("stop at the support the structures give", () => {
    const f = frame(preset("war-slots-full"));
    const ships = home(f).units!.find((u) => u.unit === "warship")!;
    expect(ships.supported).toEqual({ used: 4, total: W.WAR.support.warship });
    expect(ships.enabled).toBe(false);
    expect(ships.reason).toBeTruthy();
  });

  it("need Analytical for military production", () => {
    const sim = new MockSim(PRESET_SEED);
    sim.newGame(PRESET_SEED, "skirmish");
    const h = home(frame(sim));
    const yard = h.infrastructure!.find((i) => i.kind === "shipyard_ring")!;
    expect(yard.upgrade?.enabled).toBe(false);
    expect(yard.upgrade?.reason).toBe("Reach Analytical to build military production.");
  });
});

describe("orbit", () => {
  it("counts berths, and a full orbit refuses another installation with the reason", () => {
    const f = frame(preset("war-slots-full"));
    const h = home(f);
    expect(h.orbital_slots).toEqual({ total: W.WAR.homeSlots, used: 3 });
    const sensor = h.infrastructure!.find((i) => i.kind === "sensor_array")!;
    expect(sensor.orbital).toBe(true);
    expect(sensor.upgrade?.enabled).toBe(false);
    expect(sensor.upgrade?.reason).toMatch(/orbital slot/i);
  });

  it("judges a raid against orbital defence, and its forecast says the cut", () => {
    const sim = preset("war-slots-full");
    const f = frame(sim);
    const raided = f.bodies.find((b) => b.raid)!;
    const r = raided.raid!;
    expect(r.strength).toBe(W.WAR.raidStrength);
    expect(Number.isFinite(r.defence)).toBe(true);
    const p = sim.preview({ type: "raid", target: raided.id });
    if (!p.ok) throw new Error(p.message);
    const fc = forecastOf(p.preview.forecast)!;
    expect(fc.result).toBe(r.strength > r.defence ? "relay_cut" : "repelled_in_orbit");
    expect(fc.cut_ticks).toBe(r.strength > r.defence ? r.cut_ticks : null);
  });
});
