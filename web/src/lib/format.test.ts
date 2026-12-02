import { describe, expect, it } from "vitest";
import { costEntries, fmtAgo, fmtClock, fmtDuration, fmtEta, fmtInt, fmtPercent, fmtRate, fmtSeed, isFree } from "./format";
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
    const base = { richness: "low", energy_potential: "high", build_capacity: "medium", hazard: false, remnant: false } as const;
    expect(verdict(base)).toBe("A strong energy site.");
    expect(verdict({ ...base, build_capacity: "high" })).toBe("Strong for energy and datacenters.");
    expect(verdict({ ...base, hazard: true })).toBe("A strong energy site, but hazardous.");
    expect(verdict({ ...base, remnant: true })).toBe("Held by a hostile remnant.");
    expect(verdict({ ...base, energy_potential: "low" })).toBe("An ordinary world.");
  });
});
