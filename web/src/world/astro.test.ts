import { describe, expect, it } from "vitest";
import { apply, bodyToView, latLon, lightVector, northInView, spinAngle, transpose, mul, type Mat3 } from "./astro";

const TAU = Math.PI * 2;

function expectOrthonormal(m: Mat3): void {
  const id = mul(m, transpose(m));
  const want = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  id.forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 9));
}

describe("light", () => {
  it("points from the body towards the star, in view space (y up)", () => {
    const l = lightVector({ x: 100, y: 100 }, { x: 0, y: 100 });
    expect(l[0]).toBeLessThan(-0.9);
    expect(Math.abs(l[1])).toBeLessThan(1e-9);
    expect(l[2]).toBeGreaterThan(0);
    expect(Math.hypot(...l)).toBeCloseTo(1, 9);
    // a star above the body on screen lights it from view-space +y
    const up = lightVector({ x: 0, y: 100 }, { x: 0, y: 0 });
    expect(up[1]).toBeGreaterThan(0.9);
  });

  it("follows the body round its orbit, so the terminator moves", () => {
    const star = { x: 0, y: 0 };
    const a = lightVector({ x: 300, y: 0 }, star);
    const b = lightVector({ x: 0, y: 300 }, star);
    expect(a[0] * b[0] + a[1] * b[1]).toBeCloseTo(0, 6);
  });
});

describe("spin", () => {
  const p = { spinPeriod: 100, spinPhase: 0.5 };

  it("turns once per spin period of sim time", () => {
    expect(spinAngle(p, 0, false)).toBeCloseTo(0.5, 9);
    expect(spinAngle(p, 25, false)).toBeCloseTo(0.5 + TAU / 4, 9);
    expect(spinAngle(p, 100, false)).toBeCloseTo(0.5, 6);
  });

  it("stands still when sim time does (paused), and under reduced motion", () => {
    expect(spinAngle(p, 42.25, false)).toBe(spinAngle(p, 42.25, false));
    expect(spinAngle(p, 0, true)).toBe(spinAngle(p, 999, true));
  });
});

describe("orientation", () => {
  const p = { tilt: 0.2, incline: 0.3 };

  it("is a rotation", () => {
    expectOrthonormal(bodyToView(p, 1.234));
  });

  it("tips the north pole towards the viewer and leans it by the tilt", () => {
    const n = northInView(p);
    expect(n[2]).toBeGreaterThan(0);
    expect(n[0]).toBeGreaterThan(0);
    expect(n[1]).toBeGreaterThan(0.9);
  });

  it("carries the face of the world from left to right as it turns", () => {
    const front = latLon(0, Math.PI / 2); // body +z
    const now = apply(bodyToView({ tilt: 0, incline: 0 }, 0), front);
    const later = apply(bodyToView({ tilt: 0, incline: 0 }, 0.2), front);
    expect(now[2]).toBeCloseTo(1, 9);
    expect(later[0]).toBeGreaterThan(now[0]);
  });

  it("keeps the spin axis fixed while turning", () => {
    const a = apply(bodyToView(p, 0), [0, 1, 0]);
    const b = apply(bodyToView(p, 2.5), [0, 1, 0]);
    a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 9));
  });
});
