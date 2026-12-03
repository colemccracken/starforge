import { describe, expect, it } from "vitest";
import type { Body, Frame, Level3, Material, MiningOption, Resources } from "../sim/contract";
import { activeMaterial, bestSwitch, materialFix, richestIn, shortOf, yieldRank } from "./mining";
import { yieldsLine } from "./text";

const none: Resources = { common: 0, volatiles: 0, rare: 0 };

function options(active: Material, income: Record<Material, number>): MiningOption[] {
  return (["common", "volatiles", "rare"] as const).map((m) => ({
    material: m,
    income: { ...none, [m]: income[m] },
    active: m === active,
    enabled: true,
    reason: null,
    retool_ticks: m === active ? 0 : 10,
  }));
}

function world(id: number, name: string, yields: Record<Material, Level3>, extra: Partial<Body> = {}): Body {
  return {
    id,
    name,
    owner: null,
    destroyed: false,
    traits: { yields, energy_potential: "medium", build_capacity: "medium", hazard: false, remnant: false },
    mining: null,
    ...extra,
  } as unknown as Body;
}

describe("mining focus", () => {
  it("reads the sim's shortage sentences, and nothing else", () => {
    expect(shortOf("Not enough rare materials (have 6, need 10)")).toBe("rare");
    expect(shortOf("Not enough volatiles (have 0, need 4)")).toBe("volatiles");
    expect(shortOf("Not enough common materials (have 0, need 90)")).toBe("common");
    expect(shortOf("No free orbital slot: 3 of 3 in use.")).toBeNull();
    expect(shortOf(null)).toBeNull();
  });

  it("ranks yields and finds the worked material", () => {
    const b = world(1, "Cinder", { common: "low", volatiles: "medium", rare: "high" }, { owner: "you", mining: options("common", { common: 1, volatiles: 2, rare: 4 }) });
    expect(yieldRank(b, "rare")).toBe(3);
    expect(yieldRank(world(2, "X", { common: "low", volatiles: "low", rare: "low" }, { traits: null }), "rare")).toBe(0);
    expect(activeMaterial(b)).toBe("common");
    expect(activeMaterial(world(3, "Y", { common: "low", volatiles: "low", rare: "low" }))).toBeNull();
  });

  it("names the mine that would bring in the most, and says so beside a refusal", () => {
    const cinder = world(1, "Cinder", { common: "low", volatiles: "medium", rare: "high" }, { owner: "you", mining: options("common", { common: 1, volatiles: 2, rare: 4 }) });
    const helios = world(2, "Helios", { common: "high", volatiles: "medium", rare: "low" }, { owner: "you", mining: options("common", { common: 4, volatiles: 2, rare: 1 }) });
    const f = { bodies: [helios, cinder], income: { common: 5, volatiles: 0, rare: 0 }, exchange: null } as unknown as Frame;
    const sw = bestSwitch(f, "rare");
    expect(sw?.body.name).toBe("Cinder");
    expect(sw?.gain).toBe(4);
    expect(materialFix(f, "rare")).toBe("Switch Cinder's mine to rare: +4/s.");
    // already coming in: nothing to point at
    expect(materialFix(f, "common")).toBeNull();
  });

  it("falls back to the exchange, then to a world that yields it", () => {
    const shoals = world(5, "The Shoals", { common: "low", volatiles: "low", rare: "high" });
    const f = { bodies: [shoals], income: none, exchange: [{ give: "common", get: "rare", enabled: true }] } as unknown as Frame;
    expect(materialFix(f, "rare")).toMatch(/exchange/);
    const g = { ...f, exchange: null } as unknown as Frame;
    expect(materialFix(g, "rare")).toBe("The Shoals yields rare well: claim it and mine there.");
    expect(richestIn(g, "rare").map((b) => b.name)).toEqual(["The Shoals"]);
  });

  it("sums up the three yields in one line", () => {
    expect(yieldsLine({ common: "low", volatiles: "medium", rare: "high" })).toBe("Rich in rare; volatiles workable; common thin.");
    expect(yieldsLine({ common: "high", volatiles: "high", rare: "high" })).toBe("Rich in all three.");
    expect(yieldsLine({ common: "medium", volatiles: "low", rare: "low" })).toBe("Common workable; volatiles and rare thin.");
  });
});
