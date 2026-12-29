import { describe, expect, it } from "vitest";
import { costEntries, fmtAgo, fmtClock, fmtCompact, fmtDuration, fmtEta, fmtInt, fmtPercent, fmtRate, fmtRulesText, fmtSeed, fmtWindow, isFree } from "./format";
import { verdict } from "./text";

describe("numbers", () => {
  it("groups thousands with a thin space and uses a true minus", () => {
    expect(fmtInt(0)).toBe("0");
    expect(fmtInt(1234567)).toBe("1 234 567");
    expect(fmtInt(-42)).toBe("−42");
    expect(fmtInt(12.6)).toBe("13");
  });

  it("signs rates", () => {
    expect(fmtRate(4)).toBe("+4");
    expect(fmtRate(-3)).toBe("−3");
    expect(fmtRate(0)).toBe("±0");
  });

  it("formats seeds with plain spaces", () => {
    expect(fmtSeed(482913)).toBe("482 913");
  });

  it("clamps percentages", () => {
    expect(fmtPercent(0.384)).toBe("38%");
    expect(fmtPercent(1.4)).toBe("100%");
    expect(fmtPercent(-1)).toBe("0%");
  });
});

describe("compact numbers", () => {
  it("stays exact below ten thousand, then shortens without rounding up", () => {
    expect(fmtCompact(9840)).toBe(fmtInt(9840));
    expect(fmtCompact(48250)).toBe("48.2k");
    expect(fmtCompact(99999)).toBe("99.9k");
    expect(fmtCompact(100000)).toBe("100k");
    expect(fmtCompact(312400)).toBe("312k");
    expect(fmtCompact(1234567)).toBe("1.2M");
    expect(fmtCompact(-48250)).toBe("\u221248.2k");
  });

  it("never grows past six characters for a stockpile", () => {
    for (const n of [0, 7, 9999, 10000, 54321, 99999, 100000, 999999, 1000000, 98765432]) {
      expect(fmtCompact(n).length, String(n)).toBeLessThanOrEqual(6);
    }
  });
});

describe("launch windows", () => {
  const d = fmtDuration;
  it("shows the trip alone when now is best", () => {
    expect(fmtWindow(23, null)).toBe(d(23));
  });

  it("shows now and the better launch the sim found", () => {
    expect(fmtWindow(23, { best_ticks: 14, wait_ticks: 120 })).toBe(`${d(23)} now, ${d(14)} in ${d(120)}`);
    expect(fmtWindow(95, { best_ticks: 61, wait_ticks: 24 })).toBe(`${d(95)} now, ${d(61)} in ${d(24)}`);
    expect(d(120)).toMatch(/^2.min$/);
  });
});

describe("time", () => {
  it("shows the game clock as m:ss and h:mm:ss", () => {
    expect(fmtClock(0)).toBe("0:00");
    expect(fmtClock(65)).toBe("1:05");
    expect(fmtClock(3725)).toBe("1:02:05");
    expect(fmtClock(-5)).toBe("0:00");
  });

  it("speaks durations", () => {
    expect(fmtDuration(18)).toBe("18 s");
    expect(fmtDuration(17.2)).toBe("18 s");
    expect(fmtDuration(120)).toBe("2 min");
    expect(fmtDuration(125)).toBe("2 min 05 s");
  });

  it("uses game time for engine descriptions and preserves unrelated numbers", () => {
    expect(fmtRulesText("Orbit 40 against 0. Expected fighting time 65 ticks.")).toBe("Orbit 40 against 0. Expected fighting time 1 min 05 s.");
    expect(fmtRulesText("Recycle in one tick.", 2)).toBe("Recycle in 2 s.");
    expect(fmtRulesText("Gain 12 extra ticks. Ships take 3 fewer ticks.")).toBe("Gain 12 s more. Ships take 3 s less.");
    expect(fmtRulesText("Removes 1 wear each tick.")).toBe("Removes 1 wear each second.");
  });

  it("keeps ETAs compact", () => {
    expect(fmtEta(9.1)).toBe("10s");
    expect(fmtEta(62)).toBe("1:02");
    expect(fmtEta(-3)).toBe("0s");
  });

  it("describes save age", () => {
    expect(fmtAgo(5000)).toBe("just now");
    expect(fmtAgo(3 * 60 * 1000)).toBe("3 min ago");
  });
});

describe("costs", () => {
  it("lists only what is charged, in material order", () => {
    expect(costEntries({ common: 20, volatiles: 0, rare: 3 })).toEqual([
      ["common", 20],
      ["rare", 3],
    ]);
    expect(isFree({ common: 0, volatiles: 0, rare: 0 })).toBe(true);
  });
});

describe("copy", () => {
  it("sums up a surveyed world in one line", () => {
    const base = { yields: { common: "medium", volatiles: "low", rare: "low" }, energy_potential: "high", build_capacity: "medium", hazard: false, remnant: false } as const;
    expect(verdict(base)).toBe("A strong energy site.");
    expect(verdict({ ...base, build_capacity: "high" })).toBe("Strong for energy and datacenters.");
    expect(verdict({ ...base, hazard: true })).toBe("A strong energy site, but hazardous.");
    expect(verdict({ ...base, remnant: true })).toBe("Held by a hostile remnant.");
    expect(verdict({ ...base, energy_potential: "low" })).toBe("An ordinary world.");
    // a world rich in one material says so, by material
    expect(verdict({ ...base, energy_potential: "low", yields: { ...base.yields, rare: "high" } })).toBe("A strong rare mining site.");
  });
});
