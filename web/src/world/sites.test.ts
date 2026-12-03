import { describe, expect, it } from "vitest";
import type { Infra } from "../sim/contract";
import {
  GROUND_KINDS,
  SITE_MAX_LAT,
  SITE_MIN_SEP,
  SKIMMER_KINDS,
  SKIM_ALT,
  angleBetween,
  familyOnWorld,
  flicker,
  groundSites,
  orbitSlots,
  siteLooks,
  siteRadius,
  slotPosition,
} from "./sites";
import { worldSeed } from "./params";

const infra = (i: Partial<Infra>): Infra => ({
  orbital: false,
  kind: "energy_producer",
  level: 1,
  max_level: 5,
  condition: "operational",
  effect: null,
  upgrade: null,
  repair: null,
  project: null,
  recycle: null,
  ...i,
});

describe("ground sites", () => {
  it("are deterministic per world and differ between worlds", () => {
    const p = { seed: worldSeed(482913, 2), cls: "habitable" as const };
    expect(groundSites(p)).toEqual(groundSites(p));
    expect(groundSites(p)).not.toEqual(groundSites({ seed: worldSeed(482913, 3), cls: "habitable" }));
  });

  it("place every ground family once, away from the poles and from each other", () => {
    for (let s = 1; s < 60; s++) {
      const sites = groundSites({ seed: worldSeed(s, s * 3), cls: "barren" });
      expect(sites.map((x) => x.kind).sort()).toEqual([...GROUND_KINDS].sort());
      for (const a of sites) {
        expect(Math.abs(a.lat)).toBeLessThanOrEqual(SITE_MAX_LAT + 1e-9);
        expect(Math.hypot(...a.dir)).toBeCloseTo(1, 9);
        for (const b of sites) if (a !== b) expect(angleBetween(a.dir, b.dir)).toBeGreaterThanOrEqual(SITE_MIN_SEP - 0.2);
      }
    }
  });

  it("are not used on worlds without ground", () => {
    expect(groundSites({ seed: 5, cls: "giant" })).toEqual([]);
    expect(groundSites({ seed: 5, cls: "rocks" })).toEqual([]);
  });
});

describe("orbit slots", () => {
  it("hold only the orbital installations on worlds with ground, everything else on giants and clusters", () => {
    expect(orbitSlots({ seed: 9, cls: "ice" }).map((s) => s.kind)).toEqual([
      "shipyard_ring",
      "defense_lattice",
      "sensor_array",
      "compute_platform",
      "harvest_platform",
    ]);
    expect(orbitSlots({ seed: 9, cls: "rocks" }).length).toBe(10);
    // a gas giant has no surface, so no datacenter
    const giant = orbitSlots({ seed: 9, cls: "giant" }).map((s) => s.kind);
    expect(giant.length).toBe(9);
    expect(giant).not.toContain("datacenter");
    expect(familyOnWorld("giant", "datacenter")).toBe(false);
    expect(familyOnWorld("ice", "datacenter")).toBe(true);
  });

  it("fly a giant's energy and mining platforms low, skimming the cloud tops", () => {
    const slots = orbitSlots({ seed: 9, cls: "giant" });
    for (const s of slots) {
      if (SKIMMER_KINDS.includes(s.kind)) expect(s.alt).toBeLessThan(SKIM_ALT);
      else expect(s.alt).toBeGreaterThanOrEqual(SKIM_ALT);
    }
    // the same families on a cluster are ordinary orbits
    for (const s of orbitSlots({ seed: 9, cls: "rocks" })) expect(s.alt).toBeGreaterThanOrEqual(SKIM_ALT);
  });

  it("keep the shipyard where it was before the war-stage platforms were added, and the retired families' draws", () => {
    // the first orbits are drawn first, so appending kinds cannot move them
    const ice = orbitSlots({ seed: 33, cls: "ice" });
    const rocks = orbitSlots({ seed: 33, cls: "rocks" });
    expect(ice[0]!.kind).toBe("shipyard_ring");
    expect(ice[0]!.phase).toBe(rocks[0]!.phase);
    expect(ice[0]!.e1).toEqual(rocks[0]!.e1);
    expect(rocks.slice(1, 6).map((s) => s.kind)).toEqual(["energy_producer", "datacenter", "mining_site", "military_works", "ground_defense_site"]);
  });

  it("keep the other families' orbits when the datacenter is dropped", () => {
    const rocks = orbitSlots({ seed: 21, cls: "rocks" });
    const giant = orbitSlots({ seed: 21, cls: "giant" });
    const yardR = rocks.find((s) => s.kind === "shipyard_ring")!;
    const yardG = giant.find((s) => s.kind === "shipyard_ring")!;
    expect(yardG.phase).toBe(yardR.phase);
    expect(yardG.e1).toEqual(yardR.e1);
    const latR = rocks.find((s) => s.kind === "defense_lattice")!;
    const latG = giant.find((s) => s.kind === "defense_lattice")!;
    expect(latG.phase).toBe(latR.phase);
  });

  it("circle the world clear of its surface and move with sim time", () => {
    const p = { tilt: 0.1, incline: 0.3 };
    for (const s of orbitSlots({ seed: 11, cls: "giant" })) {
      const a = slotPosition(p, s, 0, false);
      expect(Math.hypot(...a)).toBeCloseTo(s.alt, 9);
      expect(s.alt).toBeGreaterThan(1);
      const b = slotPosition(p, s, 5, false);
      expect(a).not.toEqual(b);
      expect(slotPosition(p, s, 0, true)).toEqual(slotPosition(p, s, 5, true));
    }
  });
});

describe("site looks", () => {
  it("reads level, condition and projects from the infrastructure", () => {
    const looks = siteLooks(
      [
        infra({ kind: "military_works" }),
        infra({ kind: "datacenter", level: 0, condition: null }),
        infra({ kind: "mining_site", condition: "offline" }),
        infra({ kind: "energy_producer", level: 0, condition: null, project: { kind: "upgrade", remaining_ticks: 5, total_ticks: 20 } }),
      ],
      1000,
      false,
    );
    expect(looks.map((l) => l.kind)).toEqual(["military_works", "mining_site", "energy_producer"]);
    expect(looks[0]!.intensity).toBe(1);
    expect(looks[1]!.offline).toBe(true);
    expect(looks[1]!.intensity).toBe(0);
    expect(looks[2]!.project).toBeCloseTo(0.75, 9);
    expect(looks[2]!.intensity).toBe(0);
  });

  it("flickers a degraded family, but holds it steady under reduced motion", () => {
    const f = [infra({ condition: "degraded" })];
    const seen = new Set<number>();
    for (let t = 0; t < 4000; t += 50) seen.add(siteLooks(f, t, false)[0]!.intensity);
    expect(seen.size).toBeGreaterThan(2);
    for (const v of seen) {
      expect(v).toBeGreaterThan(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(siteLooks(f, 10, true)[0]!.intensity).toBe(siteLooks(f, 3000, true)[0]!.intensity);
    expect(flicker(1234, 5)).toBe(flicker(1234, 5));
  });

  it("grows with level", () => {
    expect(siteRadius("energy_producer", 3)).toBeGreaterThan(siteRadius("energy_producer", 1));
  });
});
