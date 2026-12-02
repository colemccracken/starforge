import { describe, expect, it } from "vitest";
import { LEAD, RemoteClock } from "./clock";

describe("RemoteClock: drawing time between hosted frames", () => {
  it("runs on from the tick a frame brought, at the host's rate", () => {
    const c = new RemoteClock();
    c.observe(100, 4, 0);
    expect(c.read(0)).toBe(100);
    expect(c.read(125)).toBeCloseTo(100.5);
    // a poll of the same tick keeps the moment the tick was first seen
    c.observe(100, 4, 200);
    expect(c.read(200)).toBeCloseTo(100.8);
    c.observe(101, 4, 250);
    expect(c.read(250)).toBeCloseTo(101);
    expect(c.read(375)).toBeCloseTo(101.5);
  });

  it("never runs more than LEAD past the newest tick (a late frame holds it)", () => {
    const c = new RemoteClock();
    c.observe(10, 1, 0);
    expect(c.read(5000)).toBeCloseTo(10 + LEAD);
  });

  it("never steps back while running: a frame behind what is shown holds the clock until it catches up", () => {
    const c = new RemoteClock();
    c.observe(10, 1, 0);
    expect(c.read(1200)).toBeCloseTo(11.2);
    c.observe(11, 1, 1200);
    expect(c.read(1200)).toBeCloseTo(11.2);
    expect(c.read(1300)).toBeCloseTo(11.2);
    expect(c.read(1500)).toBeCloseTo(11.3);
  });

  it("freezes where it is when the host stops the clock, and carries on from there", () => {
    const c = new RemoteClock();
    c.observe(50, 2, 0);
    expect(c.read(200)).toBeCloseTo(50.4);
    c.observe(50, 0, 200);
    expect(c.read(10_000)).toBeCloseTo(50.4);
    c.observe(50, 2, 20_000);
    expect(c.read(20_000)).toBeCloseTo(50.4);
    expect(c.read(20_100)).toBeCloseTo(50.6);
  });

  it("keeps its place across a speed change mid-tick", () => {
    const c = new RemoteClock();
    c.observe(7, 1, 0);
    expect(c.read(500)).toBeCloseTo(7.5);
    c.observe(7, 4, 500);
    expect(c.read(500)).toBeCloseTo(7.5);
    expect(c.read(562.5)).toBeCloseTo(7.75);
  });

  it("starts again for a new session on the same address (a tick far behind)", () => {
    const c = new RemoteClock();
    c.observe(900, 4, 0);
    c.read(100);
    c.observe(0, 0, 200);
    expect(c.read(300)).toBe(0);
  });

  it("jumps forward when a hidden tab comes back many ticks later", () => {
    const c = new RemoteClock();
    c.observe(10, 4, 0);
    c.observe(70, 4, 15_000);
    expect(c.read(15_000)).toBe(70);
  });
});
