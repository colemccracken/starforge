import { describe, expect, it } from "vitest";
import type { Frame } from "./contract";
import { MockSim } from "./mock/mock";
import { PRESET_SEED, applyPreset } from "./mock/presets";
import { normalizeFrame, type RawFrame } from "./normalize";

const SKIRMISH_BODY_KEYS = ["owner", "in_sensor_range", "sensor_radius", "site", "relay", "garrison", "pacify", "raid", "assault"] as const;

/** A frame as a wasm build older than the skirmish would send it. */
function strip(f: Frame): RawFrame {
  const raw = structuredClone(f) as unknown as Record<string, unknown>;
  delete raw.match;
  delete raw.rival;
  delete raw.opening;
  for (const b of raw.bodies as Array<Record<string, unknown>>) {
    for (const k of SKIRMISH_BODY_KEYS) delete b[k];
    for (const k of ["survey", "claim"]) {
      const o = b[k] as Record<string, unknown> | null;
      if (o) delete o.window;
    }
  }
  for (const t of raw.transits as Array<Record<string, unknown>>) delete t.owner;
  for (const e of raw.events as Array<Record<string, unknown>>) delete e.actor;
  return raw as unknown as RawFrame;
}

function opening(preset: string): Frame {
  const sim = new MockSim(PRESET_SEED);
  applyPreset(sim, preset);
  return sim.frame(0);
}

describe("normalizeFrame", () => {
  it("fills an old opening frame with the contract's not-applicable values", () => {
    for (const preset of ["opening", "probe", "colony", "training"]) {
      const f = opening(preset);
      const n = normalizeFrame(strip(f));
      expect(n.match).toEqual({ mode: "opening", winning_tier: 2, outcome: null });
      expect(n.rival).toBeNull();
      expect(n.opening).toBeNull();
      for (const b of n.bodies) {
        expect(b.owner).toBe(b.intel === "owned" ? "you" : null);
        expect(b.in_sensor_range).toBe(b.intel === "owned");
        for (const k of ["sensor_radius", "site", "relay", "garrison", "pacify", "raid", "assault"] as const) expect(b[k]).toBeNull();
        if (b.survey) expect(b.survey.window).toBeNull();
        if (b.claim) expect(b.claim.window).toBeNull();
      }
      for (const t of n.transits) expect(t.owner).toBe("you");
      for (const e of n.events) expect(e.actor).toBeNull();
    }
  });

  it("matches what a current build sends for the opening, but for the relay state it cannot know", () => {
    // a current build (mock and wasm alike) reports an owned world's relay as online in the opening;
    // an old build says nothing, and normalising does not guess
    const f = opening("colony");
    const n = normalizeFrame(strip(f));
    const noRelay = (fr: Frame) => fr.bodies.map((b) => ({ ...b, relay: null }));
    expect(noRelay(n)).toEqual(noRelay(f));
    expect(n.transits).toEqual(f.transits);
  });

  it("never changes a value the sim sent", () => {
    const sim = new MockSim(PRESET_SEED);
    applyPreset(sim, "sk-raid-inbound");
    const f = sim.frame(0);
    expect(normalizeFrame(f)).toEqual(f);
    const partial = { ...strip(f), match: { mode: "skirmish" as const, winning_tier: 3 } };
    expect(normalizeFrame(partial).match).toEqual({ mode: "skirmish", winning_tier: 3, outcome: null });
  });
});
