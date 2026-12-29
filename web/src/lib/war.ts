/**
 * Reading the war from the frame: forces, forecasts and sieges. Pure. Every number comes from the frame or a preview; these
 * functions only choose which of the sim's numbers to show and say what a
 * forecast means for the order it belongs to.
 *
 * Unknown stays unknown: NaN (normalize's "not stated") and null read as
 * nothing to say, never as zero.
 */
import { fmtClock, fmtDuration, fmtRulesText } from "./format";
import type { BattleForecast, Body, Contest, Engagement, EngagementSide, Forces, Frame, GuideRules, StageForecast, StrikeForecast, Transit } from "../sim/contract";
import { pressEffect, rulesOnScreen } from "./rules";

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
  if (!f.orbit && !f.surface && !f.summary && f.result !== "unknown") return null;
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
    // a battle at your world that you defend: what you send joins it (stage 12); a siege already set is relieved
    if (t.contest && t.contest.attacker !== "you") return t.contest.engagement && t.contest.stage === "orbit_battle" && t.contest.remaining_ticks === null ? "reinforce" : "relief";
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
  switch (unknownDefence(f) ? "unknown" : f.result) {
    case "relay_cut":
      return { tone: "win", title: "The raid lands; the relay is cut" };
    case "relieved":
      return { tone: "win", title: "Relieves the world" };
    case "blockade_broken":
      return { tone: "partial", title: "Breaks the blockade; their troops stay ashore" };
    case "repelled_in_orbit":
      return purpose === "raid" ? { tone: "loss", title: "The raid is turned back" } : { tone: "loss", title: "Lost in orbit" };
    case "capture":
      return { tone: "win", title: "Captures the colony on landing" };
    case "occupation":
      if (purpose === "raid") return { tone: "win", title: "The raid lands" };
      return purpose === "relief" ? { tone: "win", title: "Relieves the world" } : { tone: "win", title: "Lands; the hold begins" };
    case "blockade":
      if (purpose === "raid") return { tone: "win", title: "The raid lands" };
      return purpose === "relief" ? { tone: "win", title: "Wins back orbit" } : { tone: "partial", title: "Takes orbit; a blockade, no landing" };
    case "repelled_on_surface":
      return purpose === "relief" ? { tone: "partial", title: "Wins back orbit; they keep the surface" } : { tone: "partial", title: "Takes orbit; the landing fails" };
    case "unknown":
      return { tone: "partial", title: "Defence unknown" };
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

export function observationTime(tick: number | null): string {
  return known(tick) ? `at ${fmtClock(tick)}` : "at last survey";
}

/** A missing orbit stage means no orbital defenders in the observation used by the engine. */
export function undefendedStage(f: BattleForecast, observedTick: number | null): string {
  if (unknownDefence(f)) return "Defence unknown";
  return f.stale ? `0 defence ${observationTime(observedTick)}` : "Unopposed";
}

export function forecastSummary(f: BattleForecast): string {
  if (unknownDefence(f)) return "";
  return fmtRulesText(f.summary);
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
    { key: "orbit", stage: f.orbit, unopposed: !f.orbit && !orbitLost && !unknownDefence(f), reached: true },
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

/** The hold's full length. The sim gives the remaining ticks; the length is the largest remaining seen, so callers pass what they remember. */
export function holdLength(c: Contest, seen: number | undefined): number | null {
  if (c.stage !== "hold" || c.remaining_ticks === null) return null;
  return Math.max(seen ?? 0, c.remaining_ticks);
}

/**
 * What the player knows of a world's defence, and how fresh it is:
 *  - "own": your world, exact;
 *  - "live": someone else's, in view now;
 *  - "seen": as last observed at the fixed game time `observedTick`;
 *  - "unknown": held by someone, never observed (a survey would show it);
 *  - "legacy": an older engine without dated defences (the garrison stands in);
 *  - null: nothing to say (an unheld world that is not a remnant).
 */
export type DefenceIntel =
  | { kind: "own" | "live"; defence: { orbital: number; surface: number } }
  | { kind: "seen"; defence: { orbital: number; surface: number }; observedTick: number }
  | { kind: "unknown" }
  | { kind: "legacy"; garrison: number };

/** A strike can refresh interception without revealing the world's forces. */
export function defenceTick(b: Pick<Body, "defence" | "intel_tick">): number | null {
  return b.defence?.observed_tick ?? b.intel_tick;
}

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
  const observed = defenceTick(b);
  if (observed === null || observed >= tick) return { kind: "live", defence: b.defence };
  return { kind: "seen", defence: b.defence, observedTick: observed };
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

// ------------------------------------------------------------------ battles (stage 12)

/**
 * The viewer's part in a contest: its attacker (an assault, a siege, or a
 * relief of a world of theirs), its defender (the world's holder, or a
 * besieger holding orbit against a relief or a newcomer), or neither.
 * Without a battle the defender is the world's holder (the engine's
 * contest_view).
 */
export type ContestRole = "attacker" | "defender" | "observer";

export function roleIn(c: Pick<Contest, "attacker_id" | "engagement">, b: Pick<Body, "owner_id">, you: number): ContestRole {
  if (c.attacker_id === you) return "attacker";
  const defender = c.engagement?.defender.id ?? b.owner_id;
  return defender === you ? "defender" : "observer";
}

/** A relief: the world's own holder is the attacker, fighting to win back orbit (and then the surface) from a besieger. */
export function isRelief(c: Pick<Contest, "attacker_id">, b: Pick<Body, "owner_id">): boolean {
  return b.owner_id !== null && c.attacker_id === b.owner_id;
}

/** Who besieges the world: the attacker, or during a relief the engagement's defender. Null when that is not stated. */
export function besiegerOf(c: Pick<Contest, "attacker_id" | "engagement">, b: Pick<Body, "owner_id">): number | null {
  if (!isRelief(c, b)) return c.attacker_id;
  return c.engagement?.defender.id ?? null;
}

/** The units a battle stage is fought with, in words: warships in orbit, ground forces on the surface. */
export function unitWord(stage: Engagement["stage"], n: number): string {
  if (stage === "orbit") return n === 1 ? "warship" : "warships";
  return n === 1 ? "ground force" : "ground forces";
}

/** A side's share of its strength that is fixed defences (the lattice in orbit, the ground site on the surface), 0..1. */
export function fixedShare(s: Pick<EngagementSide, "strength" | "fixed">): number {
  if (!known(s.strength) || !known(s.fixed) || s.strength <= 0) return 0;
  return Math.max(0, Math.min(1, s.fixed / s.strength));
}

/** What the stance rule does, in plain words: the one place the numbers are said. */
/** Press, in the engine's numbers: "Press deals 35% more and takes 25% more, from the next round." */
export function pressWords(r: GuideRules | null = rulesOnScreen.value): string {
  return `Press ${pressEffect(r)}, from the next round.`;
}
export const STEADY_WORDS = "Steady: the default. Each side loses units in proportion to the other's strength.";

/**
 * The engine's forecast for a battle stage, from the viewer's side: who
 * takes or keeps the stage, and when, as a short clause ("You take orbit",
 * "Sovereign 2 holds the surface"). `win` is null for an onlooker.
 */
export interface BattleOutlook {
  win: boolean | null;
  /** The clause, capitalised, without the time. */
  text: string;
  /** Ticks until the stage is expected to end, from the frame; NaN when not stated. */
  ticks: number;
}

export function battleOutlook(
  e: Pick<Engagement, "stage" | "forecast">,
  role: ContestRole,
  relief: boolean,
  names: { attacker: string; defender: string },
): BattleOutlook {
  const attackerWins = e.forecast.winner === "attacker";
  const orbit = e.stage === "orbit";
  const where = orbit ? "orbit" : "the surface";
  const ticks = known(e.forecast.ticks) ? e.forecast.ticks : Number.NaN;
  if (role === "observer") {
    const who = attackerWins ? names.attacker : names.defender;
    return { win: null, text: `${who} ${attackerWins ? (relief ? "wins back" : "takes") : "holds"} ${where}`, ticks };
  }
  const mine = (role === "attacker") === attackerWins;
  if (mine) {
    if (role === "attacker") return { win: true, text: relief ? (orbit ? "You win back orbit" : "You drive the occupiers out") : `You take ${where}`, ticks };
    return { win: true, text: `You hold ${where}`, ticks };
  }
  const them = role === "attacker" ? names.defender : names.attacker;
  if (role === "attacker") return { win: false, text: `${them} holds ${where}`, ticks };
  return { win: false, text: relief ? `${them} wins back ${where}` : `${them} takes ${where}`, ticks };
}

/** Whether the viewer fights in the battle at a world (the composer then shows a reinforcement as joining it). */
export function partyToBattle(b: Pick<Body, "contest" | "owner_id">, you: number): boolean {
  const c = b.contest;
  return !!c?.engagement && roleIn(c, b, you) !== "observer";
}

/** Whether units leaving this world take the attackers' parting volley: the viewer defends a battle here. */
export function leavesUnderFire(b: Pick<Body, "contest" | "owner_id">, you: number): boolean {
  const c = b.contest;
  return !!c?.engagement && roleIn(c, b, you) === "defender";
}

/** "in about 15 s"; "at once" for a fight that ends this tick. */
export function aboutTime(ticks: number): string {
  return ticks <= 0 ? "at once" : `in about ${fmtDuration(ticks)}`;
}

/** A clause that starts a sentence ("You take orbit") put after a colon: "you take orbit". Names keep their capital. */
export function lowerYou(s: string): string {
  return s.startsWith("You ") ? `y${s.slice(1)}` : s;
}

/**
 * A stage forecast as a clause, in rounds and time from the engine's
 * `ticks`: "wins orbit in about 15 s, losing 2 warships". Older modules do
 * not state the time; then only who wins and the cost.
 */
export function stageOutcome(s: StageForecast, where: string): string {
  const lost = lossLine(s.attacker_losses);
  const time = known(s.ticks) ? ` ${aboutTime(s.ticks)}` : "";
  const verb = s.attacker_wins ? `wins ${where}` : `loses ${where}`;
  return `${verb}${time}, ${lost ? `losing ${lost}` : "losing nothing"}`;
}
