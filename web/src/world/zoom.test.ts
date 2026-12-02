import { describe, expect, it } from "vitest";
import type { BodyKind } from "../sim/contract";
import { GLOBE_FROM, SYSTEM_ZOOM, bodyRadius, globeness, moonDistance, worldRadius, worldZoom } from "./zoom";

const KINDS: BodyKind[] = ["habitable_planet", "barren_world", "volcanic_world", "ice_world", "moon", "gas_giant", "asteroid_cluster"];
const view = { viewH: 720, freeW: 500 };

describe("size law", () => {
  it("is continuous where the system zoom ends", () => {
    for (const k of KINDS) {
      expect(bodyRadius(k, SYSTEM_ZOOM + 1e-6)).toBeCloseTo(bodyRadius(k, SYSTEM_ZOOM), 4);
    }
  });

  it("keeps every system-view icon below the globe threshold", () => {
    for (const k of KINDS) {
      expect(bodyRadius(k, SYSTEM_ZOOM)).toBeLessThan(GLOBE_FROM);
      expect(globeness(bodyRadius(k, SYSTEM_ZOOM))).toBe(0);
    }
  });

  it("reaches the world-view radius at the world zoom", () => {
    for (const k of KINDS) {
      const z = worldZoom(k, view);
      expect(z).toBeGreaterThan(SYSTEM_ZOOM);
      expect(bodyRadius(k, z)).toBeCloseTo(worldRadius(k, view), 6);
      expect(globeness(bodyRadius(k, z))).toBe(1);
    }
  });

  it("frames a planet at 42-48% of the viewport height, a giant larger and a moon smaller", () => {
    const tall = { viewH: 900, freeW: 800 };
    const planet = (worldRadius("habitable_planet", tall) * 2) / tall.viewH;
    expect(planet).toBeGreaterThanOrEqual(0.42);
    expect(planet).toBeLessThanOrEqual(0.48);
    expect(worldRadius("gas_giant", tall)).toBeGreaterThan(worldRadius("habitable_planet", tall));
    expect(worldRadius("moon", tall)).toBeLessThan(worldRadius("habitable_planet", tall));
  });

  it("never lets the globe overflow a narrow free area", () => {
    expect(worldRadius("gas_giant", { viewH: 1000, freeW: 300 }) * 2).toBeLessThanOrEqual(300);
  });
});

describe("moons", () => {
  const base = { kind: "moon" as const, parentKind: "habitable_planet" as const, orbitRadius: 36, rank: 0, view };
  const at = (zoom: number) => moonDistance({ ...base, zoom, scale: 0.29 * zoom });

  it("keep the map's old spacing in the system view", () => {
    expect(at(2)).toBeCloseTo(36 * 2 * 0.29 * 2, 6);
  });

  it("move continuously as the camera zooms through to the world view", () => {
    let prev = at(SYSTEM_ZOOM);
    for (let z = SYSTEM_ZOOM; z < 60; z *= 1.01) {
      const d = at(z);
      expect(Math.abs(d - prev) / prev).toBeLessThan(0.05);
      prev = d;
    }
  });

  it("stay clear of the planet and within a few globe radii in its world view", () => {
    const z = worldZoom("habitable_planet", view);
    const R = bodyRadius("habitable_planet", z);
    const r = bodyRadius("moon", z);
    for (const rank of [0, 1, 2]) {
      const d = moonDistance({ ...base, rank, zoom: z, scale: 0.29 * z });
      expect(d).toBeGreaterThan(R + r);
      expect(d).toBeLessThan(R * 2.6);
    }
    expect(r).toBeLessThan(R * 0.4);
  });
});
