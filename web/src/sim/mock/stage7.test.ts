/**
 * Stage 7 in the mock: public salvo results (Body.last_salvo) and the
 * interception refresh they bring, cripple damage that lasts until repaired
 * (Body.crippled), the numbers and craft on strike events, overdrive's
 * preview (delta, would_unstall), no incidents inside a siege, the engine's
 * sentences, and Match.strikes.
 */
import { describe, expect, it } from "vitest";
import type { Body, Frame, InfraKind } from "../contract";
import { isStrikeForecast } from "../../lib/war";
import { MockSim, type MockState } from "./mock";
import { PRESET_SEED, applyPreset } from "./presets";
import { checkFrame } from "./frameCheck";
import * as E from "./escalation";

type MBody = MockState["bodies"][number];

const frame = (sim: MockSim): Frame => sim.frame(0);
const body = (f: Frame, id: number): Body => f.bodies.find((b) => b.id === id)!;
const raw = (sim: MockSim, id: number): MBody => sim.debugState.bodies.find((b) => b.id === id)!;
const preset = (name: string, play = true) => {
  const sim = new MockSim();
  const res = applyPreset(sim, name, PRESET_SEED);
  if (play && res.after) sim.step(res.after);
  return { sim, res };
};
const copyOf = (sim: MockSim): MockSim => {
  const c = new MockSim();
  c.load(sim.save());
  return c;
};
const working = (b: MBody, kind: InfraKind): number => {
  const f = b.infra.find((x) => x.kind === kind);
  return f && f.level > 0 && f.condition !== "offline" ? f.level : 0;
};
/** What one salvo loses at this world right now, from the state (no blockade or pacification in these tests). */
const interceptionNow = (b: MBody): number =>
  E.interception({ lattice: working(b, "defense_lattice"), ground: working(b, "ground_defense_site"), ships: b.forces?.ships ?? 0, blockaded: false });
const aRival = (sim: MockSim): MBody => sim.debugState.bodies.find((b) => b.owner === "rival" && !b.destroyed)!;
const RICH = { common: 50000, volatiles: 50000, rare: 50000 };

describe("Match.strikes", () => {
  it("is false in the opening and the skirmish, with no interception anywhere; true in the full match", () => {
    for (const mode of ["opening", "skirmish", "full"] as const) {
      const sim = new MockSim(9, mode);
      sim.step(5);
      const f = frame(sim);
      expect(f.match.strikes, mode).toBe(mode === "full");
      for (const b of f.bodies) {
        if (mode !== "full") {
          expect(b.interception, `${mode} ${b.name}`).toBeNull();
          expect(b.last_salvo).toBeNull();
          expect(b.arsenal).toBeNull();
          expect(b.strike).toBeNull();
        }
        expect(b.crippled).toBe(false);
      }
      if (mode === "full") expect(f.bodies.find((b) => b.is_home)!.interception).not.toBeNull();
    }
  });

  it("a skirmish preset with forces and defences still shows no interception", () => {
    const { sim } = preset("war-besieged");
    const f = frame(sim);
    expect(f.match.strikes).toBe(false);
    expect(f.bodies.every((b) => b.interception === null)).toBe(true);
    checkFrame(f, "war-besieged");
  });
});

describe("last_salvo: public, on the world it reached", () => {
  it("esc-intercepted: the stopped salvo stays on your capital", () => {
    const { sim } = preset("esc-intercepted");
    const f = frame(sim);
    const home = f.bodies.find((b) => b.is_home)!;
    const e = f.events.find((x) => x.kind === "strike_intercepted")!;
    expect(home.last_salvo).toEqual({ tick: e.tick, by_id: 2, yield: "cripple", launched: 2, intercepted: 2, landed: 0, result: "stopped" });
  });

  it("esc-crippled and esc-destroyed: the result names what it did", () => {
    const c = preset("esc-crippled");
    const colony = body(frame(c.sim), c.res.select!);
    expect(colony.last_salvo).toMatchObject({ by_id: 2, result: "crippled", launched: 2, landed: 2, intercepted: 0 });
    expect(colony.crippled).toBe(true);
    const d = preset("esc-destroyed");
    const dead = body(frame(d.sim), d.res.select!);
    expect(dead.last_salvo).toMatchObject({ by_id: 1, yield: "destroy", result: "destroyed", launched: 4 });
    expect(dead.last_salvo!.landed).toBeGreaterThanOrEqual(2);
    expect(dead.crippled).toBe(false);
    // esc-dead: a world destroyed long ago keeps its result
    const old = preset("esc-dead");
    const f = frame(old.sim);
    expect(body(f, old.res.select!).last_salvo).toMatchObject({ by_id: 1, result: "destroyed" });
    expect(body(f, old.res.select!).last_salvo!.tick).toBeLessThan(f.tick);
  });

  it("a third party's salvo between two opponents is public: the viewer sees its result and what it met", () => {
    const sim = new MockSim(7, "full", ["easy", "standard", "aggressor"]);
    sim.step(2);
    const st = sim.debugState;
    const from = st.bodies.find((b) => b.home_of === 2)!;
    const to = st.bodies.find((b) => b.home_of === 3)!;
    expect(sim.debugSalvo(2, from.id, to.id, 1, "cripple", 2)).not.toBeNull();
    sim.step(2);
    const f = frame(sim);
    const b = body(f, to.id);
    expect(b.in_sensor_range).toBe(false);
    expect(b.last_salvo).toMatchObject({ tick: f.tick, by_id: 2, yield: "cripple", launched: 1 });
    expect(b.last_salvo!.intercepted + b.last_salvo!.landed).toBe(1);
    expect(b.interception).toBe(b.last_salvo!.intercepted);
    expect(b.intel_tick).toBe(f.tick);
    const arrival = f.events.find((e) => e.body === to.id && (e.kind === "strike_landed" || e.kind === "strike_intercepted"))!;
    expect(arrival.actor_id).toBe(2);
    expect(arrival.target_id).toBe(3);
    checkFrame(f, "third-party salvo", "full");
  });

  it("a salvo at a world that changed hands disarms: no hits, no interceptions", () => {
    const { sim, res } = preset("esc-compose");
    const target = res.strike!.target!;
    const t = sim.debugSalvo("you", res.strike!.origin!, target, 3, "cripple", 2)!;
    sim.debugGive(target, "you");
    sim.step(2);
    const f = frame(sim);
    expect(body(f, target).last_salvo).toMatchObject({ by_id: 1, launched: 3, intercepted: 0, landed: 0, result: "disarmed" });
    expect(body(f, target).crippled).toBe(false);
    const e = f.events.find((x) => x.kind === "strike_disarmed")!;
    expect(e.transit).toBe(t.id);
    expect(e.strike).toEqual({ yield: "cripple", launched: 3, intercepted: 0, landed: 0 });
    expect(e.text).toBe(`${body(f, target).name}. ${E.DISARMED_EVENT}`);
  });

  it("survives a save; an older save without it reads null", () => {
    const { sim, res } = preset("esc-crippled");
    const before = body(frame(sim), res.select!);
    const again = copyOf(sim);
    expect(body(frame(again), res.select!).last_salvo).toEqual(before.last_salvo);
    expect(body(frame(again), res.select!).crippled).toBe(true);
    const snap = JSON.parse(sim.save()) as MockState;
    for (const b of snap.bodies) {
      delete b.impact;
      delete b.crippled;
      if (b.seen) delete b.seen.crippled;
    }
    for (const e of snap.events) delete e.strike;
    const old = new MockSim();
    old.load(JSON.stringify(snap));
    const f = frame(old);
    expect(f.bodies.every((b) => b.last_salvo === null && !b.crippled)).toBe(true);
    expect(f.events.every((e) => e.strike === null)).toBe(true);
  });
});

describe("a salvo's arrival refreshes everyone's knowledge of the interception there", () => {
  it("a failed salvo teaches the attacker what it met, and only that, dated at its arrival", () => {
    const { sim, res } = preset("esc-compose-stale");
    const far = res.strike!.target!;
    const origin = res.strike!.origin!;
    // the colony is stronger than the old survey says: six warships stop three
    sim.debugForces(far, { ships: 6, troops: 2 });
    let f = frame(sim);
    let b = body(f, far);
    expect(b.in_sensor_range).toBe(false);
    expect(b.interception).toBe(1);
    expect(b.intel_tick).toBeLessThan(f.tick);
    const { forces, defence } = b;
    const met = interceptionNow(raw(sim, far));
    expect(met).toBeGreaterThan(2);
    sim.debugSalvo("you", origin, far, 2, "cripple", 2);
    sim.step(2);
    f = frame(sim);
    b = body(f, far);
    expect(b.in_sensor_range).toBe(false);
    expect(b.last_salvo).toEqual({ tick: f.tick, by_id: 1, yield: "cripple", launched: 2, intercepted: 2, landed: 0, result: "stopped" });
    expect(b.interception, "what the salvo met").toBe(met);
    expect(b.intel_tick, "as of its arrival").toBe(f.tick);
    expect(b.forces, "the other defences keep their date").toEqual(forces);
    expect(b.defence).toEqual(defence);
    // the strike options and the forecast read the refreshed number, fresh this tick
    const opt = b.strike!.cripple;
    expect(opt.warheads_needed).toBe(met + 1);
    expect(opt.stale).toBe(false);
    const pv = sim.preview({ type: "launch_strike", origin, target: far, warheads: 1, yield: "cripple" });
    if (!pv.ok || !isStrikeForecast(pv.preview.forecast)) throw new Error("no strike forecast");
    expect(pv.preview.forecast).toMatchObject({ launched: 1, intercepted: 1, landing: 0, effect: E.STOPPED_LINE, stale: false });
    // a tick later it is one tick old
    sim.step(1);
    b = body(frame(sim), far);
    expect(b.intel_tick).toBe(f.tick);
    expect(b.interception).toBe(met);
    expect(b.strike!.cripple.stale).toBe(true);
  });

  it("a newer sighting replaces it", () => {
    const { sim, res } = preset("esc-compose-stale");
    const far = res.strike!.target!;
    sim.debugForces(far, { ships: 6, troops: 2 });
    sim.debugSalvo("you", res.strike!.origin!, far, 2, "cripple", 2);
    sim.step(2);
    sim.debugForces(far, { ships: 0, troops: 2 });
    sim.step(1);
    sim.debugSee(far);
    const b = body(frame(sim), far);
    expect(b.interception).toBe(interceptionNow(raw(sim, far)));
    expect(b.intel_tick).toBe(frame(sim).tick);
    expect(b.last_salvo?.result).toBe("stopped");
  });
});

describe("crippled", () => {
  it("lasts until the last family the cripple knocked offline is repaired", () => {
    const { sim, res } = preset("esc-crippled", false);
    const colony = res.select!;
    sim.command({ type: "retire_agent", agent: "maintenance_overseer" });
    // offline before the strike: not cripple damage
    sim.setCondition(colony, "mining_site", "offline");
    expect(body(frame(sim), colony).crippled).toBe(false);
    sim.step(res.after!);
    let b = body(frame(sim), colony);
    expect(b.crippled).toBe(true);
    const hurt = b.infrastructure!.filter((i) => i.level > 0 && i.kind !== "relay_uplink" && i.kind !== "mining_site").map((i) => i.kind);
    expect(hurt.length).toBeGreaterThan(1);
    expect(raw(sim, colony).crippled?.slice().sort()).toEqual(hurt.slice().sort());
    sim.grant(RICH);
    const repair = (kinds: InfraKind[]) => {
      for (const infra of kinds) expect(sim.command({ type: "repair", body: colony, infra }).ok, infra).toBe(true);
      sim.runUntil(() => kinds.every((k) => !raw(sim, colony).infra.find((x) => x.kind === k)!.project), 400);
    };
    repair(hurt.slice(0, -1));
    b = body(frame(sim), colony);
    expect(b.infrastructure!.find((i) => i.kind === hurt[0])!.condition).toBe("operational");
    expect(b.crippled, "one family still down").toBe(true);
    repair(hurt.slice(-1));
    b = body(frame(sim), colony);
    expect(b.crippled).toBe(false);
    expect(b.infrastructure!.find((i) => i.kind === "mining_site")!.condition, "offline, but not from the strike").toBe("offline");
    expect(b.last_salvo?.result, "the result stays").toBe("crippled");
  });

  it("others know it while in view or as last seen", () => {
    const { sim, res } = preset("esc-compose-stale");
    const far = res.strike!.target!;
    sim.debugSalvo("you", res.strike!.origin!, far, 6, "cripple", 2);
    sim.step(2);
    let b = body(frame(sim), far);
    expect(b.in_sensor_range).toBe(false);
    expect(b.last_salvo?.result).toBe("crippled");
    expect(raw(sim, far).crippled?.length).toBeGreaterThan(0);
    expect(b.crippled, "not seen since").toBe(false);
    sim.debugSee(far);
    sim.step(1);
    b = body(frame(sim), far);
    expect(b.in_sensor_range).toBe(false);
    expect(b.crippled, "as last surveyed").toBe(true);
  });
});

describe("strike events carry the salvo's craft and numbers", () => {
  it("your launch and its arrival", () => {
    const { sim, res } = preset("esc-compose");
    const s = res.strike!;
    const opt = body(frame(sim), s.target!).strike!.cripple;
    expect(sim.command({ type: "launch_strike", origin: opt.origin, target: s.target!, warheads: opt.warheads_needed, yield: "cripple" }).ok).toBe(true);
    let f = frame(sim);
    const salvo = f.transits.find((t) => t.kind === "strike" && t.owner === "you")!;
    const launch = f.events.find((e) => e.kind === "strike_launched")!;
    expect(launch.transit).toBe(salvo.id);
    expect(launch.strike).toEqual({ yield: "cripple", launched: opt.warheads_needed, intercepted: null, landed: null });
    sim.runUntil(() => !sim.debugState.transits.some((t) => t.id === salvo.id), 400);
    f = frame(sim);
    const result = body(f, s.target!).last_salvo!;
    const arrivals = f.events.filter((e) => e.transit === salvo.id && e.kind !== "strike_launched");
    expect(arrivals.length).toBeGreaterThan(0);
    for (const e of arrivals) {
      expect(e.strike, e.kind).toEqual({ yield: "cripple", launched: result.launched, intercepted: result.intercepted, landed: result.landed });
    }
    if (result.result === "crippled") expect(arrivals.map((e) => e.kind)).toEqual(["strike_landed", "world_crippled"]);
    else expect(arrivals.map((e) => e.kind)).toEqual(["strike_intercepted"]);
    checkFrame(f, "after the salvo", "full");
  });

  it("an opponent's launch, public, and the cripple it brings", () => {
    const sim = new MockSim(11, "full", ["standard"]);
    sim.debugRivalTier(3);
    sim.debugRivalWarheads(4);
    sim.runUntil(() => sim.debugState.events.some((e) => e.kind === "rival_strike_launched"), 60);
    let f = frame(sim);
    const launch = f.events.find((e) => e.kind === "rival_strike_launched")!;
    const salvo = f.transits.find((t) => t.kind === "strike" && t.owner === "rival")!;
    expect(launch.transit).toBe(salvo.id);
    expect(launch.strike).toEqual({ yield: "cripple", launched: salvo.strike!.warheads, intercepted: null, landed: null });
    sim.runUntil(() => !sim.debugState.transits.some((t) => t.id === salvo.id), 400);
    f = frame(sim);
    const hit = f.events.filter((e) => e.transit === salvo.id && e.kind !== "rival_strike_launched");
    expect(hit.map((e) => e.kind)).toEqual(["strike_landed", "world_crippled"]);
    for (const e of hit) expect(e.strike).toMatchObject({ yield: "cripple", launched: salvo.strike!.warheads, landed: 1 });
    const target = body(f, salvo.destination);
    expect(target.owner).toBe("you");
    expect(target.crippled).toBe(true);
    expect(target.last_salvo).toMatchObject({ by_id: 2, result: "crippled", landed: 1 });
    // other events carry no salvo
    expect(f.events.filter((e) => e.strike).every((e) => e.transit === salvo.id)).toBe(true);
  });

  it("a destroyed capital: the world's event has the numbers, the capital's loss does not", () => {
    const { sim } = preset("esc-arsenal");
    const capital = sim.debugState.bodies.find((b) => b.home_of === 2)!;
    sim.debugDestroy(capital.id, "you");
    const f = frame(sim);
    const destroyed = f.events.find((e) => e.kind === "world_destroyed")!;
    const lost = f.events.find((e) => e.kind === "capital_lost")!;
    expect(destroyed.text).toBe(`${capital.name}. ${E.DESTROYED_EVENT}`);
    expect(destroyed.strike).toMatchObject({ yield: "destroy", landed: 2 });
    expect(destroyed.transit).not.toBeNull();
    expect(lost.text).toBe(`${capital.name}. ${E.CAPITAL_DESTROYED_EVENT}`);
    expect(lost.strike).toBeNull();
    checkFrame(f, "capital destroyed", "full");
  });
});

describe("overdrive: the preview of switching", () => {
  it("delta is what switching does to the gauges, both ways; zero while cut off; null where it cannot switch", () => {
    const { sim } = preset("fr-overdrive");
    const f = frame(sim);
    const mine = f.bodies.filter((b) => b.overdrive?.enabled);
    expect(mine.some((b) => b.overdrive!.on) && mine.some((b) => !b.overdrive!.on)).toBe(true);
    for (const b of mine) {
      const o = b.overdrive!;
      const copy = copyOf(sim);
      expect(copy.command({ type: "set_overdrive", body: b.id, on: !o.on }).ok).toBe(true);
      const after = frame(copy).compute;
      expect(o.delta, b.name).toEqual({
        energy: after.energy - f.compute.energy,
        capacity: after.capacity - f.compute.capacity,
        throughput: after.throughput - f.compute.throughput,
      });
      if (o.on) expect(o.delta!.energy + o.delta!.capacity).toBeLessThan(0);
      else expect(o.delta!.energy + o.delta!.capacity).toBeGreaterThan(0);
    }
    const cut = preset("fr-cutoff");
    const colony = body(frame(cut.sim), cut.res.select!);
    expect(colony.disconnected).toBe(true);
    if (colony.overdrive!.enabled) expect(colony.overdrive!.delta).toEqual({ energy: 0, capacity: 0, throughput: 0 });
    const wreck = preset("esc-crippled");
    const o = body(frame(wreck.sim), wreck.res.select!).overdrive!;
    expect(o).toMatchObject({ on: false, enabled: false, reason: E.TEXT.overdriveNothing, delta: null, would_unstall: false });
  });

  /** For every world where overdrive could be switched on: would_unstall says exactly whether doing so lets the stalled work go on. */
  const checkUnstall = (sim: MockSim, label: string): number => {
    const f = frame(sim);
    const stuck = (g: Frame) => ({ run: !!g.training?.stalled, research: !!g.research?.active?.paused });
    const before = stuck(f);
    let yes = 0;
    for (const b of f.bodies) {
      const o = b.overdrive;
      if (!o || o.on || !o.enabled) continue;
      const copy = copyOf(sim);
      copy.command({ type: "set_overdrive", body: b.id, on: true });
      const after = stuck(frame(copy));
      const resumed = (before.run && !after.run) || (before.research && !after.research);
      expect(o.would_unstall, `${label} · ${b.name}`).toBe(resumed);
      if (o.would_unstall) yes++;
    }
    return yes;
  };

  it("mind-paused: switching on at a world closes the research shortfall", () => {
    const { sim } = preset("mind-paused");
    expect(frame(sim).research!.active!.paused).toBe(true);
    expect(checkUnstall(sim, "mind-paused")).toBeGreaterThan(0);
    const b = frame(sim).bodies.find((x) => x.overdrive?.would_unstall)!;
    sim.command({ type: "set_overdrive", body: b.id, on: true });
    const f = frame(sim);
    expect(f.research!.active!.paused).toBe(false);
    expect(body(f, b.id).overdrive!.would_unstall, "nothing left to unstall, and it is on").toBe(false);
  });

  it("a training run stalled for throughput: true only where the boost is enough", () => {
    const { sim } = preset("fr-overdrive");
    for (const b of frame(sim).bodies) if (b.overdrive?.on) sim.command({ type: "set_overdrive", body: b.id, on: false });
    const f = frame(sim);
    // the world whose overdrive adds the most throughput keeps its datacenter; others go offline until the run stalls
    const best = f.bodies.filter((b) => b.overdrive?.enabled).sort((a, b) => b.overdrive!.delta!.throughput - a.overdrive!.delta!.throughput)[0]!;
    for (const b of f.bodies) {
      if (frame(sim).training!.stalled) break;
      if (b.id === best.id || b.owner !== "you" || !b.infrastructure!.some((i) => i.kind === "datacenter" && i.level > 0)) continue;
      sim.setCondition(b.id, "datacenter", "offline");
    }
    const g = frame(sim);
    expect(g.training!.stalled).toBe(true);
    expect(g.training!.interruption).toBe("Available compute is below the run requirement.");
    expect(checkUnstall(sim, "training stalled")).toBeGreaterThan(0);
    expect(g.bodies.some((b) => b.overdrive?.enabled && !b.overdrive.on && !b.overdrive.would_unstall), "and false where it is not").toBe(true);
    expect(body(g, best.id).overdrive!.would_unstall).toBe(true);
  });

  it("false when nothing is stalled, or when the stall is not about throughput", () => {
    for (const name of ["fr-overdrive", "mind-contest", "sk-relay-cut", "full-interrupted"]) {
      const { sim } = preset(name);
      checkUnstall(sim, name);
    }
    const { sim } = preset("fr-overdrive");
    expect(frame(sim).bodies.every((b) => !b.overdrive?.would_unstall)).toBe(true);
  });
});

describe("incidents and sieges", () => {
  it("a blockade answers an open incident by free continuation, with no cascade", () => {
    const { sim } = preset("fr-incident");
    const inc = frame(sim).incidents[0]!;
    sim.debugState.esc!.incidents[0]!.cascade = true; // continuing would have gone wrong
    const control = copyOf(sim);
    control.debugState.esc!.incidents = [];
    const attacker = aRival(sim);
    for (const s of [sim, control]) {
      s.debugFleet(attacker.id, inc.body, { ships: 40, troops: 0 }, 1, "rival");
      s.step(1);
    }
    const f = frame(sim);
    const b = body(f, inc.body);
    expect(b.contest?.stage).toBe("blockade");
    expect(f.incidents).toEqual([]);
    const e = f.events.find((x) => x.kind === "incident_defaulted")!;
    expect(e.tick).toBe(f.tick);
    expect(e.text).toBe(`${b.name}. ${E.INCIDENT_TEXT.blockade}`);
    expect(e.duration_ticks).toBeUndefined();
    const row = b.infrastructure!.find((i) => i.kind === inc.infra)!;
    expect(row.outage_ticks, "no cascade").toBeNull();
    expect(row.condition).not.toBe("offline");
    // nothing paid: the same stock as a world that had no incident
    const g = frame(control);
    expect(f.stockpiles).toEqual(g.stockpiles);
    expect(b.local_stock).toEqual(body(g, inc.body).local_stock);
    checkFrame(f, "blockaded incident", "full");
  });

  it("a siege staged by a preset does the same", () => {
    const { sim } = preset("fr-incident");
    const inc = frame(sim).incidents[0]!;
    sim.debugContest(inc.body, "rival", "hold", { ships: 2, troops: 3 }, 30);
    const f = frame(sim);
    expect(f.incidents).toEqual([]);
    expect(f.events.filter((e) => e.kind === "incident_defaulted").length).toBe(1);
  });

  it("no incident opens on a besieged world; the same world unbesieged has them", () => {
    const run = (siege: boolean) => {
      const { sim } = preset("fr-overdrive");
      const forge = frame(sim).bodies.find((b) => b.overdrive?.on && !b.is_home)!;
      sim.command({ type: "retire_agent", agent: "maintenance_overseer" });
      if (siege) sim.debugContest(forge.id, "rival", "blockade", { ships: 3, troops: 0 });
      sim.debugQuietRival(4000);
      sim.debugHoldFire(4000);
      sim.debugState.esc!.quiet_until = 0;
      const opened: number[] = [];
      for (let i = 0; i < 1600; i++) {
        sim.step(1);
        // answer each at once so the next check can open another
        for (const x of [...sim.debugState.esc!.incidents]) {
          opened.push(x.body);
          sim.command({ type: "respond_incident", incident: x.id, response: "continue" });
        }
      }
      if (siege) expect(raw(sim, forge.id).contest, "the siege held").toBeTruthy();
      return { forge: forge.id, opened };
    };
    const open = run(false);
    expect(open.opened, "the forge fails when not besieged").toContain(open.forge);
    const shut = run(true);
    expect(shut.opened).not.toContain(shut.forge);
  });
});

describe("the engine's sentences", () => {
  it("the constants", () => {
    expect(E.agentNote("shutdown")).toBe("The Maintenance Overseer will order a shutdown automatically.");
    expect(E.agentNote("continue")).toBe("The Maintenance Overseer will continue operation automatically.");
    expect(E.STOPPED_LINE).toBe("All warheads will be intercepted.");
    expect(E.INCIDENT_TEXT.outage).toBe("The installation will return to service after the shutdown.");
    expect(E.CRIPPLED_EVENT).toBe("Every installation except the relay went offline. Half the stationed forces survived.");
    expect(E.DESTROYED_EVENT).toBe("The world and all forces there were destroyed.");
    expect(E.interceptedEvent(1)).toBe("Defences stopped the warhead.");
    expect(E.interceptedEvent(3)).toBe("Defences stopped all 3 warheads.");
    expect(E.landedEvent(1, 2)).toBe("1 intercepted, 2 penetrated.");
  });

  it("a single warhead stopped, in an event", () => {
    const { sim } = preset("esc-arsenal");
    const home = sim.debugState.bodies.find((b) => b.is_home)!;
    expect(interceptionNow(home)).toBeGreaterThan(0);
    sim.debugSalvo("rival", aRival(sim).id, home.id, 1, "cripple", 2);
    sim.step(2);
    const e = frame(sim).events.find((x) => x.kind === "strike_intercepted")!;
    expect(e.text).toBe(`${home.name}. Defences stopped the warhead.`);
    expect(e.strike).toEqual({ yield: "cripple", launched: 1, intercepted: 1, landed: 0 });
  });

  it("crippled and destroyed worlds, in events", () => {
    const c = preset("esc-crippled");
    const cf = frame(c.sim);
    expect(cf.events.find((e) => e.kind === "world_crippled")!.text).toBe(
      `${body(cf, c.res.select!).name}. Every installation except the relay went offline. Half the stationed forces survived.`,
    );
    const d = preset("esc-destroyed");
    const df = frame(d.sim);
    expect(df.events.find((e) => e.kind === "world_destroyed")!.text).toBe(`${body(df, d.res.select!).name}. The world and all forces there were destroyed.`);
  });

  it("the forecast when every warhead is stopped", () => {
    const { sim, res } = preset("esc-compose-stopped");
    const s = res.strike!;
    const pv = sim.preview({ type: "launch_strike", origin: s.origin!, target: s.target!, warheads: 1, yield: "cripple" });
    if (!pv.ok || !isStrikeForecast(pv.preview.forecast)) throw new Error("no strike forecast");
    expect(pv.preview.forecast.effect).toBe("All warheads will be intercepted.");
  });

  it("the Overseer's note, affordable and not", () => {
    const { sim } = preset("fr-incident-agent");
    expect(frame(sim).incidents[0]!.agent_note).toBe("The Maintenance Overseer will order a shutdown automatically.");
    sim.debugState.stockpiles = { common: 0, volatiles: 0, rare: 0 };
    expect(frame(sim).incidents[0]!.agent_note).toBe("The Maintenance Overseer will continue operation automatically.");
  });

  it("a controlled shutdown", () => {
    const { sim } = preset("fr-incident");
    const inc = frame(sim).incidents[0]!;
    expect(sim.command({ type: "respond_incident", incident: inc.id, response: "shutdown" }).ok).toBe(true);
    const f = frame(sim);
    expect(f.events.find((e) => e.kind === "incident_resolved")!.text).toBe(`${body(f, inc.body).name}. The installation will return to service after the shutdown.`);
  });
});
