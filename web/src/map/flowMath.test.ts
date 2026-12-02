import { describe, expect, it } from "vitest";
import { MockSim } from "../sim/mock/mock";
import { durationMs, homeActivity, idleShare, linkDensity, networkProfile, pulseTrain } from "./flowMath";

describe("relay traffic", () => {
  it("uses the same clock for source and minified CSS durations", () => {
    expect(durationMs(" 3200ms ")).toBe(3200);
    expect(durationMs("3.2s")).toBe(3200);
  });

  it("counts connected colonies and scales to their strongest hue", () => {
    const home = new MockSim(42).frame(0).bodies.find(b => b.is_home)!;
    const colony = { ...home, is_home: false, output: { ...home.output!, energy: 240, capacity: 120 } };
    const profile = networkProfile([home, colony, { ...colony, connected: false, output: { ...colony.output, energy: 1000 } }]);
    expect(profile).toEqual({ maxPerHue: 3, peak: 240 });
    expect(linkDensity(240, 200, 48, profile)).toBe(3);
    expect(linkDensity(120, 200, 48, profile)).toBe(1.5);
    expect(linkDensity(0, 200, 48, profile)).toBe(0);
    expect(linkDensity(120, 0, 48, profile)).toBe(0);
  });

  it("keeps moon links sparse and bounds the opening's combined arc count", () => {
    const home = new MockSim(42).frame(0).bodies.find(b => b.is_home)!;
    const colony = { ...home, is_home: false, output: { ...home.output!, energy: 120, capacity: 120 } };
    expect(linkDensity(40, 20, 48, networkProfile([home]))).toBe(1);
    for (let links = 1; links <= 16; links++) {
      const profile = networkProfile(Array.from({ length: links }, () => colony));
      expect(linkDensity(120, 20, 48, profile)).toBe(1);
      const density = linkDensity(120, 600, 48, profile);
      for (const reduced of [false, true]) {
        const long = pulseTrain(density, 11.3, 0.1, 0.25, reduced);
        const short = pulseTrain(density, 11.3, 0.6, 0, reduced);
        // One halo and up to three inward training dots. Carriers are straight dashes.
        expect((long.length + short.length) * links + 4).toBeLessThanOrEqual(52);
      }
    }
  });

  it("uses only the surplus side, with a defined result for zero output", () => {
    expect(idleShare(80, 40)).toBe(0.5);
    expect(idleShare(40, 40)).toBe(0);
    expect(idleShare(40, 0)).toBe(1);
    expect(idleShare(0, 0)).toBe(0);
  });

  it("advances from colony to home in one traverse and varies launch rate independently", () => {
    expect(pulseTrain(0, 0, 0, 0, false)).toEqual([]);
    for (const density of [0.5, 1, 2, 3]) {
      for (const t of [0, 0.25, 0.5, 0.99]) {
        const dot = pulseTrain(density, t, 0, 0, false).find(p => p.serial === 0)!;
        expect(dot.phase).toBeCloseTo(t, 12);
        expect(dot.hollow).toBe(false);
      }
      expect(pulseTrain(density, 1, 0, 0, false).some(p => p.serial === 0)).toBe(false);
    }
    expect(pulseTrain(0.5, 1.5, 0, 0, false)).toHaveLength(0);
    expect(pulseTrain(0.5, 2, 0, 0, false)).toHaveLength(1);
  });

  it("allocates the idle fraction across launches, fading only hollow dots before home", () => {
    for (const share of [0, 0.07, 0.25, 0.5, 1]) {
      const dots = Array.from({ length: 100 }, (_, serial) => pulseTrain(1, serial, 0, share, false)[0]!);
      expect(dots.filter(p => p.hollow)).toHaveLength(Math.round(100 * share));
    }
    expect(pulseTrain(1, 0.7, 0, 1, false)[0]!.opacity).toBeLessThan(pulseTrain(1, 0.5, 0, 1, false)[0]!.opacity);
    expect(pulseTrain(1, 0.79, 0, 1, false)).toHaveLength(0);
    expect(pulseTrain(1, 0.99, 0, 0, false)[0]).toMatchObject({ hollow: false, opacity: 0.95 });
  });

  it("retains both useful and idle shares as fixed marks even on a weak link", () => {
    const marks = pulseTrain(0.25, 0, 0.1, 0.1, true);
    expect(marks.map(p => p.hollow)).toEqual([true, false]);
    expect(pulseTrain(0.25, 9000, 0.1, 0.1, true)).toEqual(marks);
    expect(pulseTrain(1, 1, 0, 1, true).every(p => p.hollow)).toBe(true);
    expect(pulseTrain(0, 1, 0, 0, true)).toHaveLength(0);
  });

  it("scales the halo and training independently and stops the stream in a stall", () => {
    const low = homeActivity(40, 0, false, 0, false);
    const high = homeActivity(80, 60, false, 0.3, false);
    expect(high.strength).toBeGreaterThan(low.strength);
    expect(high.wave).toBeGreaterThan(low.wave);
    expect(low.trainingDensity).toBe(0);
    expect(high.trainingDensity).toBe(1.5);
    expect(homeActivity(80, 120, false, 0, false).trainingDensity).toBe(3);
    const largeRun = homeActivity(400, 300, false, 0, false);
    expect(largeRun.trainingDensity).toBe(3);
    expect(largeRun.trainingTempo * largeRun.trainingDensity).toBe(7.5);
    expect(homeActivity(80, 60, true, 100, false)).toEqual({ ...high, trainingDensity: 0, wave: 0.5 });
    expect(homeActivity(80, 60, false, 0, true)).toEqual(homeActivity(80, 60, false, 200, true));
  });
});
