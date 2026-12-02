import { describe, expect, it } from "vitest";
import { zoomPath } from "../map/camera";

describe("zoomPath", () => {
  const c0 = { x: 0, y: 0 };
  const c1 = { x: 5000, y: -1200 };

  it("starts and ends exactly where asked", () => {
    const a = zoomPath(c0, 100, c1, 40, 0);
    const b = zoomPath(c0, 100, c1, 40, 1);
    expect(a.x).toBeCloseTo(0, 6);
    expect(a.y).toBeCloseTo(0, 6);
    expect(a.w).toBeCloseTo(100, 6);
    expect(b.x).toBeCloseTo(5000, 3);
    expect(b.y).toBeCloseTo(-1200, 3);
    expect(b.w).toBeCloseTo(40, 3);
  });

  it("rises out for a far move, so both ends fit in view midway", () => {
    const mid = zoomPath(c0, 100, c1, 100, 0.5);
    expect(mid.w).toBeGreaterThan(1000);
    const d = Math.hypot(c1.x - mid.x, c1.y - mid.y);
    expect(d).toBeLessThan(mid.w);
  });

  it("is a plain zoom when the centre does not move", () => {
    const p = zoomPath(c0, 100, c0, 25, 0.5);
    expect(p.w).toBeCloseTo(50, 6);
    expect(p.x).toBe(0);
  });

  it("moves monotonically towards the target", () => {
    let last = -1;
    for (let i = 0; i <= 20; i++) {
      const p = zoomPath(c0, 80, c1, 30, i / 20);
      const u = Math.hypot(p.x, p.y);
      expect(u).toBeGreaterThanOrEqual(last - 1e-6);
      last = u;
    }
  });
});
