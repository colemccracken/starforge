import { describe, expect, it } from "vitest";
import type { Site } from "../sim/contract";
import { angleBetween, groundSites } from "./sites";
import { ARRAY_LEVEL, furnaceGlow, latticeCell, singularLight, singularOf } from "./singular";
import { siteRadius } from "./sites";

const site = (kind: Site["kind"], output_pct: number | null = null): Site => ({ kind, output_pct });

describe("singular sites", () => {
  it("are placed the same way every time, and differ between worlds", () => {
    const p = { seed: 41, cls: "barren" as const, known: true };
    const g = groundSites(p);
    expect(singularOf(p, site("deep_vein"), g)).toEqual(singularOf(p, site("deep_vein"), g));
    const q = { ...p, seed: 42 };
    expect(singularOf(q, site("deep_vein"), groundSites(q))!.dir).not.toEqual(singularOf(p, site("deep_vein"), g)!.dir);
  });

  it("never show on a world the player has not surveyed", () => {
    const p = { seed: 41, cls: "ice" as const, known: false };
    expect(singularOf(p, site("dormant_array"), groundSites(p))).toBeNull();
    // missing (the wasm does not send it yet) and null both mean none
    expect(singularOf({ ...p, known: true }, undefined, [])).toBeNull();
    expect(singularOf({ ...p, known: true }, null, [])).toBeNull();
  });

  it("keep an array or vein clear of the player's other industry", () => {
    for (let seed = 1; seed < 40; seed++) {
      const p = { seed, cls: "habitable" as const, known: true };
      const g = groundSites(p);
      const v = singularOf(p, site("deep_vein"), g)!;
      const nearest = Math.min(...g.map((s) => angleBetween(s.dir, v.dir)));
      expect(nearest).toBeGreaterThan(0.25);
    }
  });

  it("give a gas giant only the furnace (no ground for an array or a vein)", () => {
    const p = { seed: 7, cls: "giant" as const, known: true };
    expect(singularOf(p, site("dormant_array"), [])).toBeNull();
    expect(singularOf(p, site("deep_vein"), [])).toBeNull();
    const f = singularOf(p, site("tidal_furnace", 120), [])!;
    // the band's pole stays near the spin axis, so the band rides near the equator
    expect(f.dir[1]).toBeGreaterThan(Math.cos(0.4));
  });

  it("line the array's lattice up with a level 3 datacenter's grid", () => {
    const n = 3 + 1.5 * ARRAY_LEVEL;
    expect(latticeCell({ cls: "barren" })).toBeCloseTo((2 * siteRadius("datacenter", ARRAY_LEVEL)) / n, 12);
    // ice spreads its datacenters wider, and the lattice with them
    expect(latticeCell({ cls: "ice" })).toBeGreaterThan(latticeCell({ cls: "barren" }));
  });

  it("make the furnace glow follow its output, within bounds", () => {
    expect(furnaceGlow(site("tidal_furnace", 150))).toBeGreaterThan(furnaceGlow(site("tidal_furnace", 100)));
    expect(furnaceGlow(site("tidal_furnace", 100))).toBeGreaterThan(furnaceGlow(site("tidal_furnace", 50)));
    expect(furnaceGlow(site("tidal_furnace", 0))).toBeGreaterThan(0);
    expect(furnaceGlow(site("tidal_furnace", 400))).toBe(1);
    expect(furnaceGlow(site("tidal_furnace", null))).toBe(0.5);
    expect(furnaceGlow(undefined)).toBe(0.5);
  });

  it("keep an array dark until it is held", () => {
    expect(singularLight("dormant_array", null, false)).toEqual({ lit: 0, colour: null });
    expect(singularLight("dormant_array", "rival", false)).toEqual({ lit: 1, colour: "owner" });
    // the player's own datacenter lights the lattice; without one, the array lights itself
    expect(singularLight("dormant_array", "you", true).lit).toBe(0);
    expect(singularLight("dormant_array", "you", false)).toEqual({ lit: 1, colour: "capacity" });
    expect(singularLight("deep_vein", null, false).lit).toBe(0);
    expect(singularLight("deep_vein", "you", false).lit).toBe(1);
  });
});
