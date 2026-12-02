import { describe, expect, it } from "vitest";
import type { Infra, InfraKind } from "../sim/contract";
import { INFRA_NAME } from "./format";
import { INFRA_PURPOSE, capsLine, familyCaps } from "./roles";

const row = (kind: InfraKind, max_level: number): Infra => ({
  kind,
  level: 0,
  max_level,
  orbital: false,
  condition: null,
  effect: null,
  upgrade: null,
  repair: null,
  project: null,
});

const caps = (mining: number, energy: number, dc: number | null) =>
  familyCaps({
    infrastructure: [
      row("command_nexus", 1),
      row("mining_site", mining),
      row("energy_producer", energy),
      ...(dc === null ? [] : [row("datacenter", dc)]),
    ],
  })!;

describe("role rules from the frame", () => {
  it("reads nothing for a world whose families the frame does not show", () => {
    expect(familyCaps({ infrastructure: null })).toBeNull();
  });

  it("reads each built family's cap, and a missing family as unbuildable", () => {
    expect(caps(5, 5, null)).toEqual([
      { kind: "mining_site", max: 5 },
      { kind: "energy_producer", max: 5 },
      { kind: "datacenter", max: 0 },
    ]);
  });

  it("says a role's rule in one line", () => {
    expect(capsLine(caps(5, 5, 5), INFRA_NAME)).toBe("Every family to level 5.");
    expect(capsLine(caps(3, 3, 3), INFRA_NAME)).toBe("Every family to level 3.");
    expect(capsLine(caps(5, 5, 0), INFRA_NAME)).toBe("Level 5 at most; no datacenter.");
    expect(capsLine(caps(5, 2, 5), INFRA_NAME)).toBe("Mining site to 5, energy producer to 2, datacenter to 5.");
    expect(capsLine(caps(4, 2, null), INFRA_NAME)).toBe("Mining site to 4, energy producer to 2; no datacenter.");
  });

  it("gives every fixed family a purpose line without numbers", () => {
    for (const k of ["command_nexus", "relay_uplink", "military_works", "ground_defense_site"] as const) {
      const line = INFRA_PURPOSE[k];
      expect(line, k).toBeTruthy();
      expect(line, k).not.toMatch(/\d/);
    }
  });
});
