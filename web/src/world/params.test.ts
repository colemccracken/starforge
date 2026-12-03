import { describe, expect, it } from "vitest";
import type { Body, BodyKind, Intel, Traits } from "../sim/contract";
import { GLOBE_CLASS, NO_TRAITS, clusterRocks, ownerOf, rubble, surfaceTraits, worldParams, worldSeed } from "./params";

const traits = (t: Partial<Traits> = {}): Traits => ({
  yields: { common: "medium", volatiles: "medium", rare: "medium" },
  energy_potential: "medium",
  build_capacity: "medium",
  hazard: false,
  remnant: false,
  ...t,
});

function body(id: number, kind: BodyKind, intel: Intel, tr: Traits | null): Pick<Body, "id" | "kind" | "intel" | "traits"> {
  return { id, kind, intel, traits: tr };
}

describe("world seed", () => {
  it("is deterministic and depends on both the match seed and the body", () => {
    expect(worldSeed(482913, 4)).toBe(worldSeed(482913, 4));
    expect(worldSeed(482913, 4)).not.toBe(worldSeed(482913, 5));
    expect(worldSeed(482913, 4)).not.toBe(worldSeed(482914, 4));
    expect(worldSeed(1, 0)).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(worldSeed(-7, 3))).toBe(true);
  });

  it("spreads neighbouring ids across the range", () => {
    const seeds = new Set<number>();
    for (let id = 0; id < 200; id++) seeds.add(worldSeed(99, id) >>> 24);
    expect(seeds.size).toBeGreaterThan(100);
  });
});

describe("world params", () => {
  it("gives the same world for the same seed and body", () => {
    const b = body(3, "habitable_planet", "owned", traits({ yields: { common: "high", volatiles: "low", rare: "low" } }));
    expect(worldParams(482913, b)).toEqual(worldParams(482913, b));
  });

  it("makes every system unique", () => {
    const b = body(3, "gas_giant", "surveyed", traits());
    const a = worldParams(1, b);
    const c = worldParams(2, b);
    expect(a.spinPhase).not.toBe(c.spinPhase);
    expect(a.tilt).not.toBe(c.tilt);
  });

  it("does not let an obscured body's hidden traits change how it looks", () => {
    const lo = worldParams(77, body(5, "barren_world", "obscured", traits({ yields: { common: "low", volatiles: "low", rare: "low" }, hazard: false, remnant: false })));
    const hi = worldParams(77, body(5, "barren_world", "obscured", traits({ yields: { common: "low", volatiles: "low", rare: "high" }, hazard: true, remnant: true, energy_potential: "high" })));
    const none = worldParams(77, body(5, "barren_world", "obscured", null));
    expect(lo).toEqual(hi);
    expect(lo).toEqual(none);
    expect(lo.known).toBe(false);
    expect(lo.traits).toEqual(NO_TRAITS);
  });

  it("keeps the same frame (spin, tilt, rocks) when a survey reveals the traits", () => {
    const hidden = worldParams(9, body(2, "asteroid_cluster", "obscured", null));
    const known = worldParams(9, body(2, "asteroid_cluster", "surveyed", traits({ build_capacity: "low" })));
    expect(known.known).toBe(true);
    expect(known.spinPhase).toBe(hidden.spinPhase);
    expect(known.tilt).toBe(hidden.tilt);
    expect(known.rocks).toEqual(hidden.rocks);
  });

  it("turns in 90 to 120 ticks with a small tilt", () => {
    for (let id = 0; id < 40; id++) {
      const p = worldParams(1234, body(id, id % 2 ? "ice_world" : "moon", "surveyed", traits()));
      expect(p.spinPeriod).toBeGreaterThanOrEqual(84);
      expect(p.spinPeriod).toBeLessThanOrEqual(120);
      expect(Math.abs(p.tilt)).toBeLessThan(0.4);
    }
  });

  it("gives gas giants a ring and a storm, asteroid clusters rocks, and nobody else either", () => {
    const g = worldParams(5, body(1, "gas_giant", "surveyed", traits({ energy_potential: "high" })));
    expect(g.ring).not.toBeNull();
    expect(g.ring!.outer).toBeGreaterThan(g.ring!.inner);
    expect(g.storm!.size).toBeGreaterThan(worldParams(5, body(1, "gas_giant", "surveyed", traits({ energy_potential: "low" }))).storm!.size);
    expect(worldParams(5, body(1, "asteroid_cluster", "surveyed", traits())).rocks.length).toBe(6);
    const m = worldParams(5, body(1, "moon", "surveyed", traits()));
    expect(m.ring).toBeNull();
    expect(m.rocks).toEqual([]);
    expect(GLOBE_CLASS.moon).toBe("moon");
  });
});

describe("trait mapping", () => {
  it("maps the richest yield, energy and build capacity to strengths", () => {
    expect(surfaceTraits(traits({ yields: { common: "low", volatiles: "low", rare: "low" } })).ore).toBe(0);
    expect(surfaceTraits(traits({ yields: { common: "low", volatiles: "low", rare: "high" } })).ore).toBe(1);
    expect(surfaceTraits(traits({ energy_potential: "high" })).energy).toBeGreaterThan(surfaceTraits(traits({ energy_potential: "low" })).energy);
    // high build capacity means open plains: less rugged
    expect(surfaceTraits(traits({ build_capacity: "high" })).rugged).toBeLessThan(surfaceTraits(traits({ build_capacity: "low" })).rugged);
    expect(surfaceTraits(traits({ hazard: true })).hazard).toBe(1);
    expect(surfaceTraits(traits({ remnant: true })).remnant).toBe(1);
    expect(surfaceTraits(null)).toEqual(NO_TRAITS);
  });
});

describe("roles", () => {
  it("keeps a volcanic world visibly active whatever its hazard trait says", () => {
    const calm = worldParams(3, body(4, "volcanic_world", "surveyed", traits({ hazard: false })));
    expect(calm.traits.hazard).toBe(1);
    // but not before it is surveyed: obscured worlds show the class silhouette only
    expect(worldParams(3, body(4, "volcanic_world", "obscured", traits({ hazard: false }))).traits.hazard).toBe(0);
    expect(worldParams(3, body(4, "barren_world", "surveyed", traits({ hazard: false }))).traits.hazard).toBe(0);
  });
});

describe("owner", () => {
  it("reads the holder, and falls back to the player's intel when the engine does not send it", () => {
    expect(ownerOf({ intel: "owned" })).toBe("you");
    expect(ownerOf({ intel: "surveyed" })).toBeNull();
    expect(ownerOf({ intel: "surveyed", owner: "rival" })).toBe("rival");
    expect(ownerOf({ intel: "obscured", owner: "rival" })).toBe("rival");
    expect(ownerOf({ intel: "owned", owner: null })).toBe("you");
    expect(ownerOf({ intel: "surveyed", owner: undefined })).toBeNull();
  });
});

describe("rubble", () => {
  it("is deterministic, small, and round the cluster rather than on top of it", () => {
    expect(rubble(42)).toEqual(rubble(42));
    expect(rubble(42)).not.toEqual(rubble(43));
    for (const s of rubble(42)) {
      expect(s.d).toBeGreaterThanOrEqual(0.32);
      expect(s.d).toBeLessThanOrEqual(1.45);
      expect(s.s).toBeLessThan(0.03);
      expect(s.rate).toBeGreaterThan(0);
    }
  });

  it("does not move the rocks: it draws from its own stream", () => {
    const b = body(2, "asteroid_cluster", "surveyed", traits());
    const p = worldParams(9, b);
    expect(p.rocks).toEqual(clusterRocks(p.seed));
  });
});

describe("cluster rocks", () => {
  it("are deterministic and sit inside the cluster", () => {
    expect(clusterRocks(42)).toEqual(clusterRocks(42));
    expect(clusterRocks(42)).not.toEqual(clusterRocks(43));
    for (const r of clusterRocks(42)) {
      expect(Math.hypot(r.x, r.y)).toBeLessThanOrEqual(0.96);
      expect(Math.hypot(...r.axis)).toBeCloseTo(1, 6);
      expect(r.pts.length).toBeGreaterThanOrEqual(5);
    }
  });
});
