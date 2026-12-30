import { describe, expect, it } from "vitest";
import { Projector } from "../map/layout";
import type { Body, Orbit } from "../sim/contract";
import {
  absolutePosition,
  bezier,
  indexBodies,
  orbitalTransfer,
  orbitAngle,
  orbitOffset,
  projectRadial,
  projectRadius,
  rootBody,
  transferControl,
} from "./orbit";

const orbit = (o: Partial<Orbit> = {}): Orbit => ({ parent: null, radius: 100, phase_mdeg: 0, period_ticks: 360, ...o });

function body(id: number, o: Partial<Orbit>): Body {
  return {
    id,
    name: `b${id}`,
    kind: "moon",
    orbit: orbit(o),
    intel: "obscured",
    is_home: false,
    traits: null,
    connected: null,
    output: null,
    infrastructure: null,
    survey: null,
    claim: null,
    owner: null,
    in_sensor_range: false,
    sensor_radius: null,
    site: null,
    relay: null,
    garrison: null,
    pacify: null,
    raid: null,
    assault: null,
    forces: null,
    orbital_slots: null,
    units: null,
    contest: null,
    pacifying_ticks: null,
    destroyed: false,
    arsenal: null,
    strike: null,
    interception: null,
    disconnected: false,
    local_stock: null,
    feeds_rival_compute: null,
    owner_id: null,
    defence: null,
    intel_tick: null,
    last_salvo: null,
    crippled: false,
    mining: null,
    retooling_ticks: null,
  };
}

describe("orbitAngle", () => {
  it("follows the contract formula: phase plus 360000 * t / period, in millidegrees", () => {
    expect(orbitAngle(orbit({ phase_mdeg: 90000 }), 0)).toBeCloseTo(Math.PI / 2);
    // period 360 ticks: one degree per tick
    expect(orbitAngle(orbit(), 45)).toBeCloseTo(Math.PI / 4);
  });

  it("wraps at a full revolution", () => {
    expect(orbitAngle(orbit({ phase_mdeg: 350000 }), 20)).toBeCloseTo((10 * Math.PI) / 180);
    expect(orbitAngle(orbit(), 360)).toBeCloseTo(0);
  });

  it("accepts fractional ticks for smooth motion", () => {
    const a = orbitAngle(orbit(), 10);
    const b = orbitAngle(orbit(), 10.5);
    const c = orbitAngle(orbit(), 11);
    expect(b).toBeGreaterThan(a);
    expect(b).toBeLessThan(c);
    expect(b - a).toBeCloseTo(c - b);
  });

  it("stands still with a zero period instead of dividing by zero", () => {
    expect(orbitAngle(orbit({ period_ticks: 0, phase_mdeg: 1000 }), 999)).toBeCloseTo(Math.PI / 180);
  });
});

describe("positions", () => {
  it("places a body on its radius", () => {
    const p = orbitOffset(orbit({ radius: 250, phase_mdeg: 180000 }), 0);
    expect(p.x).toBeCloseTo(-250);
    expect(p.y).toBeCloseTo(0);
  });

  it("adds a moon's offset to its parent's position", () => {
    const idx = indexBodies([body(1, { radius: 300 }), body(2, { parent: 1, radius: 40, phase_mdeg: 90000 })]);
    const m = absolutePosition(idx, 2, 0);
    expect(m.x).toBeCloseTo(300);
    expect(m.y).toBeCloseTo(40);
    expect(rootBody(idx, 2)?.id).toBe(1);
  });
});

describe("radial projection", () => {
  it("keeps the outer orbit where it is and preserves angle", () => {
    const v = { x: 600, y: 800 }; // r = 1000
    const p = projectRadial(v, 1000, 0.62);
    expect(Math.hypot(p.x, p.y)).toBeCloseTo(1000);
    expect(Math.atan2(p.y, p.x)).toBeCloseTo(Math.atan2(v.y, v.x));
  });

  it("spreads the inner system out", () => {
    expect(projectRadius(150, 1000, 0.62)).toBeGreaterThan(300);
    expect(projectRadius(330, 1000, 0.62)).toBeLessThan(projectRadius(430, 1000, 0.62));
    expect(projectRadial({ x: 0, y: 0 }, 1000, 0.62)).toEqual({ x: 0, y: 0 });
  });
});

describe("transfer arcs", () => {
  it("starts and ends at the endpoints", () => {
    const a = { x: 0, y: 0 };
    const b = { x: 100, y: 0 };
    const c = { x: 50, y: 40 };
    expect(bezier(a, c, b, 0)).toEqual(a);
    expect(bezier(a, c, b, 1)).toEqual(b);
  });

  it("bows away from the star", () => {
    const star = { x: 0, y: 0 };
    const c = transferControl({ x: 100, y: 10 }, { x: 100, y: -10 }, star);
    expect(c.x).toBeGreaterThan(100);
  });
});

describe("orbital transfers", () => {
  it("brakes a crewed ship and keeps accelerating a probe through the flyby", () => {
    const index = indexBodies([body(1, { period_ticks: 0 }), body(2, { radius: 200, period_ticks: 0 })]);
    const crew = orbitalTransfer(index, 1, 2, 0, 20, false);
    const probe = orbitalTransfer(index, 1, 2, 0, 5, true);
    expect([0, 0.2, 0.5, 0.8, 1].map(t => crew(t).x)).toEqual([100, 108, 150, 192, 200]);
    expect(probe(0.5).x).toBe(125);
    expect(probe(1)).toEqual(crew(1));
  });

  const bodies = [body(1, { radius: 300 }), body(2, { parent: 1, radius: 40, period_ticks: 70 })];

  it("inherits the planet's velocity and matches the moon's absolute velocity at arrival", () => {
    const index = indexBodies(bodies);
    const path = orbitalTransfer(index, 1, 2, 30, 50, false);
    const dt = 0.00001;
    for (const [id, tick, p, step] of [[1, 30, 0, dt], [2, 50, 1, -dt]] as const) {
      for (const axis of ["x", "y"] as const) {
        const ship = (path(p + step / 20)[axis] - path(p)[axis]) / step;
        const world = (absolutePosition(index, id, tick + step)[axis] - absolutePosition(index, id, tick)[axis]) / step;
        expect(ship).toBeCloseTo(world, 4);
      }
    }
  });

  it("docks at the moon's displayed position at every zoom", () => {
    const projector = new Projector();
    projector.setBodies(bodies);
    const viewport = { x: 0, y: 0, w: 1200, h: 800 };
    for (const scale of [0.5, 5]) {
      const cam = { scale, fitScale: 0.5, viewport, free: viewport,
        toScreen: (x: number, y: number) => ({ x: scale * x, y: scale * y }) };
      const route = projector.transfer(1, 2, 30, 50, false, cam);
      for (const axis of ["x", "y"] as const) {
        expect(route(0)[axis]).toBeCloseTo(projector.screen(1, 30, cam)[axis]);
        expect(route(1)[axis]).toBeCloseTo(projector.screen(2, 50, cam)[axis]);
      }
    }
  });
});
