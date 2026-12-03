/**
 * The contract, read as rules a skirmish or table frame must keep. Shared by
 * the preset tests; not a test file itself.
 */
import { expect } from "vitest";
import type { Body, EventKind, ExpeditionOption, Frame, SalvoResult } from "../contract";
import { normalizeFrame } from "../normalize";

const OWNERS = new Set([null, "you", "rival"]);
const SITES = new Set(["dormant_array", "deep_vein", "tidal_furnace"]);
const TRANSIT_KINDS = new Set(["survey", "claim", "pacify", "raid", "assault", "fleet", "strike"]);
/** Strike events: they carry the salvo's craft and its numbers (launched only, on a launch). */
const STRIKE_LAUNCHES: ReadonlySet<EventKind> = new Set<EventKind>(["strike_launched", "rival_strike_launched"]);
const STRIKE_ARRIVALS: ReadonlySet<EventKind> = new Set<EventKind>(["strike_intercepted", "strike_landed", "strike_disarmed", "world_crippled", "world_destroyed"]);

/**
 * Event kinds whose text may say "rival" at a table because it is about no
 * specific player (stage 8). None in the mock: every sentence that mentioned
 * the rival names the player at three or four seats.
 */
const RIVAL_WORDING_EXEMPT: ReadonlySet<string> = new Set<string>([]);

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
  "player_defeated",
  "foreign_world_captured",
  "foreign_capital_fell",
  "exchange_made",
  "siege_withdrawn",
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
  "owner_id",
  "defence",
  "intel_tick",
  "last_salvo",
  "crippled",
];

/** A public salvo result: numbers that add up, and a result they bear out. */
function checkSalvo(s: SalvoResult, f: Frame, where: string): void {
  expect(s.tick, `${where}: a salvo arrived, not ahead`).toBeLessThanOrEqual(f.tick);
  expect(f.players.some((p) => p.id === s.by_id), `${where}: by_id is a seat`).toBe(true);
  expect(["cripple", "destroy"]).toContain(s.yield);
  expect(s.intercepted + s.landed, `${where}: salvo numbers`).toBeLessThanOrEqual(s.launched);
  switch (s.result) {
    case "disarmed":
      expect([s.intercepted, s.landed], `${where}: a disarmed salvo neither hits nor is stopped`).toEqual([0, 0]);
      break;
    case "stopped":
      expect([s.intercepted, s.landed], `${where}: stopped`).toEqual([s.launched, 0]);
      break;
    case "crippled":
    case "destroyed":
      expect(s.intercepted + s.landed, `${where}: every warhead met`).toBe(s.launched);
      expect(s.landed, `${where}: something landed`).toBeGreaterThan(0);
      if (s.result === "destroyed") expect(s.yield === "destroy" && s.landed >= 2, `${where}: destroyed takes two of the destroy yield`).toBe(true);
      else expect(s.yield === "cripple" || s.landed < 2, `${where}: crippled`).toBe(true);
      break;
    default:
      throw new Error(`${where}: unknown salvo result ${String(s.result)}`);
  }
}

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
export function checkFrame(f: Frame, label: string, mode: "skirmish" | "full" = "skirmish"): void {
  expect(f.match.mode, label).toBe(mode);
  expect(f.match.winning_tier, label).toBe(mode === "full" ? 5 : 3);
  // the mock offers arsenals and salvos in the full match only, and only with someone to strike
  expect(f.match.strikes, `${label}: strikes exist in the full match with opponents`).toBe(mode === "full" && f.match.players > 1);
  expect(f.you, label).toBe(1);
  checkPlayers(f, label);
  expect(f.opening, label).toBeNull();
  if (f.match.outcome) {
    expect(["you", "rival"]).toContain(f.match.outcome.winner);
    expect(["model", "conquest"]).toContain(f.match.outcome.path);
    expect(f.match.outcome.tick).toBeLessThanOrEqual(f.tick);
    expect(f.match.outcome.winner === "you", `${label}: winner_id`).toBe(f.match.outcome.winner_id === 1);
    expect(f.match.outcome.worlds.map((w) => w.id), `${label}: every player's count`).toEqual(f.players.map((p) => p.id));
    // stage 8: a defeated player's count is 0, the viewer included
    for (const w of f.match.outcome.worlds) {
      if (f.players.find((p) => p.id === w.id)!.defeated) expect(w.worlds, `${label}: Sovereign ${w.id} defeated, 0 worlds`).toBe(0);
    }
  }

  // the leader among the undefeated opponents; null (as in the engine) once every one is out
  const r = f.rival;
  const standing = f.players.filter((p) => !p.you && !p.defeated);
  expect(r === null, `${label}: rival null only once every opponent is out`).toBe(standing.length === 0);
  if (r) {
    expect(standing.map((p) => p.id), `${label}: rival is standing`).toContain(r.id);
    expect(r.name.length).toBeGreaterThan(0);
    expect(r.worlds).toBeGreaterThanOrEqual(0);
    if (r.home !== null) expect(f.bodies.some((b) => b.id === r.home)).toBe(true);
    if (r.training) {
      const t = r.training;
      expect(t.target_tier).toBe(r.model.tier + 1);
      // progress and requirement are known together or not at all
      expect(t.progress_ticks === null, `${label}: rival progress known together`).toBe(t.required_ticks === null);
      if (t.progress_ticks !== null) expect(t.progress_ticks).toBeLessThanOrEqual(t.required_ticks!);
    }
  }

  const ids = new Set(f.bodies.map((b) => b.id));
  for (const b of f.bodies) {
    const where = `${label} · ${b.name}`;
    for (const k of BODY_KEYS) expect(b[k], `${where}: ${k} present`).not.toBeUndefined();
    expect(OWNERS.has(b.owner), where).toBe(true);
    expect(b.owner_id === null, `${where}: owner_id null iff owner null`).toBe(b.owner === null);
    if (b.owner !== null) expect(b.owner_id === 1, `${where}: owner_id 1 iff yours`).toBe(b.owner === "you");
    if (b.intel_tick !== null) expect(b.intel_tick, `${where}: intel_tick not ahead`).toBeLessThanOrEqual(f.tick);
    if (b.in_sensor_range || b.owner === "you") expect(b.intel_tick, `${where}: in view now`).toBe(f.tick);
    if (b.defence) expect(b.defence.orbital >= 0 && b.defence.surface >= 0, `${where}: defence`).toBe(true);
    if (b.owner === "you" && !b.destroyed) expect(b.defence, `${where}: your own defence is exact`).not.toBeNull();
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
  // stage 8: the suggestion is a world the viewer can relocate to now, in time; another's collapse suggests nothing
  const pick = f.collapse?.suggested ?? null;
  if (pick !== null) {
    const b = f.bodies.find((x) => x.id === pick);
    expect(b?.owner, `${label}: the suggested world is yours`).toBe("you");
    expect(b?.relocate?.enabled, `${label}: the suggested move is affordable now`).toBe(true);
    expect(b!.relocate!.ticks, `${label}: the suggested move ends before the collapse`).toBeLessThanOrEqual(f.collapse!.remaining_ticks);
  }
  if (f.rival?.collapse) expect(f.rival.collapse.suggested, `${label}: no suggestion for another's collapse`).toBeNull();
  // stage 8: the exchange exists in every skirmish and full match, a collapse included
  expect(f.exchange, `${label}: the exchange is never null outside the opening`).not.toBeNull();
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
      expect(b.contest.attacker_id, `${where}: the attacker is not the holder`).not.toBe(b.owner_id);
      expect(b.contest.attacker === "you", `${where}: attacker_id 1 iff you`).toBe(b.contest.attacker_id === 1);
      expect(b.contest.hold_ticks === null, `${where}: hold length only in a hold`).toBe(b.contest.stage !== "hold");
      if (b.contest.hold_ticks !== null) expect(b.contest.remaining_ticks!).toBeLessThanOrEqual(b.contest.hold_ticks);
    }
    if (b.pacifying_ticks !== null) expect(b.pacifying_ticks).toBeGreaterThan(0);
    // escalation and friction: where strikes do not exist, no interception, arsenal, strike or salvo; local stock only on your worlds cut off
    if (!f.match.strikes) {
      expect(b.interception, `${where}: no interception without strikes`).toBeNull();
      expect(b.arsenal, `${where}: no arsenal without strikes`).toBeNull();
      expect(b.strike, `${where}: no strike options without strikes`).toBeNull();
      expect(b.last_salvo, `${where}: no salvo without strikes`).toBeNull();
    }
    if (b.last_salvo) checkSalvo(b.last_salvo, f, where);
    if (b.crippled) expect(b.destroyed, `${where}: a dead world is not crippled`).toBe(false);
    if (b.local_stock) expect(b.owner === "you" && b.disconnected, `${where}: local stock only on your cut-off worlds`).toBe(true);
    if (b.overdrive) {
      const o = b.overdrive;
      expect(b.owner, `${where}: overdrive only on your worlds`).toBe("you");
      expect(o.enabled, `${where}: overdrive enabled iff no reason`).toBe(o.reason === null);
      expect(o.delta === null, `${where}: a delta exactly while overdrive can be switched`).toBe(!o.enabled);
      if (o.delta && !b.connected) expect(o.delta, `${where}: a cut-off world changes no gauge`).toEqual({ energy: 0, capacity: 0, throughput: 0 });
      if (o.would_unstall) {
        expect(o.on, `${where}: only switching on unstalls`).toBe(false);
        expect(o.delta!.throughput, `${where}: unstalling adds throughput`).toBeGreaterThan(0);
      }
    }
    if (b.interception !== null) expect(b.interception).toBeGreaterThanOrEqual(0);
  }
  for (const i of f.incidents) {
    expect(f.bodies.find((b) => b.id === i.body)?.owner, `${label}: incidents on your worlds`).toBe("you");
    expect(f.bodies.find((b) => b.id === i.body)?.contest, `${label}: no incident on a besieged world`).toBeNull();
    expect(i.responses.some((r) => r.id === i.default_response), `${label}: the default is offered`).toBe(true);
    expect(i.remaining_ticks).toBeGreaterThanOrEqual(0);
  }

  for (const t of f.transits) {
    expect(["you", "rival"]).toContain(t.owner);
    expect(t.owner === "you", `${label}: transit owner_id`).toBe(t.owner_id === 1);
    if (t.kind === "fleet" && t.owner === "you") expect(t.forces, `${label}: your fleet's forces are exact`).not.toBeNull();
    expect(TRANSIT_KINDS.has(t.kind)).toBe(true);
    expect(t.kind === "strike" ? t.strike !== null : t.strike === null, `${label}: a salvo, and only a salvo, carries warheads`).toBe(true);
    if (!f.match.strikes) expect(t.kind, `${label}: no salvo without strikes`).not.toBe("strike");
    expect(ids.has(t.origin) && ids.has(t.destination)).toBe(true);
    expect(t.arrive_tick).toBeGreaterThanOrEqual(t.depart_tick);
    if (t.owner === "rival") {
      // rival craft appear only inside your sensor range: somewhere near a world you own
      expect(f.bodies.some((b) => b.owner === "you")).toBe(true);
    }
  }

  const table = f.match.players > 2;
  for (const e of f.events) {
    expect(EVENT_KINDS.has(e.kind), `${label}: event kind ${e.kind}`).toBe(true);
    // stage 8: at a table of more than two, sentences name the player, never "the rival"
    if (table && !RIVAL_WORDING_EXEMPT.has(e.kind)) expect(e.text, `${label}: ${e.kind} names the player`).not.toMatch(/\brival\b/i);
    if (e.kind === "player_defeated") {
      expect(e.text, label).toBe(`Sovereign ${e.actor_id} was defeated.`);
      expect(e.target_id, `${label}: the captor is not the defeated`).not.toBe(e.actor_id);
    }
    expect(OWNERS.has(e.actor), `${label}: actor`).toBe(true);
    expect(e.actor_id === null, `${label}: actor_id null iff actor null`).toBe(e.actor === null);
    if (e.actor !== null) expect(e.actor === "you", `${label}: actor_id 1 iff you`).toBe(e.actor_id === 1);
    expect(/\b\d+ ticks?\b/.test(e.text), `${label}: no durations in "${e.text}"`).toBe(false);
    if (e.body !== null) expect(ids.has(e.body)).toBe(true);
    // strike events carry the salvo's craft and its numbers; no other event carries numbers
    const launch = STRIKE_LAUNCHES.has(e.kind);
    if (launch || STRIKE_ARRIVALS.has(e.kind)) {
      const s = e.strike;
      expect(s, `${label}: ${e.kind} carries the salvo's numbers`).not.toBeNull();
      expect(e.transit, `${label}: ${e.kind} names the salvo's craft`).not.toBeNull();
      if (!s) continue;
      expect(s.launched, `${label}: ${e.kind} launched`).toBeGreaterThan(0);
      if (launch) expect([s.intercepted, s.landed], `${label}: a launch has no outcome yet`).toEqual([null, null]);
      else {
        expect(s.intercepted !== null && s.landed !== null, `${label}: ${e.kind} has both outcome numbers`).toBe(true);
        expect(s.intercepted! + s.landed!, `${label}: ${e.kind} numbers`).toBeLessThanOrEqual(s.launched);
      }
    } else expect(e.strike, `${label}: ${e.kind} carries no salvo`).toBeNull();
  }

  if (f.match.players === 1) checkSolo(f, label);

  // normalising a whole frame changes nothing (normalize.ts does not carry match.players yet: see the dedicated test)
  const n = normalizeFrame(f);
  expect({ ...n, match: { ...n.match, players: f.match.players } }).toEqual(f);
}

/** Words no sim sentence in a solo game may use: a rival, an enemy, another sovereign, a table. */
const NOT_ALONE = /\b(rivals?|enem(y|ies)|opponents?|table)\b|\bSovereign [2-4]\b/i;

/**
 * Stage 9, a solo game: one seat, no rival, empty per-rival lists, the only
 * outcome a win by the model, nothing that needs another player, and no
 * sentence that mentions one.
 */
function checkSolo(f: Frame, label: string): void {
  const say = (where: string, text: string | null | undefined) => {
    if (text) expect(text, `${label}: ${where} says nothing of another player`).not.toMatch(NOT_ALONE);
  };
  expect(f.players.map((p) => p.id), `${label}: one seat`).toEqual([1]);
  expect(f.rival, `${label}: no rival`).toBeNull();
  expect(f.match.strikes, `${label}: nobody to strike`).toBe(false);
  expect(f.collapse, `${label}: nobody takes a capital`).toBeNull();
  if (f.match.outcome) {
    const o = f.match.outcome;
    expect([o.winner, o.path, o.winner_id], `${label}: the only outcome`).toEqual(["you", "model", 1]);
    expect(o.worlds.map((w) => w.id), `${label}: one count`).toEqual([1]);
  }
  for (const b of f.bodies) {
    const where = `${b.name}`;
    expect(b.owner, `${label} · ${where}: never another's`).not.toBe("rival");
    expect([b.arsenal, b.strike, b.interception], `${label} · ${where}: no strike machinery`).toEqual([null, null, null]);
    expect(b.feeds_rival_compute ?? null, `${label} · ${where}: feeds no rival`).toBeNull();
    for (const i of b.infrastructure ?? []) {
      expect(i.kind, `${label} · ${where}: no arsenal`).not.toBe("strategic_arsenal");
      say(`${where} ${i.kind}`, i.upgrade?.reason);
      say(`${where} ${i.kind}`, i.description);
    }
    for (const o of [b.survey, b.claim, b.pacify]) say(`${where} option`, o?.reason);
    expect([b.raid, b.assault], `${label} · ${where}: nothing to raid or assault`).toEqual([null, null]);
  }
  for (const t of f.transits) expect(t.owner, `${label}: only your craft`).toBe("you");
  expect(f.research?.tracks.some((t) => t.kind === "strategic_ordnance") ?? false, `${label}: no ordnance to research`).toBe(false);
  for (const s of f.training_option?.blockers ?? []) say("training blocker", s);
  for (const o of f.exchange ?? []) say("exchange", o.reason);
  for (const e of f.events) {
    expect(e.kind.startsWith("rival_"), `${label}: no ${e.kind} alone`).toBe(false);
    say(`event ${e.kind}`, e.text);
  }
}

/** frame.players and frame.exchange, as the contract states them. */
function checkPlayers(f: Frame, label: string): void {
  expect(f.players.length, `${label}: one row per seat`).toBe(f.match.players);
  f.players.forEach((p, i) => {
    expect(p.id, `${label}: seat order`).toBe(i + 1);
    expect(p.you, label).toBe(p.id === f.you);
    expect(p.colour, `${label}: colour slots`).toBe(i);
    expect(p.name).toBe(`Sovereign ${p.id}`);
    expect(p.defeated, `${label}: defeated_tick with defeat`).toBe(p.defeated_tick !== null);
    if (p.you) {
      expect(p.training, label).toBeNull();
      expect(p.personality, label).toBeNull();
    }
    if (p.home !== null) expect(f.bodies.some((b) => b.id === p.home)).toBe(true);
  });
  if (f.rival) {
    const row = f.players.find((p) => p.id === f.rival!.id);
    expect(row && !row.you, `${label}: the rival is a seat`).toBe(true);
  }
  if (f.exchange) {
    expect(f.exchange.length, `${label}: six offers`).toBe(6);
    for (const o of f.exchange) {
      expect(o.give, label).not.toBe(o.get);
      expect(o.rate).toBe(5);
      expect(o.enabled, `${label}: enabled iff no reason`).toBe(o.reason === null);
      if (!o.enabled) expect(o.max).toBe(0);
    }
  }
  if (f.relocation) expect(f.bodies.some((b) => b.id === f.relocation!.destination && b.owner === "you")).toBe(true);
}
