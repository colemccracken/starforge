/** The copy's rule numbers come from the engine's `rules`, and say the same thing without a number when there are none. */
import { describe, expect, it } from "vitest";
import { engine } from "../test/engine";
import { ROLE } from "./roles";
import { RulesBook, claimShare, deepVein, lastTier, leftOut, levelCap, pressEffect, recycleRefund, roundSeconds, rulesOnScreen } from "./rules";
import { glossaryText, tierName } from "./text";

const sim = engine();
const full = sim.rules("full");

describe("rules from the engine", () => {
  it("reads each mode's tiers and tech tree", () => {
    expect(full.tiers.map((t) => t.tier)).toEqual([1, 2, 3, 4, 5]);
    expect(sim.rules("opening").tiers.at(-1)!.name).toBe("Analytical");
    expect(full.unlocks.some((u) => u.id === "warship" && u.kind === "unit")).toBe(true);
  });

  it("words the numbers it states", () => {
    const press = full.battle!.stances.find((s) => s.id === "press")!;
    expect(pressEffect(full)).toBe(`deals ${press.fire_percent - 100}% more and takes ${press.exposure_percent - 100}% more`);
    expect(recycleRefund(full)).toBe(full.recycling.refund_percent === 50 ? "half of what it cost" : `${full.recycling.refund_percent}% of what it cost`);
    expect(deepVein(full)).toMatch(/^yields (twice|three times|\d+ times) as much$/);
    expect(claimShare(full, "moon")).toBe("Half the claim cost");
    expect(claimShare(full, "habitable_planet")).toBeNull();
    expect(levelCap(full, "moon")).toBeLessThan(levelCap(full, "habitable_planet")!);
    expect(roundSeconds(full)).toBe(full.battle!.round_ticks * full.tick_seconds);
  });

  it("says what a ruleset leaves out of the full game, and its last tier, from its unlocks", () => {
    // the skirmish opens agents and research at Analytical; only strikes are the full game's
    expect(leftOut(full)).toBeNull();
    expect(leftOut(sim.rules("skirmish"))).toBe("no strikes");
    expect(leftOut({ ...full, strike: null, unlocks: full.unlocks.filter((u) => u.kind !== "agent" && u.kind !== "research") })).toBe("no agents, research or strikes");
    expect(lastTier(sim.rules("skirmish"))).toBe("Strategic");
    expect(leftOut(null)).toBeNull();
    expect(lastTier(null)).toBe("the last tier");
  });

  it("says the same without a number when there are no rules", () => {
    expect(pressEffect(null)).toBe("deals more and takes more");
    expect(recycleRefund(null)).toBe("part of what it cost");
    expect(deepVein(null)).toBe("yields much more");
    expect(roundSeconds(null)).toBeNull();
  });

  it("puts the rules of the game on screen into the glossary, the roles and the tier names", () => {
    rulesOnScreen.value = full;
    try {
      expect(glossaryText("stance")).toContain(pressEffect(full));
      expect(glossaryText("recycle")).toContain(recycleRefund(full));
      expect(ROLE.moon.line).toMatch(/^Half the claim cost, and no family above level \d\./);
      expect(tierName(5)).toBe(full.tiers[4]!.name);
    } finally {
      rulesOnScreen.value = null;
    }
    expect(glossaryText("stance")).toContain("deals more and takes more");
    expect(ROLE.moon.line).toMatch(/^A cheaper claim and fewer levels\./);
  });

  it("asks the engine once per mode, and goes without when it refuses", () => {
    let asked = 0;
    const book = new RulesBook({ rules: (m) => (asked++, sim.rules(m)) });
    book.get("full");
    book.get("full");
    expect(asked).toBe(1);
    const old = new RulesBook({
      rules: () => {
        throw new Error("unknown op");
      },
    });
    expect(old.get("full")).toBeNull();
  });
});

describe("the calculators", () => {
  it("forecasts a battle and a strike by the engine's own kernel", () => {
    const side = { ships: 6, troops: 0, orbital_warfare: 0, stance: "steady" as const };
    const b = sim.forecastBattle({ mode: "full", attacker: side, world: { ...side, lattice: 0, ground_site: 0, cut_off: false } });
    expect(b.ok).toBe(true);
    if (b.ok) {
      // ties go to the defender
      expect(b.forecast.result).toBe("repelled_in_orbit");
      expect(b.forecast.stages[0]!.ticks).toBe(b.forecast.stages[0]!.rounds * full.battle!.round_ticks);
    }
    const s = sim.forecastStrike({ mode: "full", warheads: 4, yield: "destroy", world: { lattice: 1, ground_site: 1, ships: 0, blockaded: false } });
    expect(s.ok).toBe(true);
    if (s.ok) expect(s.forecast.landed + s.forecast.intercepted).toBe(4);
  });
});
