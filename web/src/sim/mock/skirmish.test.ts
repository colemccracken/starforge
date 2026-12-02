/**
 * Every skirmish preset must hand the UI a frame the contract allows, and
 * land in the state its name promises. The contract checks are the
 * contract's own comments, read as rules.
 */
import { describe, expect, it } from "vitest";
import type { Body, EventKind, ExpeditionOption, Frame } from "../contract";
import { normalizeFrame } from "../normalize";
import { MockSim } from "./mock";
import { PRESETS, PRESET_SEED, applyPreset } from "./presets";
import { forecastOf } from "../../lib/war";

const OWNERS = new Set([null, "you", "rival"]);
const SITES = new Set(["dormant_array", "deep_vein", "tidal_furnace"]);
const TRANSIT_KINDS = new Set(["survey", "claim", "pacify", "raid", "assault", "fleet"]);
const EVENT_KINDS: ReadonlySet<EventKind> = new Set<EventKind>([
  "survey_launched",
  "survey_arrived",
  "claim_launched",
  "claim_arrived",
  "claim_failed",
  "project_started",
  "project_completed",
  "condition_changed",
  "training_started",
  "training_stalled",
  "training_resumed",
  "training_completed",
  "pacify_launched",
  "pacify_arrived",
  "raid_launched",
  "raid_arrived",
  "raid_repelled",
  "relay_cut",
  "relay_restored",
  "assault_launched",
  "assault_arrived",
  "assault_repelled",
  "world_captured",
  "world_lost",
  "rival_sighted",
  "rival_claimed",
  "rival_incoming",
  "rival_training_started",
  "rival_training_stalled",
  "rival_training_completed",
  "match_won",
  "match_lost",
  "agent_deployed",
  "agent_retired",
  "agent_suspended",
  "agent_resumed",
  "agent_acted",
  "research_started",
  "research_paused",
  "research_resumed",
  "research_completed",
  "research_cancelled",
  "training_cancelled",
  "ascension_started",
  "ascension_interrupted",
  "ascension_resumed",
  "rival_ascension_started",
  "rival_ascension_interrupted",
  "rival_research_completed",
  "unit_built",
  "fleet_launched",
  "fleet_arrived",
  "orbit_won",
  "orbit_lost",
  "blockade_started",
  "blockade_lifted",
  "landing_won",
  "landing_lost",
  "occupation_started",
  "occupation_broken",
  "capital_lost",
  "capital_relocated",
  "collapse_started",
  "collapse_averted",
  "rival_collapse_started",
  "rival_collapse_averted",
  "rival_fleet_sighted",
  "warhead_built",
  "strike_launched",
  "rival_strike_launched",
  "strike_intercepted",
  "strike_landed",
  "strike_disarmed",
  "world_crippled",
  "world_destroyed",
  "overdrive_on",
  "overdrive_off",
  "incident_opened",
  "incident_resolved",
  "incident_defaulted",
  "world_disconnected",
  "world_reconnected",
  "local_stock_delivered",
]);

const BODY_KEYS: ReadonlyArray<keyof Body> = [
  "id",
  "name",
  "kind",
  "orbit",
  "intel",
  "is_home",
  "traits",
  "connected",
  "output",
  "infrastructure",
  "survey",
  "claim",
  "owner",
  "in_sensor_range",
  "sensor_radius",
  "site",
  "relay",
  "garrison",
  "pacify",
  "raid",
  "assault",
  "is_capital",
  "forces",
  "orbital_slots",
  "units",
  "contest",
  "relocate",
  "pacifying_ticks",
  "destroyed",
  "arsenal",
  "strike",
  "interception",
  "disconnected",
  "local_stock",
  "overdrive",
  "feeds_rival_compute",
];

function checkOption(o: ExpeditionOption | null, where: string): void {
  if (o === null) return;
  expect(o.window, `${where}: window must be present`).not.toBeUndefined();
  if (o.enabled) expect(o.reason, `${where}: enabled options carry no reason`).toBeNull();
  else expect(typeof o.reason, `${where}: a disabled option says why`).toBe("string");
  expect(o.ticks).toBeGreaterThan(0);
  if (o.window) {
    expect(o.window.wait_ticks, `${where}: a window lies ahead`).toBeGreaterThan(0);
    expect(o.window.best_ticks, `${where}: a window beats now`).toBeLessThan(o.ticks);
  }
}

/** The contract, as rules a skirmish frame must keep. */
function checkFrame(f: Frame, label: string): void {
  expect(f.match.mode, label).toBe("skirmish");
  expect(f.match.winning_tier, label).toBe(3);
  expect(f.opening, label).toBeNull();
  if (f.match.outcome) {
    expect(["you", "rival"]).toContain(f.match.outcome.winner);
    expect(["model", "conquest"]).toContain(f.match.outcome.path);
    expect(f.match.outcome.tick).toBeLessThanOrEqual(f.tick);
  }

  const r = f.rival;
  expect(r, label).not.toBeNull();
  expect(r!.name.length).toBeGreaterThan(0);
  expect(r!.worlds).toBeGreaterThanOrEqual(0);
  if (r!.home !== null) expect(f.bodies.some((b) => b.id === r!.home)).toBe(true);
  if (r!.training) {
    const t = r!.training;
    expect(t.target_tier).toBe(r!.model.tier + 1);
    // progress and requirement are known together or not at all
    expect(t.progress_ticks === null, `${label}: rival progress known together`).toBe(t.required_ticks === null);
    if (t.progress_ticks !== null) expect(t.progress_ticks).toBeLessThanOrEqual(t.required_ticks!);
  }

  const ids = new Set(f.bodies.map((b) => b.id));
  for (const b of f.bodies) {
    const where = `${label} · ${b.name}`;
    for (const k of BODY_KEYS) expect(b[k], `${where}: ${k} present`).not.toBeUndefined();
    expect(OWNERS.has(b.owner), where).toBe(true);
    // only the player's own worlds are "owned"; a rival world keeps obscured or surveyed
    expect(b.owner === "you", `${where}: owner you iff owned`).toBe(b.intel === "owned");
    if (b.owner === "you") {
      expect(b.in_sensor_range, where).toBe(true);
      expect(b.sensor_radius, where).toBeGreaterThan(0);
      expect(b.infrastructure, where).not.toBeNull();
    } else {
      expect(b.sensor_radius, `${where}: sensors only on owned worlds`).toBeNull();
      expect(b.infrastructure, `${where}: families only on owned worlds`).toBeNull();
    }
    if (b.site) {
      expect(SITES.has(b.site.kind), where).toBe(true);
      expect(b.site.output_pct === null, `${where}: output only for a furnace`).toBe(b.site.kind !== "tidal_furnace");
      expect(b.intel, `${where}: a site is known once surveyed`).not.toBe("obscured");
    }
    if (b.relay) {
      expect(["online", "cut"]).toContain(b.relay.status);
      if (b.relay.status === "online") expect(b.relay.restore_ticks).toBeNull();
    }
    if (b.garrison !== null) expect(b.garrison).toBeGreaterThanOrEqual(0);
    if (b.survey) expect(b.intel, `${where}: survey only before surveyed`).toBe("obscured");
    if (b.pacify) {
      expect(b.intel, where).toBe("surveyed");
      expect(b.traits?.remnant, `${where}: pacify only a remnant`).toBe(true);
    }
    if (b.raid) {
      expect(b.owner, `${where}: raid only a rival world`).toBe("rival");
      expect(b.id, `${where}: never the rival homeworld`).not.toBe(r!.home);
    }
    if (b.assault) {
      expect(b.owner, `${where}: assault only a rival world`).toBe("rival");
      expect(b.assault.strength).toBeGreaterThanOrEqual(0);
      expect(b.assault.defence).toBeGreaterThanOrEqual(0);
    }
    for (const k of ["survey", "claim", "pacify", "raid", "assault"] as const) {
      checkOption(b[k], `${where} ${k}`);
      if (b[k]) expect(ids.has(b[k]!.origin), `${where} ${k}: origin is a body`).toBe(true);
    }
    if (f.match.outcome) {
      for (const k of ["survey", "claim", "pacify", "raid", "assault"] as const) {
        expect(b[k]?.enabled ?? false, `${where}: nothing offered after the outcome`).toBe(false);
      }
    }
  }

  // the war, as the contract's comments state it
  expect(f.collapse === null || f.collapse.remaining_ticks >= 0, `${label}: collapse`).toBe(true);
  expect(f.bodies.filter((b) => b.owner === "you" && b.is_capital).length, `${label}: at most one capital`).toBeLessThanOrEqual(1);
  if (f.bodies.some((b) => b.owner === "you" && b.is_capital)) expect(f.collapse, `${label}: no collapse while you hold a capital`).toBeNull();
  for (const b of f.bodies) {
    const where = `${label} · ${b.name}`;
    if (b.forces) expect(b.forces.ships >= 0 && b.forces.troops >= 0, `${where}: forces`).toBe(true);
    if (b.orbital_slots) expect(b.orbital_slots.used, `${where}: berths`).toBeLessThanOrEqual(b.orbital_slots.total);
    if (b.units) {
      expect(b.owner, `${where}: units only at your worlds`).toBe("you");
      for (const u of b.units) {
        if (u.enabled) expect(u.reason, where).toBeNull();
        else expect(typeof u.reason, `${where}: a disabled unit says why`).toBe("string");
        expect(u.remaining_ticks === null || u.queued > 0, `${where}: building implies queued`).toBe(true);
      }
    }
    if (b.relocate) {
      expect(b.owner, `${where}: relocate only to your worlds`).toBe("you");
      expect(b.is_capital, `${where}: never to the capital`).toBe(false);
    }
    if (b.contest) {
      expect(["blockade", "hold"]).toContain(b.contest.stage);
      expect(b.contest.stage === "hold", `${where}: a hold has its clock`).toBe(b.contest.remaining_ticks !== null);
      expect(b.contest.attacker, `${where}: the attacker is not the holder`).not.toBe(b.owner);
    }
    if (b.pacifying_ticks !== null) expect(b.pacifying_ticks).toBeGreaterThan(0);
    // escalation and friction: strikes exist only in a full match; local stock only on your worlds cut off
    expect(b.arsenal, `${where}: no arsenal in a skirmish`).toBeNull();
    expect(b.strike, `${where}: no strikes in a skirmish`).toBeNull();
    if (b.local_stock) expect(b.owner === "you" && b.disconnected, `${where}: local stock only on your cut-off worlds`).toBe(true);
    if (b.overdrive) expect(b.owner, `${where}: overdrive only on your worlds`).toBe("you");
    if (b.interception !== null) expect(b.interception).toBeGreaterThanOrEqual(0);
  }
  for (const i of f.incidents) {
    expect(f.bodies.find((b) => b.id === i.body)?.owner, `${label}: incidents on your worlds`).toBe("you");
    expect(i.responses.some((r) => r.id === i.default_response), `${label}: the default is offered`).toBe(true);
    expect(i.remaining_ticks).toBeGreaterThanOrEqual(0);
  }

  for (const t of f.transits) {
    expect(["you", "rival"]).toContain(t.owner);
    if (t.kind === "fleet" && t.owner === "you") expect(t.forces, `${label}: your fleet's forces are exact`).not.toBeNull();
    expect(TRANSIT_KINDS.has(t.kind)).toBe(true);
    expect(ids.has(t.origin) && ids.has(t.destination)).toBe(true);
    expect(t.arrive_tick).toBeGreaterThanOrEqual(t.depart_tick);
    if (t.owner === "rival") {
      // rival craft appear only inside your sensor range: somewhere near a world you own
      expect(f.bodies.some((b) => b.owner === "you")).toBe(true);
    }
  }

  for (const e of f.events) {
    expect(EVENT_KINDS.has(e.kind), `${label}: event kind ${e.kind}`).toBe(true);
    expect(OWNERS.has(e.actor), `${label}: actor`).toBe(true);
    if (e.body !== null) expect(ids.has(e.body)).toBe(true);
  }

  // normalising a whole frame changes nothing
  expect(normalizeFrame(f)).toEqual(f);
}

const SKIRMISH = PRESETS.filter((p) => p.group === "skirmish");

describe("skirmish presets", () => {
  it("cover every state the brief asks for", () => {
    expect(SKIRMISH.map((p) => p.name)).toEqual([
      "sk-start",
      "sk-contested",
      "sk-remnant",
      "sk-rival-run",
      "sk-rival-known",
      "sk-window",
      "sk-raid-inbound",
      "sk-relay-cut",
      "sk-hostile",
      "sk-won-model",
      "sk-lost-model",
      "sk-won-conquest",
      "sk-lost-conquest",
    ]);
  });

  for (const p of SKIRMISH) {
    it(`${p.name} produces a contract-valid frame in its state`, () => {
      const sim = new MockSim(PRESET_SEED);
      const res = applyPreset(sim, p.name);
      const f = sim.frame(0);
      checkFrame(f, p.name);
      if (res.select !== null) expect(f.bodies.some((b) => b.id === res.select)).toBe(true);

      const mine = f.bodies.filter((b) => b.owner === "you");
      const sel = f.bodies.find((b) => b.id === res.select) ?? null;
      const rivalTransit = (kind: string) => f.transits.find((t) => t.owner === "rival" && t.kind === kind);
      switch (p.name) {
        case "sk-start":
          expect(f.tick).toBe(0);
          expect(mine).toHaveLength(1);
          expect(f.match.outcome).toBeNull();
          break;
        case "sk-contested":
          expect(f.bodies.some((b) => b.owner === "rival")).toBe(true);
          expect(rivalTransit("claim")?.destination).toBe(res.select);
          expect(f.events.some((e) => e.kind === "rival_sighted")).toBe(true);
          break;
        case "sk-remnant":
          expect(sel?.traits?.remnant).toBe(true);
          expect(sel?.site?.kind).toBe("dormant_array");
          expect(sel?.pacify).not.toBeNull();
          expect(sel?.garrison).toBeGreaterThan(0);
          break;
        case "sk-rival-run":
          expect(f.rival!.training?.target_tier).toBe(2);
          expect(f.rival!.training?.progress_ticks).toBeNull();
          expect(res.announce).toBe(true);
          break;
        case "sk-rival-known":
          expect(f.rival!.home).toBe(res.select);
          expect(f.rival!.training?.target_tier).toBe(f.match.winning_tier);
          expect(f.rival!.training?.progress_ticks).not.toBeNull();
          break;
        case "sk-window": {
          const opts = sel ? [sel.survey, sel.claim, sel.pacify] : [];
          expect(opts.some((o) => o?.window && o.enabled)).toBe(true);
          break;
        }
        case "sk-raid-inbound":
          expect(rivalTransit("raid")?.destination).toBe(res.select);
          expect(sel?.owner).toBe("you");
          break;
        case "sk-relay-cut":
          expect(sel?.relay?.status).toBe("cut");
          expect(sel?.relay?.restore_ticks).toBeGreaterThan(0);
          expect(f.training?.stalled).toBe(true);
          expect(f.events.some((e) => e.kind === "relay_cut" && e.actor === "rival")).toBe(true);
          break;
        case "sk-hostile":
          expect(sel?.owner).toBe("rival");
          expect(sel?.raid).not.toBeNull();
          expect(sel?.assault).not.toBeNull();
          break;
        case "sk-won-model":
          expect(f.match.outcome).toMatchObject({ winner: "you", path: "model" });
          expect(res.showEndCard).toBe(true);
          break;
        case "sk-lost-model":
          expect(f.match.outcome).toMatchObject({ winner: "rival", path: "model" });
          break;
        case "sk-won-conquest":
          expect(f.match.outcome).toMatchObject({ winner: "you", path: "conquest" });
          break;
        case "sk-lost-conquest":
          expect(f.match.outcome).toMatchObject({ winner: "rival", path: "conquest" });
          break;
        default:
          throw new Error(`no expectations for ${p.name}`);
      }
    });
  }

  // the war presets: a contract-valid frame, in the state each name promises
  for (const p of PRESETS.filter((x) => x.group === "war")) {
    it(`${p.name} produces a contract-valid frame in its state`, () => {
      const sim = new MockSim(PRESET_SEED);
      const res = applyPreset(sim, p.name);
      const f = sim.frame(0);
      checkFrame(f, p.name);
      const sel = f.bodies.find((b) => b.id === res.select) ?? null;
      const home = f.bodies.find((b) => b.is_home)!;
      switch (p.name) {
        case "war-start":
          expect(res.start).toBe("skirmish");
          break;
        case "war-slots-full":
          expect(sel?.orbital_slots?.used).toBe(sel?.orbital_slots?.total);
          break;
        case "war-building":
          expect(sel?.units?.some((u) => u.remaining_ticks !== null)).toBe(true);
          break;
        case "war-compose-win":
        case "war-compose-lose":
        case "war-compose-stale": {
          const c = res.composer!;
          const pv = sim.preview({ type: "send_fleet", origin: c.origin!, target: c.target!, ships: c.forces!.ships, troops: c.forces!.troops });
          expect(pv.ok).toBe(true);
          if (!pv.ok) break;
          const fc = forecastOf(pv.preview.forecast)!;
          if (p.name === "war-compose-win") expect(fc.result).toBe("occupation");
          if (p.name === "war-compose-lose") expect(fc.result).toBe("repelled_in_orbit");
          if (p.name === "war-compose-stale") expect(fc.stale).toBe(true);
          break;
        }
        case "war-fleet":
          expect(f.transits.filter((t) => t.kind === "fleet" && t.owner === "you")).toHaveLength(2);
          break;
        case "war-incoming":
          expect(f.transits.some((t) => t.kind === "fleet" && t.owner === "rival" && f.bodies.find((b) => b.id === t.destination)?.owner === "you")).toBe(true);
          expect(res.announce).toBe(true);
          break;
        case "war-blockading":
          expect(sel?.contest).toMatchObject({ attacker: "you", stage: "blockade" });
          break;
        case "war-holding":
          expect(sel?.contest).toMatchObject({ attacker: "you", stage: "hold" });
          break;
        case "war-besieged":
          expect(sel?.contest).toMatchObject({ attacker: "rival", stage: "hold" });
          expect(sel?.owner).toBe("you");
          break;
        case "war-relief":
          expect(sel?.contest?.attacker).toBe("rival");
          expect(f.transits.some((t) => t.owner === "you" && t.destination === res.select && t.arrive_tick - f.tick < 12)).toBe(true);
          break;
        case "war-captured":
          expect(sel?.owner).toBe("you");
          expect(sel?.pacifying_ticks).not.toBeNull();
          break;
        case "war-collapse":
          expect(f.collapse).not.toBeNull();
          expect(home.owner).toBe("rival");
          break;
        case "war-rival-collapse":
          expect(f.rival!.collapse).not.toBeNull();
          expect(sel?.owner).toBe("you");
          break;
        case "war-relocating":
          expect(f.collapse).not.toBeNull();
          expect(sel?.relocate?.enabled).toBe(false);
          expect(res.relocation?.body).toBe(res.select);
          break;
        case "war-won-conquest":
          expect(f.match.outcome).toMatchObject({ winner: "you", path: "conquest" });
          expect(f.events.some((e) => e.kind === "rival_collapse_started")).toBe(true);
          break;
        case "war-lost-conquest":
          expect(f.match.outcome).toMatchObject({ winner: "rival", path: "conquest" });
          expect(f.events.some((e) => e.kind === "collapse_started")).toBe(true);
          break;
        default:
          throw new Error(`no expectations for ${p.name}`);
      }
    });
  }

  // the mind presets are skirmishes too; their states are checked in mind.test.ts
  for (const p of PRESETS.filter((x) => x.group === "mind")) {
    it(`${p.name} produces a contract-valid frame`, () => {
      const sim = new MockSim(PRESET_SEED);
      applyPreset(sim, p.name);
      checkFrame(sim.frame(0), p.name);
    });
  }

  it("stops stepping once the match is decided", () => {
    const sim = new MockSim(PRESET_SEED);
    applyPreset(sim, "sk-lost-model");
    const before = sim.frame(0);
    sim.step(30);
    expect(sim.frame(0).tick).toBe(before.tick);
  });
});
