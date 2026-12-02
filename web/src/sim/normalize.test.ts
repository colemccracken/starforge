import { describe, expect, it } from "vitest";
import type { Frame } from "./contract";
import { MockSim } from "./mock/mock";
import { PRESET_SEED, applyPreset } from "./mock/presets";
import { EMPTY_FORECAST, normalizeFrame, normalizePreview, type RawFrame } from "./normalize";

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
      expect(n.match).toEqual({ mode: "opening", winning_tier: 2, outcome: null, players: 1, strikes: false });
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
    expect(normalizeFrame(partial).match).toEqual({ mode: "skirmish", winning_tier: 3, outcome: null, players: 1, strikes: false });
  });
});

/** A skirmish frame as a build from before the war would send it. */
function prewar(f: Frame): RawFrame {
  const raw = structuredClone(f) as unknown as Record<string, unknown>;
  delete raw.collapse;
  delete raw.path;
  const rival = raw.rival as Record<string, unknown> | null;
  if (rival) {
    delete rival.personality;
    delete rival.collapse;
  }
  for (const b of raw.bodies as Array<Record<string, unknown>>) {
    for (const k of ["is_capital", "forces", "orbital_slots", "units", "contest", "relocate", "pacifying_ticks"]) delete b[k];
    const raid = b.raid as Record<string, unknown> | null;
    if (raid) for (const k of ["strength", "defence", "cut_ticks"]) delete raid[k];
    const assault = b.assault as Record<string, unknown> | null;
    if (assault) for (const k of ["forces", "forecast"]) delete assault[k];
    for (const i of (b.infrastructure as Array<Record<string, unknown>> | null) ?? []) {
      delete i.orbital;
      delete i.description;
    }
  }
  for (const t of raw.transits as Array<Record<string, unknown>>) delete t.forces;
  for (const e of raw.events as Array<Record<string, unknown>>) delete e.transit;
  return raw as unknown as RawFrame;
}

describe("normalizeFrame, the war", () => {
  it("fills a frame from before the war with neutral values, and unknown numbers as not stated", () => {
    const sim = new MockSim(PRESET_SEED);
    applyPreset(sim, "sk-hostile");
    const n = normalizeFrame(prewar(sim.frame(0)));
    expect(n.collapse).toBeNull();
    expect(n.path).toEqual([]);
    expect(n.rival!.personality).toBe("easy");
    expect(n.rival!.collapse).toBeNull();
    for (const b of n.bodies) {
      expect(b.is_capital).toBe(false);
      for (const k of ["forces", "orbital_slots", "units", "contest", "relocate", "pacifying_ticks"] as const) expect(b[k]).toBeNull();
      if (b.raid) {
        // never zero: a missing strength must not read as a raid that cannot land
        expect(Number.isNaN(b.raid.defence)).toBe(true);
        expect(Number.isNaN(b.raid.cut_ticks)).toBe(true);
      }
      if (b.assault) {
        expect(Number.isNaN(b.assault.forces.ships)).toBe(true);
        expect(b.assault.forecast).toEqual(EMPTY_FORECAST);
      }
      for (const i of b.infrastructure ?? []) expect(i.orbital).toBe(false);
    }
    expect(n.bodies.some((b) => b.raid || b.assault)).toBe(true);
    for (const t of n.transits) expect(t.forces).toBeNull();
    for (const e of n.events) expect(e.transit).toBeNull();
  });

  it("keeps the old raid strength field an older build sent", () => {
    const sim = new MockSim(PRESET_SEED);
    applyPreset(sim, "sk-hostile");
    const raw = prewar(sim.frame(0)) as unknown as { bodies: Array<{ raid: Record<string, unknown> | null }> };
    const b = raw.bodies.find((x) => x.raid)!;
    b.raid!.raid_strength = 6;
    const n = normalizeFrame(raw as unknown as RawFrame);
    expect(n.bodies.find((x) => x.raid)!.raid!.strength).toBe(6);
  });

  it("gives a frame from before escalation and friction neutral values, and ignores fields from later stages", () => {
    const sim = new MockSim();
    applyPreset(sim, "fr-combined", PRESET_SEED);
    const raw = structuredClone(sim.frame(0)) as unknown as Record<string, unknown>;
    delete raw.incidents;
    for (const b of raw.bodies as Array<Record<string, unknown>>) {
      for (const k of ["destroyed", "arsenal", "strike", "interception", "disconnected", "local_stock", "overdrive", "feeds_rival_compute", "known_rival_arsenal"]) delete b[k];
      b.owner_id = 1;
    }
    for (const t of raw.transits as Array<Record<string, unknown>>) delete t.strike;
    for (const e of raw.events as Array<Record<string, unknown>>) delete e.agent;
    for (const a of raw.agents as Array<Record<string, unknown>>) delete a.deploy_order;
    const run = raw.training as Record<string, unknown> | null;
    if (run) delete run.interruption;
    const n = normalizeFrame(raw as unknown as RawFrame);
    expect(n.incidents).toEqual([]);
    for (const b of n.bodies) {
      expect(b.destroyed).toBe(false);
      expect(b.arsenal).toBeNull();
      expect(b.strike).toBeNull();
      expect(b.interception).toBeNull();
      expect(b.disconnected).toBe(false);
      expect(b.local_stock).toBeNull();
      expect(b.overdrive).toBeNull();
      expect(b.feeds_rival_compute).toBeNull();
      expect(b.known_rival_arsenal).toBeNull();
    }
    for (const t of n.transits) expect(t.strike).toBeNull();
    for (const e of n.events) expect(e.agent).toBeNull();
    for (const a of n.agents) expect(a.deploy_order).toBeNull();
    if (n.training) expect(n.training.interruption).toBeNull();
  });

  it("makes a preview whole", () => {
    const p = normalizePreview({ enabled: false, cost: { common: 0, volatiles: 0, rare: 0 } } as Parameters<typeof normalizePreview>[0]);
    expect(p.reason).toBeNull();
    expect(p.ticks).toBeNull();
    expect(p.forecast).toBeNull();
  });
});

/** A frame as a build from before more players and the playtest additions would send it. */
function twoSeat(f: Frame): RawFrame {
  const raw = structuredClone(f) as unknown as Record<string, unknown>;
  for (const k of ["you", "players", "exchange", "relocation"]) delete raw[k];
  const match = raw.match as Record<string, unknown>;
  delete match.players;
  const outcome = match.outcome as Record<string, unknown> | null;
  if (outcome) for (const k of ["winner_id", "worlds"]) delete outcome[k];
  const rival = raw.rival as Record<string, unknown> | null;
  if (rival) {
    delete rival.id;
    const c = rival.collapse as Record<string, unknown> | null;
    if (c) delete c.penalty;
  }
  const collapse = raw.collapse as Record<string, unknown> | null;
  if (collapse) delete collapse.penalty;
  for (const b of raw.bodies as Array<Record<string, unknown>>) {
    for (const k of ["owner_id", "defence", "intel_tick"]) delete b[k];
    const c = b.contest as Record<string, unknown> | null;
    if (c) for (const k of ["attacker_id", "hold_ticks"]) delete c[k];
    const a = b.assault as Record<string, unknown> | null;
    const fc = a?.forecast as Record<string, Record<string, unknown> | null> | undefined;
    if (fc) for (const st of [fc.orbit, fc.surface]) if (st) delete st.defence_known;
  }
  for (const t of raw.transits as Array<Record<string, unknown>>) delete t.owner_id;
  for (const e of raw.events as Array<Record<string, unknown>>) {
    delete e.actor_id;
    delete e.target_id;
  }
  return raw as unknown as RawFrame;
}

describe("normalizeFrame, more players", () => {
  it("reads a two-seat frame's ids off its own words", () => {
    const sim = new MockSim();
    applyPreset(sim, "war-besieged", PRESET_SEED);
    const f = sim.frame(0);
    const n = normalizeFrame(twoSeat(f));
    expect(n.you).toBe(1);
    expect(n.rival!.id).toBe(2);
    expect(n.match.players).toBe(2);
    expect(n.exchange).toBeNull();
    expect(n.relocation).toBeNull();
    for (const b of n.bodies) {
      expect(b.owner_id).toBe(b.owner === "you" ? 1 : b.owner === "rival" ? 2 : null);
      expect(b.defence).toBeNull();
      expect(b.intel_tick).toBeNull();
      if (b.contest) {
        expect(b.contest.attacker_id).toBe(b.contest.attacker === "you" ? 1 : 2);
        expect(b.contest.hold_ticks).toBeNull();
      }
      const fc = b.assault?.forecast;
      for (const st of [fc?.orbit, fc?.surface]) if (st) expect(st.defence_known).toBe(true);
    }
    expect(n.bodies.some((b) => b.contest)).toBe(true);
    for (const t of n.transits) expect(t.owner_id).toBe(t.owner === "you" ? 1 : 2);
    for (const e of n.events) {
      expect(e.actor_id).toBe(e.actor === "you" ? 1 : e.actor === "rival" ? 2 : null);
      expect(e.target_id).toBeNull();
    }
  });

  it("makes the two-seat roster the frame describes", () => {
    const sim = new MockSim();
    applyPreset(sim, "war-collapse", PRESET_SEED);
    const f = sim.frame(0);
    const n = normalizeFrame(twoSeat(f));
    expect(n.players.map((p) => [p.id, p.you, p.colour])).toEqual([
      [1, true, 0],
      [2, false, 1],
    ]);
    const [me, them] = n.players;
    expect(me!.worlds).toBe(f.bodies.filter((b) => b.owner === "you" && !b.destroyed).length);
    expect(me!.model.tier).toBe(f.model.tier);
    expect(me!.collapse).toEqual(f.collapse ? { remaining_ticks: f.collapse.remaining_ticks } : null);
    expect(n.collapse?.penalty ?? "").toBe("");
    expect(them!.name).toBe(f.rival!.name);
    expect(them!.worlds).toBe(f.rival!.worlds);
    expect(them!.defeated).toBe(false);
  });

  it("gives the opening the viewer alone", () => {
    const n = normalizeFrame(twoSeat(opening("colony")));
    expect(n.players).toHaveLength(1);
    expect(n.players[0]!.you).toBe(true);
    expect(n.match.players).toBe(1);
  });

  it("keeps an outcome's winner as an id", () => {
    const sim = new MockSim();
    applyPreset(sim, "sk-lost-model", PRESET_SEED);
    const n = normalizeFrame(twoSeat(sim.frame(0)));
    expect(n.match.outcome!.winner).toBe("rival");
    expect(n.match.outcome!.winner_id).toBe(2);
    expect(n.match.outcome!.worlds).toEqual([]);
  });

  it("never changes a value a four-seat frame sent", () => {
    const sim = new MockSim();
    applyPreset(sim, "tb-midgame", PRESET_SEED);
    const f = sim.frame(0);
    expect(f.players).toHaveLength(4);
    expect(normalizeFrame(f)).toEqual(f);
  });
});
