/**
 * Reading the war from the frame: forces, forecasts, sieges, capitals and
 * collapse. Pure. Every number comes from the frame or a preview; these
 * functions only choose which of the sim's numbers to show and say what a
 * forecast means for the order it belongs to.
 *
 * Unknown stays unknown: NaN (normalize's "not stated") and null read as
 * nothing to say, never as zero.
 */
import type { BattleForecast, Body, Contest, Forces, Frame, Owner, StageForecast, StrikeForecast, Transit } from "../sim/contract";
import { exchangeCover, type Cover } from "./exchange";

export const known = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n);

export const NO_FORCES: Forces = { ships: 0, troops: 0 };

export function hasForces(f: Forces | null | undefined): f is Forces {
  return !!f && known(f.ships) && known(f.troops) && f.ships + f.troops > 0;
}

/** "4 warships and 6 ground forces"; "2 warships"; "6 ground forces". */
export function manifest(f: Forces): string {
  const ships = `${f.ships} ${f.ships === 1 ? "warship" : "warships"}`;
  const troops = `${f.troops} ground ${f.troops === 1 ? "force" : "forces"}`;
  if (f.troops === 0) return ships;
  if (f.ships === 0) return troops;
  return `${ships} and ${troops}`;
}

/** A strike forecast (launch_strike) rather than a battle: it counts warheads, not stages. */
export function isStrikeForecast(f: BattleForecast | StrikeForecast | null | undefined): f is StrikeForecast {
  return !!f && "launched" in f && "landing" in f;
}

/** A battle forecast with something in it. An old engine's assault carries an empty placeholder (no stages, no summary): that is none, and so is a strike's. */
export function forecastOf(f: BattleForecast | StrikeForecast | null | undefined): BattleForecast | null {
  if (!f || isStrikeForecast(f)) return null;
  if (!f.orbit && !f.surface && !f.summary) return null;
  return f;
}

/**
 * What a fleet order is for, from where it goes. Older engines reused their
 * forecast results for raids ("blockade" when one lands) and for relief
 * ("occupation" with no hold when it succeeds), so the verdict needs this.
 * Newer engines say so outright ("relay_cut", "relieved", "blockade_broken").
 */
export type Purpose = "attack" | "relief" | "reinforce" | "withdraw" | "flyby";

export function purposeOf(f: Pick<Frame, "bodies">, origin: number | null, target: number | null): Purpose | null {
  if (target === null) return null;
  const t = f.bodies.find((b) => b.id === target);
  const o = origin === null ? null : f.bodies.find((b) => b.id === origin);
  if (!t) return null;
  const leaving = !!o && o.contest?.attacker === "you";
  if (t.owner === "you") {
    if (t.contest && t.contest.attacker !== "you") return "relief";
    return leaving ? "withdraw" : "reinforce";
  }
  if (t.owner === "rival") return "attack";
  return "flyby";
}

export type VerdictTone = "win" | "partial" | "loss";

export interface Verdict {
  tone: VerdictTone;
  /** A few plain words. The numbers are shown beside it, and the sim's own sentence under it. */
  title: string;
}

/**
 * The plain verdict of a forecast, by what the order is for. The explicit
 * results come first; the older, reused ones are still read for engines that
 * send them.
 */
export function verdictOf(f: BattleForecast, purpose: Purpose | "raid"): Verdict {
  switch (f.result) {
    case "relay_cut":
      return { tone: "win", title: "The raid lands; the relay is cut" };
    case "relieved":
      return { tone: "win", title: "Relieves the world" };
    case "blockade_broken":
      return { tone: "partial", title: "Breaks the blockade; their troops stay ashore" };
    case "repelled_in_orbit":
      return purpose === "raid" ? { tone: "loss", title: "The raid is turned back" } : { tone: "loss", title: "Lost in orbit" };
    case "occupation":
      if (purpose === "raid") return { tone: "win", title: "The raid lands" };
      return purpose === "relief" ? { tone: "win", title: "Relieves the world" } : { tone: "win", title: "Lands; the hold begins" };
    case "blockade":
      if (purpose === "raid") return { tone: "win", title: "The raid lands" };
      return purpose === "relief" ? { tone: "win", title: "Wins back orbit" } : { tone: "partial", title: "Takes orbit; a blockade, no landing" };
    case "repelled_on_surface":
      return purpose === "relief" ? { tone: "partial", title: "Wins back orbit; they keep the surface" } : { tone: "partial", title: "Takes orbit; the landing fails" };
    case "unknown":
      return { tone: "partial", title: "Unknown: their defences have never been seen" };
  }
}

/**
 * Whom a fleet fights at each stage, by player id, so a table can name them.
 * The sim's rule for a three-party siege: an arriving fleet fights whoever
 * holds orbit; on the surface, the occupier's troops when you relieve your
 * own world, otherwise the world's holder and its garrison. Null where no
 * player is there (a remnant's surface, or a stage nobody holds).
 */
export function forecastSides(
  target: Pick<Body, "owner" | "owner_id" | "contest">,
  purpose: Purpose | "raid",
): { orbit: number | null; surface: number | null } {
  const c = target.contest;
  const besieger = c && c.attacker !== "you" ? c.attacker_id : null;
  const holder = target.owner === "rival" ? target.owner_id : null;
  if (purpose === "relief") return { orbit: besieger, surface: c?.stage === "hold" ? besieger : null };
  return { orbit: besieger ?? holder, surface: holder };
}

/** Whether a forecast rests on a defence the player has never seen (say "unknown", steer to a survey). */
export function unknownDefence(f: BattleForecast): boolean {
  return f.result === "unknown" || f.orbit?.defence_known === false || f.surface?.defence_known === false;
}

export interface StageRow {
  key: "orbit" | "landing";
  /** The sim's stage, or null when nothing defends it (orbit) or nothing lands (landing). */
  stage: StageForecast | null;
  /** True when the fleet passes this stage without a fight. */
  unopposed: boolean;
  /** False when the order never gets here (orbit lost, or no troops aboard). */
  reached: boolean;
}

/** The forecast as a short timeline: orbit, then landing. The hold is the forecast's own `hold_ticks`. */
export function stagesOf(f: BattleForecast, troops: number): StageRow[] {
  const orbitLost = f.result === "repelled_in_orbit";
  return [
    { key: "orbit", stage: f.orbit, unopposed: !f.orbit && !orbitLost, reached: true },
    { key: "landing", stage: f.surface, unopposed: false, reached: !orbitLost && troops > 0 && !!f.surface },
  ];
}

/** "2 warships" lost, or null for none. */
export function lossLine(f: Forces): string | null {
  if (f.ships + f.troops === 0) return null;
  return manifest(f);
}

// ------------------------------------------------------------------ fleets

export function isFleet(t: Transit): boolean {
  return t.kind === "fleet";
}

/** A craft is hostile when it is a raid or assault, or a fleet bound for a world its owner does not hold. */
export function isAttack(t: Transit, f: Pick<Frame, "bodies">): boolean {
  if (t.kind === "raid" || t.kind === "assault") return true;
  if (t.kind !== "fleet") return false;
  const dest = f.bodies.find((b) => b.id === t.destination);
  return !!dest?.owner && dest.owner !== t.owner;
}

export interface Incoming {
  transit: Transit;
  body: Body;
  /** What it carries, when the sensors can read it. */
  theirs: Forces | null;
  /** What you have there now. */
  yours: Forces | null;
}

/** Rival attacks on your worlds that you can see, soonest first. */
export function incoming(f: Pick<Frame, "bodies" | "transits">): Incoming[] {
  const out: Incoming[] = [];
  for (const t of f.transits) {
    if (t.owner !== "rival" || (t.kind !== "fleet" && t.kind !== "assault")) continue;
    const body = f.bodies.find((b) => b.id === t.destination);
    if (!body || body.owner !== "you") continue;
    out.push({ transit: t, body, theirs: t.forces, yours: body.forces });
  }
  return out.sort((a, b) => a.transit.arrive_tick - b.transit.arrive_tick);
}

/** Worlds the player can send a fleet from: its own worlds with forces, and worlds its fleet is besieging (a withdrawal). */
export function origins(f: Pick<Frame, "bodies">): Array<{ body: Body; forces: Forces; besieging: boolean }> {
  const out: Array<{ body: Body; forces: Forces; besieging: boolean }> = [];
  for (const b of f.bodies) {
    if (b.contest?.attacker === "you" && hasForces(b.contest.forces)) out.push({ body: b, forces: b.contest.forces, besieging: true });
    else if (b.owner === "you" && hasForces(b.forces)) out.push({ body: b, forces: b.forces, besieging: false });
  }
  return out;
}

/** The forces available at an origin: stationed, or the besieging fleet's. */
export function availableAt(f: Pick<Frame, "bodies">, origin: number | null): Forces {
  if (origin === null) return NO_FORCES;
  return origins(f).find((o) => o.body.id === origin)?.forces ?? NO_FORCES;
}

/** Keep a fleet inside what the origin has. */
export function clampFleet(want: Forces, have: Forces): Forces {
  const c = (n: number, max: number) => Math.max(0, Math.min(Math.floor(n), max));
  return { ships: c(want.ships, have.ships), troops: c(want.troops, have.troops) };
}

/** The nearest origin with a warship to a target, for "attack this world": the shorthand's origin when the frame offers one. */
export function defaultOrigin(f: Pick<Frame, "bodies">, target: Body): number | null {
  const short = target.assault;
  if (short && origins(f).some((o) => o.body.id === short.origin)) return short.origin;
  const list = origins(f).filter((o) => o.forces.ships > 0 && o.body.id !== target.id);
  const free = list.find((o) => !o.besieging);
  // a fleet at a siege can only withdraw to a world you own (a relief, say), never strike elsewhere
  if (target.owner !== "you") return free?.body.id ?? null;
  return (free ?? list[0])?.body.id ?? null;
}

// ------------------------------------------------------------------ sieges

export interface Siege {
  body: Body;
  contest: Contest;
  /** "defending": the rival is at your world. "attacking": you are at theirs. */
  side: "defending" | "attacking";
}

export function sieges(f: Pick<Frame, "bodies">): Siege[] {
  const out: Siege[] = [];
  for (const b of f.bodies) {
    if (!b.contest) continue;
    out.push({ body: b, contest: b.contest, side: b.contest.attacker === "you" ? "attacking" : "defending" });
  }
  return out;
}

/** The hold's fraction done, when its length is known. */
export function holdProgress(c: Contest, holdTicks: number | null): number | null {
  if (c.stage !== "hold" || c.remaining_ticks === null || !holdTicks) return null;
  return Math.max(0, Math.min(1, 1 - c.remaining_ticks / holdTicks));
}

/** The hold's full length: longer at a capital. The sim gives the remaining ticks; the length is the largest remaining seen, so callers pass what they remember. */
export function holdLength(c: Contest, seen: number | undefined): number | null {
  if (c.stage !== "hold" || c.remaining_ticks === null) return null;
  return Math.max(seen ?? 0, c.remaining_ticks);
}

// ------------------------------------------------------------------ capitals

/**
 * The world that seats an owner's sovereign nexus. An engine that predates
 * the war sends no capitals at all: then the homeworlds are the seats.
 */
export function capitalOf(f: Pick<Frame, "bodies" | "rival">, owner: Owner): Body | null {
  const any = f.bodies.some((b) => b.is_capital);
  if (any) return f.bodies.find((b) => b.is_capital && b.owner === owner) ?? null;
  if (owner === "you") return f.bodies.find((b) => b.is_home && b.owner !== "rival") ?? null;
  const home = f.rival?.home;
  return home == null ? null : f.bodies.find((b) => b.id === home && b.owner === "rival") ?? null;
}

/**
 * Whether a world is a seat worth marking: only where there is someone to take
 * it (never in the opening). At a table `frame.rival` is null once every
 * opponent is out, so the match's seat count decides, not the rival.
 */
export function isCapital(f: Pick<Frame, "bodies" | "rival"> & { match?: Pick<Frame["match"], "players"> }, b: Body): boolean {
  if (f.match ? f.match.players < 2 : !f.rival) return false;
  const any = f.bodies.some((x) => x.is_capital);
  if (any) return b.is_capital;
  return (b.is_home && b.owner !== "rival") || (b.owner === "rival" && f.rival?.home === b.id);
}

/** Worlds the capital can move to now, cheapest wait first (all cost the same). */
/**
 * Worlds of yours that could take the capital: the engine's suggestion first
 * (`collapse.suggested`, stage 8), then those you can move to now.
 */
export function relocations(f: Pick<Frame, "bodies"> & { collapse?: Frame["collapse"] }): Body[] {
  const pick = f.collapse?.suggested ?? null;
  const rank = (b: Body) => (b.id === pick ? 2 : 0) + Number(b.relocate!.enabled);
  return f.bodies.filter((b) => b.owner === "you" && b.relocate).sort((a, b) => rank(b) - rank(a));
}

export interface CapitalMove {
  body: Body;
  /** The engine's own pick (`collapse.suggested`). */
  suggested: boolean;
  /** Refused for want of one material the exchange could buy. */
  cover: Cover | null;
}

/**
 * Where to move a fallen capital: the engine's suggestion; else a world you
 * can move to now; else one the exchange could make affordable; else the
 * first, whose panel says why not.
 */
export function capitalMove(f: Pick<Frame, "bodies" | "collapse" | "exchange" | "stockpiles">): CapitalMove | null {
  const seats = relocations(f);
  if (!seats.length) return null;
  const pick = suggestedSeat(f);
  if (pick) return { body: pick, suggested: true, cover: null };
  const ready = seats.find((b) => b.relocate!.enabled);
  if (ready) return { body: ready, suggested: false, cover: null };
  for (const b of seats) {
    const cover = exchangeCover(f, b.relocate!);
    if (cover) return { body: b, suggested: false, cover };
  }
  return { body: seats[0]!, suggested: false, cover: null };
}

/** The world the engine suggests for the capital, when it is still one of yours that can take it. */
export function suggestedSeat(f: Pick<Frame, "bodies" | "collapse">): Body | null {
  const id = f.collapse?.suggested ?? null;
  if (id === null) return null;
  const b = f.bodies.find((x) => x.id === id);
  return b && b.owner === "you" && b.relocate ? b : null;
}

type CapitalEvent = { kind: string; actor: Owner | null; target_id?: number | null };

/**
 * Whose capital a `capital_lost` event took. The event is only ever about the
 * viewer and one opponent (a fall between two others is
 * `foreign_capital_fell`). Engines with more players name the captor as the
 * actor and the loser in `target_id`; older ones named the loser as the actor
 * and sent no target.
 */
export function capitalLoser(e: CapitalEvent): Owner | null {
  if (e.target_id === undefined || e.target_id === null) return e.actor;
  return e.actor === "you" ? "rival" : "you";
}

/** Where your fallen capital is (a world of yours the rival now holds that was your seat), from the log. */
export function fallenCapital(f: Pick<Frame, "bodies">, events: ReadonlyArray<CapitalEvent & { body: number | null }>, side: Owner): Body | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    const loser = e.kind === "capital_lost" ? capitalLoser(e) : null;
    if (e.kind === "capital_lost" && e.body !== null && (loser === side || loser === null)) {
      const b = f.bodies.find((x) => x.id === e.body);
      if (b && b.owner !== side) return b;
      return null;
    }
    if ((e.kind === "capital_relocated" || (side === "you" ? e.kind === "collapse_averted" : e.kind === "rival_collapse_averted")) && (e.actor === side || e.actor === null)) return null;
  }
  return null;
}

type TableCapitalEvent = CapitalEvent & { body: number | null; actor_id?: number | null };

/**
 * Where an opponent's capital fell, at a table, and who took it: the latest
 * `capital_lost` or `foreign_capital_fell` whose `target_id` is that player,
 * unless they have since moved their seat or recovered. Null when the log
 * does not say (an older engine without `target_id`).
 */
export function fallenCapitalOf(
  f: Pick<Frame, "bodies">,
  events: ReadonlyArray<TableCapitalEvent>,
  player: number,
): { body: Body; by: number | null } | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if ((e.kind === "capital_lost" || e.kind === "foreign_capital_fell") && e.target_id === player && e.body !== null) {
      const b = f.bodies.find((x) => x.id === e.body);
      return b && b.owner_id !== player ? { body: b, by: e.actor_id ?? null } : null;
    }
    if ((e.kind === "capital_relocated" || e.kind === "rival_collapse_averted") && e.actor_id === player) return null;
  }
  return null;
}

/**
 * What the player knows of a world's defence, and how fresh it is:
 *  - "own": your world, exact;
 *  - "live": someone else's, in view now (`intel_tick` is the frame tick);
 *  - "seen": as last observed, `ago` ticks before the frame;
 *  - "unknown": held by someone, never observed (a survey would show it);
 *  - "legacy": an older engine without dated defences (the garrison stands in);
 *  - null: nothing to say (an unheld world that is not a remnant).
 */
export type DefenceIntel =
  | { kind: "own" | "live"; defence: { orbital: number; surface: number } }
  | { kind: "seen"; defence: { orbital: number; surface: number }; ago: number }
  | { kind: "unknown" }
  | { kind: "legacy"; garrison: number };

export function defenceIntel(
  b: Pick<Body, "owner" | "defence" | "intel_tick" | "garrison"> & { traits?: { remnant?: boolean } | null },
  tick: number,
): DefenceIntel | null {
  const held = !!b.owner || !!b.traits?.remnant;
  if (b.defence === null && b.intel_tick === null) {
    // frames from engines that do not date what they saw: the garrison, as before
    if (b.garrison !== null) return { kind: "legacy", garrison: b.garrison };
    return held && b.owner !== "you" ? { kind: "unknown" } : null;
  }
  if (b.owner === "you") return b.defence ? { kind: "own", defence: b.defence } : null;
  if (!held && !b.defence) return null;
  if (!b.defence) return { kind: "unknown" };
  if (b.intel_tick === null || b.intel_tick >= tick) return { kind: "live", defence: b.defence };
  return { kind: "seen", defence: b.defence, ago: tick - b.intel_tick };
}

// ------------------------------------------------------------------ units

/** Total forces of yours: stationed, besieging and in flight. */
export function totalForces(f: Pick<Frame, "bodies" | "transits">): Forces {
  const t = { ships: 0, troops: 0 };
  for (const b of f.bodies) {
    if (b.owner === "you" && hasForces(b.forces)) {
      t.ships += b.forces.ships;
      t.troops += b.forces.troops;
    }
    if (b.contest?.attacker === "you" && hasForces(b.contest.forces)) {
      t.ships += b.contest.forces.ships;
      t.troops += b.contest.forces.troops;
    }
  }
  for (const tr of f.transits) {
    if (tr.owner === "you" && hasForces(tr.forces)) {
      t.ships += tr.forces.ships;
      t.troops += tr.forces.troops;
    }
  }
  return t;
}

/** How many more units of one kind the sim's support numbers leave room for, or null when not stated. */
export function supportRoom(u: { supported: { used: number; total: number } }): number | null {
  if (!known(u.supported.used) || !known(u.supported.total)) return null;
  return Math.max(0, u.supported.total - u.supported.used);
}
