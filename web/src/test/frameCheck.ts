/**
 * The contract, read as rules a skirmish or table frame must keep. Held
 * against the real engine's frames (sim/frames.test.ts); not a test file
 * itself. Stage 10: it also refuses every
 * field and sentence the stage removed (capital, collapse, relocation,
 * overdrive, the nexus and the relay family).
 */
import { expect } from "vitest";
import type { Body, Contest, EventKind, ExpeditionOption, Frame, Infra, Level3, Material, SalvoResult } from "../sim/contract";
import { normalizeFrame } from "../sim/normalize";

const LEVELS: readonly Level3[] = ["low", "medium", "high"];
const MATERIAL_ORDER: readonly Material[] = ["common", "volatiles", "rare"];
/** Stage 10: no sentence may say these. */
export const REMOVED_WORDS = /\b(capital|collapse|relocat\w*|nexus|overdrive)\b/i;
/** Stage 10C: the relay is built in; no sentence tells the player to build one. */
export const BUILD_A_RELAY = /\b(build|raise|upgrade|repair)\b[^.]*\brelay\b/i;
/** Fields stage 10 removed, wherever they were. */
const REMOVED_BODY_KEYS = ["is_capital", "relocate", "overdrive"] as const;
const REMOVED_FRAME_KEYS = ["collapse", "relocation"] as const;
const REMOVED_FAMILIES = ["command_nexus", "relay_uplink", "sensor_array", "harvest_platform", "ground_defense_site"] as const;
/** Keys whose strings are names or ids, not sentences. */
const NOT_SENTENCES = new Set(["name", "kind", "target_name", "tier_name", "material", "give", "get", "stat", "status", "intel", "owner", "attacker", "actor", "tone", "stage", "result", "limiter", "yield", "id", "default_response", "agent", "track", "unit", "mode", "path", "winner", "personality"]);

/** Every sentence in a frame: each string not under a name or id key. */
export function sentences(v: unknown, key = "", out: Array<{ at: string; text: string }> = []): Array<{ at: string; text: string }> {
  if (typeof v === "string") {
    if (!NOT_SENTENCES.has(key)) out.push({ at: key, text: v });
  } else if (Array.isArray(v)) {
    for (const x of v) sentences(x, key, out);
  } else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) sentences(x, k, out);
  }
  return out;
}

/** Stage 10's refusals, for any frame (the opening included): removed fields, families and words. */
export function checkStage10(f: Frame, label: string): void {
  for (const k of REMOVED_FRAME_KEYS) expect(k in f, `${label}: frame.${k} is gone`).toBe(false);
  for (const p of f.players) expect("collapse" in p || "capital" in p, `${label}: no collapse or capital on players`).toBe(false);
  if (f.rival) expect("collapse" in f.rival, `${label}: no collapse on the rival`).toBe(false);
  for (const b of f.bodies) {
    const where = `${label} · ${b.name}`;
    for (const k of REMOVED_BODY_KEYS) expect(k in b, `${where}: body.${k} is gone`).toBe(false);
    if (b.traits) {
      const y = b.traits.yields;
      expect(y, `${where}: yields with traits`).toBeTruthy();
      for (const m of MATERIAL_ORDER) expect(LEVELS, `${where}: yields.${m}`).toContain(y[m]);
      const best = Math.max(...MATERIAL_ORDER.map((m) => LEVELS.indexOf(y[m])));
      expect(b.traits.richness, `${where}: richness is the best of the yields`).toBe(LEVELS[best]);
    }
    const infra = b.infrastructure ?? [];
    for (const i of infra) {
      expect(REMOVED_FAMILIES as readonly string[], `${where}: no ${i.kind}`).not.toContain(i.kind);
      const min = i.orbital ? 2 : i.kind === "strategic_arsenal" ? 3 : i.kind === "ascension_complex" ? 4 : 1;
      expect(i.min_level, `${where}: ${i.kind} first level`).toBe(min);
      expect(i.max_level, `${where}: ${i.kind} cap`).toBeLessThanOrEqual(4);
      if (i.level > 0) expect(i.level).toBeGreaterThanOrEqual(min);
      if (i.upgrade?.enabled) {
        const next = Math.max(min, i.level + 1);
        expect(next, `${where}: ${i.kind} upgrade`).toBeLessThanOrEqual(Math.min(f.model.tier, i.max_level));
      }
      checkRecycle(i, b, where, f.opening !== null);
    }
    // mining exactly on owned worlds with a built mine
    const mine = infra.find((i) => i.kind === "mining_site");
    const hasMine = b.owner === "you" && !b.destroyed && !!mine && mine.level >= 1;
    expect(b.mining !== null, `${where}: mining exactly with a mine of yours`).toBe(hasMine);
    if (b.mining) {
      expect(b.mining.map((o) => o.material), `${where}: three options in order`).toEqual([...MATERIAL_ORDER]);
      expect(b.mining.filter((o) => o.active).length, `${where}: exactly one active`).toBe(1);
      for (const o of b.mining) {
        expect(o.enabled, `${where}: mining enabled iff no reason`).toBe(o.reason === null);
        for (const m of MATERIAL_ORDER) {
          const n = o.income[m];
          expect(Number.isInteger(n) && n >= 0, `${where}: whole income`).toBe(true);
        }
      }
      const on = b.mining.find((o) => o.active)!;
      if (mine?.effect) expect(mine.effect.stat, `${where}: the mine's effect is its focus`).toBe(on.material);
    }
    // stage 10C: berths count the orbital installations built or under way, never a relay
    if (b.orbital_slots && b.infrastructure) {
      const used = b.infrastructure.filter((i) => i.orbital && (i.level > 0 || i.project !== null)).length;
      expect(b.orbital_slots.used, `${where}: berths used`).toBe(used);
    }
  }
  for (const t of sentences(f)) {
    expect(t.text, `${label}: ${t.at} says nothing removed`).not.toMatch(REMOVED_WORDS);
    expect(t.text, `${label}: ${t.at} never asks for a relay`).not.toMatch(BUILD_A_RELAY);
  }
}

/** Infra.recycle: on every built installation of the player's, never on level 0; a teardown under way carries its data. */
/** Families the opening never builds (the homeworld’s military works): built, but never recyclable there. */
const OPENING_FIXED: ReadonlySet<string> = new Set(["military_works"]);

function checkRecycle(i: Infra, b: Body, where: string, opening: boolean): void {
  const r = i.recycle;
  const recyclable = b.owner === "you" && i.level >= 1 && !(opening && OPENING_FIXED.has(i.kind));
  expect(r !== null, `${where} ${i.kind}: recycle exactly on a built installation`).toBe(recyclable);
  if (i.project?.kind === "recycle") expect(r, `${where} ${i.kind}: a teardown carries its recycle data`).not.toBeNull();
  if (!r) return;
  expect(r.enabled, `${where} ${i.kind}: recycle enabled iff no reason`).toBe(r.reason === null);
  expect(r.ticks).toBeGreaterThanOrEqual(0);
  for (const m of MATERIAL_ORDER) expect(Number.isInteger(r.refund[m]) && r.refund[m] >= 0, `${where} ${i.kind}: whole refund`).toBe(true);
}

const OWNERS = new Set([null, "you", "rival"]);
const SITES = new Set(["dormant_array", "deep_vein", "tidal_furnace"]);
const TRANSIT_KINDS = new Set(["survey", "claim", "pacify", "raid", "assault", "fleet", "strike"]);
/** Strike events: they carry the salvo's craft and its numbers (launched only, on a launch). */
const STRIKE_LAUNCHES: ReadonlySet<EventKind> = new Set<EventKind>(["strike_launched", "rival_strike_launched"]);
const STRIKE_ARRIVALS: ReadonlySet<EventKind> = new Set<EventKind>(["strike_intercepted", "strike_landed", "strike_disarmed", "world_crippled", "world_destroyed"]);

/**
 * Event kinds whose text may say "rival" at a table because it is about no
 * specific player (stage 8). None: every sentence that mentioned the rival
 * names the player at three or four seats.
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
  "training_relay_located",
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
  "rival_fleet_sighted",
  "warhead_built",
  "strike_launched",
  "rival_strike_launched",
  "strike_intercepted",
  "strike_landed",
  "strike_disarmed",
  "world_crippled",
  "world_destroyed",
  "incident_opened",
  "incident_resolved",
  "incident_defaulted",
  "world_disconnected",
  "world_reconnected",
  "local_stock_delivered",
  "player_defeated",
  "foreign_world_captured",
  "exchange_made",
  "siege_withdrawn",
  "infra_recycled",
  "mining_changed",
  // stage 12
  "battle_started",
  "battle_round",
  "battle_reinforced",
  "battle_retreat",
  "stance_changed",
]);

/** Stage 12: battle notices that always name their stage in `data`. */
const BATTLE_NOTICES: ReadonlySet<EventKind> = new Set<EventKind>(["battle_started", "battle_round", "battle_reinforced", "stance_changed"]);
const STANCES: ReadonlySet<string> = new Set(["steady", "press"]);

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
  "forces",
  "orbital_slots",
  "units",
  "contest",
  "pacifying_ticks",
  "destroyed",
  "arsenal",
  "strike",
  "interception",
  "disconnected",
  "local_stock",
  "feeds_rival_compute",
  "owner_id",
  "defence",
  "intel_tick",
  "last_salvo",
  "crippled",
  "mining",
  "retooling_ticks",
];

/**
 * Stage 12: a contest as the contract states it. A battle (and only a battle)
 * has its engagement; the hold's clock and length come together (a relief
 * battle may run alongside a hold); the holder attacks only in a battle to
 * relieve its world; orders only for a party, the retreat only for the
 * attacker, the stance changeable only while a battle runs, a landing order
 * only after one failed with the escorts still in orbit.
 */
function checkContest(c: Contest, b: Body, f: Frame, ids: ReadonlySet<number>, where: string): void {
  expect(["orbit_battle", "surface_battle", "blockade", "hold"]).toContain(c.stage);
  const battle = c.stage === "orbit_battle" || c.stage === "surface_battle";
  expect(c.engagement !== null, `${where}: an engagement iff a battle`).toBe(battle);
  expect(c.remaining_ticks === null, `${where}: the hold's clock and its length together`).toBe(c.hold_ticks === null);
  if (c.stage === "hold") expect(c.remaining_ticks, `${where}: a hold has its clock`).not.toBeNull();
  if (c.stage === "blockade") expect(c.hold_ticks, `${where}: no hold in a blockade`).toBeNull();
  if (c.hold_ticks !== null) expect(c.remaining_ticks!).toBeLessThanOrEqual(c.hold_ticks);
  if (c.attacker_id === b.owner_id) expect(battle, `${where}: the holder attacks only to relieve its world`).toBe(true);
  expect(c.attacker === "you", `${where}: attacker_id 1 iff you`).toBe(c.attacker_id === 1);
  if (c.forces) expect(c.forces.ships >= 0 && c.forces.troops >= 0, `${where}: attacking forces`).toBe(true);
  const e = c.engagement;
  if (e) {
    expect(e.stage, `${where}: the engagement's stage`).toBe(c.stage === "orbit_battle" ? "orbit" : "surface");
    expect(e.round_ticks, `${where}: rounds take time`).toBeGreaterThan(0);
    expect(e.next_round_ticks >= 0 && e.next_round_ticks <= e.round_ticks, `${where}: the next round within one round`).toBe(true);
    expect([e.attacker.id, e.defender.id === c.attacker_id], `${where}: the sides`).toEqual([c.attacker_id, false]);
    expect(e.attacker.fixed, `${where}: an attacker brings no fixed defences`).toBe(0);
    if (e.defender.id !== b.owner_id) expect(e.defender.fixed, `${where}: fixed defences fire only for the holder`).toBe(0);
    for (const side of [e.attacker, e.defender]) {
      expect(side.units >= 0 && side.units_at_start >= 0 && side.fixed >= 0, `${where}: side numbers`).toBe(true);
      expect(side.strength, `${where}: strength includes fixed`).toBeGreaterThanOrEqual(side.fixed);
      expect(STANCES.has(side.stance), `${where}: stance`).toBe(true);
    }
    expect(e.rounds, `${where}: rounds`).toBeGreaterThanOrEqual(0);
    expect(e.last_round === null, `${where}: a last round once one is fought`).toBe(e.rounds === 0);
    expect(["attacker", "defender"]).toContain(e.forecast.winner);
    expect(e.forecast.ticks, `${where}: the forecast counts from the next round`).toBeGreaterThanOrEqual(e.next_round_ticks);
    expect((e.forecast.ticks - e.next_round_ticks) % e.round_ticks, `${where}: the forecast in whole rounds`).toBe(0);
    if (c.forces) expect(e.attacker.units, `${where}: the attacking line is the attacking forces`).toBe(e.stage === "orbit" ? c.forces.ships : c.forces.troops);
  }
  const party = c.attacker_id === 1 || (e ? e.defender.id === 1 : b.owner === "you");
  expect(c.options !== null, `${where}: orders iff a party`).toBe(party);
  const o = c.options;
  if (!o) return;
  expect(o.retreat !== null, `${where}: retreat for the attacker only`).toBe(c.attacker_id === 1);
  if (o.retreat) {
    if (o.retreat.enabled) {
      expect(o.retreat.reason, `${where}: an enabled retreat carries no reason`).toBeNull();
      expect(ids.has(o.retreat.destination!) && o.retreat.destination !== b.id, `${where}: the retreat goes to another world`).toBe(true);
      expect(o.retreat.ticks, `${where}: the retreat takes time`).toBeGreaterThan(0);
    } else expect(typeof o.retreat.reason, `${where}: a disabled retreat says why`).toBe("string");
  }
  expect(o.stance.enabled, `${where}: the stance changes only in a battle`).toBe(!!e && !f.match.outcome);
  if (o.stance.enabled) expect(o.stance.reason, where).toBeNull();
  else expect(typeof o.stance.reason, `${where}: a fixed stance says why`).toBe("string");
  if (e) expect(o.stance.current, `${where}: the stance in force`).toBe(c.attacker_id === 1 ? e.attacker.stance : e.defender.stance);
  if (o.land) expect([e, c.attacker_id, c.stage], `${where}: a landing order after a failed landing, escorts in orbit`).toEqual([null, 1, "blockade"]);
}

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
  // arsenals and salvos exist in the full match only, and only with someone to strike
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
      expect(b.id, `${where}: never its holder's homeworld`).not.toBe(f.players.find((p) => p.id === b.owner_id)?.home ?? -1);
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

  // the war, as the contract's comments state it. Stage 10: the exchange is the player's, never null outside the opening
  expect(f.exchange, `${label}: the exchange is never null outside the opening`).not.toBeNull();
  // Homeworld loss eliminates the seat even if it still had other colonies.
  const me = f.players.find((p) => p.you)!;
  if (f.match.players > 1 && !me.defeated) expect(f.bodies.some((b) => b.is_home && b.owner === "you"), `${label}: an undefeated viewer holds their homeworld`).toBe(true);
  if (me.defeated) expect(f.bodies.some((b) => b.owner === "you"), `${label}: a defeated viewer holds none`).toBe(false);
  for (const p of f.players) if (p.defeated && !p.you) expect(f.bodies.some((b) => b.owner_id === p.id), `${label}: Sovereign ${p.id} is out and holds none`).toBe(false);
  if (f.match.outcome?.path === "conquest" && f.match.outcome.winner === "you") expect(f.bodies.some((b) => b.is_home && b.owner === "you"), `${label}: the conqueror holds their homeworld`).toBe(true);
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
    if (b.contest) checkContest(b.contest, b, f, ids, where);
    // stage 12: a mine retooling produces nothing (its world's mining income reads zero)
    if (b.retooling_ticks !== null) {
      expect(b.owner, `${where}: retooling only on your worlds`).toBe("you");
      expect(b.retooling_ticks, `${where}: retooling counts down`).toBeGreaterThan(0);
      const mine = b.infrastructure?.find((i) => i.kind === "mining_site");
      expect(mine?.effect?.current ?? 0, `${where}: a retooling mine yields nothing`).toBe(0);
    }
    for (const m of b.mining ?? []) expect(m.retool_ticks === 0, `${where}: mine switch time`).toBe(m.active || !!f.research?.tracks.some(t => t.completed.includes("economy_2_alt")));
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
    // stage 10C: the relay works from the claim; a world of yours is online unless a raid or a blockade cut it
    if (b.owner === "you" && !b.destroyed) expect(b.relay, `${where}: your relay is known`).not.toBeNull();
    if (b.interception !== null) expect(b.interception).toBeGreaterThanOrEqual(0);
  }
  for (const i of f.incidents) {
    expect(f.bodies.find((b) => b.id === i.body)?.owner, `${label}: incidents on your worlds`).toBe("you");
    // stage 12: an orbit battle is not a siege (the world stays connected until orbit falls)
    const c = f.bodies.find((b) => b.id === i.body)?.contest ?? null;
    expect(c === null || c.stage === "orbit_battle", `${label}: no incident on a besieged world`).toBe(true);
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
      expect(e.target_id, `${label}: the taker is not the defeated`).not.toBe(e.actor_id);
    }
    if (e.kind === "infra_recycled") expect(e.text, `${label}: a recycle names its refund`).toMatch(/Recovered /);
    // stage 12: structured detail. Battle notices name their stage (a round its losses); a mine its material; a retreat may carry neither
    const d = e.data;
    if (BATTLE_NOTICES.has(e.kind)) {
      expect(d !== null && "stage" in d, `${label}: ${e.kind} names its stage`).toBe(true);
      expect(e.text, `${label}: ${e.kind} names both sides`).toMatch(/ facing /);
    }
    if (e.kind === "battle_round") expect(d && "stage" in d ? [typeof d.attacker_lost, typeof d.defender_lost] : null, `${label}: a round's losses`).toEqual(["number", "number"]);
    if (e.kind === "mining_changed") expect(d !== null && "material" in d, `${label}: mining_changed names its material`).toBe(true);
    if (d && "stage" in d && e.kind !== "battle_round" && e.kind !== "battle_retreat") expect([d.attacker_lost, d.defender_lost], `${label}: losses only on rounds`).toEqual([undefined, undefined]);
    if (d && "material" in d) expect(e.kind, `${label}: a material only on mining_changed`).toBe("mining_changed");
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
  checkStage10(f, label);

  expectNormalizes(f);
}

/**
 * Normalising a whole frame changes nothing (normalize.ts does not carry
 * match.players yet: see the dedicated test).
 */
export function expectNormalizes(f: Frame): void {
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
  expect(f.research?.tracks.some((t) => t.kind === "military") ?? false, `${label}: no ordnance to research`).toBe(false);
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
    // the engine names the viewer of a game alone "You" (stage 13 note: the contract says "Sovereign N")
    if (p.you && f.players.length === 1) expect([`Sovereign ${p.id}`, "You"]).toContain(p.name);
    else expect(p.name).toBe(`Sovereign ${p.id}`);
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
      expect(o.rate).toBe(f.research?.tracks.some(t => t.completed.includes("economy_3_alt")) ? 3 : 5);
      expect(o.enabled, `${label}: enabled iff no reason`).toBe(o.reason === null);
      if (!o.enabled) expect(o.max).toBe(0);
    }
  }
}
