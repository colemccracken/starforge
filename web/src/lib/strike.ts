/**
 * Reading strategic strikes from the frame: arsenals, the strike options on
 * rival worlds, salvos in flight, and what a world of yours can do about one
 * coming for it. Pure. Every number is the frame's or a preview's; these
 * functions only choose which to show and line them up against each other.
 *
 * The one sum done here is the meaning of the field: a world's `interception`
 * is how many warheads of one salvo its defences stop, so what lands is what
 * was sent less that, never below nothing.
 */
import type { Body, Forces, Frame, InfraKind, Resources, StrikeOption, StrikeYield, Transit } from "../sim/contract";
import { hasForces, known } from "./war";

export const YIELDS: readonly StrikeYield[] = ["cripple", "destroy"];

export const YIELD_NAME: Record<StrikeYield, string> = {
  cripple: "Cripple",
  destroy: "Destroy",
};

/** A salvo in flight, as the player sees it. */
export interface Salvo {
  transit: Transit;
  yield: StrikeYield | null;
  warheads: number | null;
  origin: Body | null;
  target: Body | null;
  /** "incoming": the rival's, at a world of yours. "outgoing": yours. "other": the rival's, at anything else. */
  side: "incoming" | "outgoing" | "other";
}

/** Every strike in flight, soonest first. Launches are public, so the frame shows them all. */
export function salvosOf(f: Pick<Frame, "bodies" | "transits">): Salvo[] {
  const out: Salvo[] = [];
  for (const t of f.transits) {
    if (t.kind !== "strike") continue;
    const target = f.bodies.find((b) => b.id === t.destination) ?? null;
    const origin = f.bodies.find((b) => b.id === t.origin) ?? null;
    const side = t.owner === "you" ? "outgoing" : target?.owner === "you" ? "incoming" : "other";
    out.push({ transit: t, yield: t.strike?.yield ?? null, warheads: t.strike?.warheads ?? null, origin, target, side });
  }
  return out.sort((a, b) => a.transit.arrive_tick - b.transit.arrive_tick || a.transit.id - b.transit.id);
}

/** Rival salvos bound for worlds of yours, soonest first. */
export function incomingSalvos(f: Pick<Frame, "bodies" | "transits">): Salvo[] {
  return salvosOf(f).filter((s) => s.side === "incoming");
}

/** Your own salvos in flight, soonest first. */
export function outgoingSalvos(f: Pick<Frame, "bodies" | "transits">): Salvo[] {
  return salvosOf(f).filter((s) => s.side === "outgoing");
}

/**
 * Whether this match has strategic strikes at all, by what the frame shows:
 * the ordnance track, an arsenal (built or offered) anywhere, a strike option
 * or a salvo. A skirmish frame carries interception too, but nothing can be
 * fired at it there, so it is not shown.
 */
export function strikesExist(f: Pick<Frame, "bodies" | "transits" | "research">): boolean {
  if (f.research?.tracks.some((t) => t.kind === "strategic_ordnance")) return true;
  if (f.transits.some((t) => t.kind === "strike")) return true;
  return f.bodies.some((b) => !!b.arsenal || !!b.strike || !!b.infrastructure?.some((i) => i.kind === "strategic_arsenal"));
}

/** Your worlds with a strategic arsenal, most warheads first. */
export function arsenals(f: Pick<Frame, "bodies">): Body[] {
  return f.bodies
    .filter((b) => b.owner === "you" && !!b.arsenal)
    .sort((a, b) => b.arsenal!.warheads - a.arsenal!.warheads || a.id - b.id);
}

/** Every finished warhead you hold, and the arsenals' room. */
export function stockOf(f: Pick<Frame, "bodies">): { warheads: number; capacity: number; building: number } {
  let warheads = 0;
  let capacity = 0;
  let building = 0;
  for (const b of arsenals(f)) {
    warheads += b.arsenal!.warheads;
    capacity += b.arsenal!.capacity;
    if (b.arsenal!.remaining_ticks !== null) building += 1;
  }
  return { warheads, capacity, building };
}

/** Rival worlds the frame offers a strike on (never a dead one). */
export function strikeTargets(f: Pick<Frame, "bodies">): Body[] {
  return f.bodies.filter((b) => !!b.strike && !b.destroyed);
}

/** The option for one yield at a target, or null. */
export function optionFor(target: Body | null, y: StrikeYield): StrikeOption | null {
  return target?.strike?.[y] ?? null;
}

/**
 * The warheads a composer opens with: what the sim says gets through, within
 * what the arsenal has; at least one.
 */
export function openingCount(o: StrikeOption | null, available: number): number {
  const want = o && known(o.warheads_needed) ? o.warheads_needed : 1;
  return Math.max(1, Math.min(want, Math.max(1, available)));
}

/** Keep a count inside what the arsenal holds (at least one). */
export function clampWarheads(n: number, available: number): number {
  return Math.max(1, Math.min(Math.floor(n), Math.max(1, available)));
}

export interface Odds {
  /** What the world's defences stop per salvo, as far as you know; null when unknown. */
  stops: number | null;
  /** What is coming. */
  coming: number | null;
  /** What gets through the defences as they stand: coming less stops, never below nothing. */
  landing: number | null;
}

export function oddsAt(body: Body | null, warheads: number | null): Odds {
  const stops = body && known(body.interception) ? body.interception : null;
  const coming = known(warheads) ? warheads : null;
  const landing = stops !== null && coming !== null ? Math.max(0, coming - stops) : null;
  return { stops, coming, landing };
}

/** One way to meet a salvo that the frame offers. */
export interface SalvoAnswer {
  key: string;
  kind: "build" | "repair" | "warships";
  infra: InfraKind | null;
  /** A short imperative: "Upgrade the defence lattice to level 2". */
  label: string;
  /** The sim's own sentence about what it intercepts, when it gives one. */
  note: string | null;
  ticks: number | null;
  cost: Resources | null;
  enabled: boolean;
  reason: string | null;
  /** Warships only: where they would come from and how many it has. */
  origin?: Body;
  forces?: Forces;
}

/** The interception sentence out of a family's description ("Each working level intercepts one warhead per salvo."). */
export function interceptionNote(description: string | null | undefined): string | null {
  if (!description) return null;
  const parts = description.match(/[^.]+\.?/g) ?? [];
  const hit = parts.map((p) => p.trim()).filter((p) => /intercept/i.test(p));
  return hit.length ? hit.join(" ") : null;
}

const DEFENCES: ReadonlyArray<{ kind: InfraKind; name: string }> = [
  { kind: "defense_lattice", name: "defence lattice" },
  { kind: "ground_defense_site", name: "ground defences" },
];

/**
 * What can be ordered at a threatened world that adds interception, by the
 * frame: building, upgrading or repairing its defences, and warships from
 * your other worlds. Whether each finishes in time is for the caller to say
 * against the arrival (warship flights need a preview).
 */
export function salvoAnswers(f: Pick<Frame, "bodies">, body: Body): SalvoAnswer[] {
  const out: SalvoAnswer[] = [];
  for (const d of DEFENCES) {
    const row = body.infrastructure?.find((i) => i.kind === d.kind);
    if (!row) continue;
    const note = interceptionNote(row.description);
    if (row.project) {
      out.push({
        key: `${d.kind}-project`,
        kind: row.project.kind === "repair" ? "repair" : "build",
        infra: d.kind,
        label: `${row.project.kind === "repair" ? "Repairing" : row.level === 0 ? "Building" : "Upgrading"} the ${d.name}`,
        note,
        ticks: row.project.remaining_ticks,
        cost: null,
        enabled: false,
        reason: "Already under way.",
      });
      continue;
    }
    const opt = row.repair ?? row.upgrade;
    if (!opt) continue;
    const repair = !!row.repair;
    out.push({
      key: `${d.kind}-${repair ? "repair" : "upgrade"}`,
      kind: repair ? "repair" : "build",
      infra: d.kind,
      label: repair ? `Repair the ${d.name}` : row.level === 0 ? `Build the ${d.name}` : `Upgrade the ${d.name} to level ${row.level + 1}`,
      note,
      ticks: opt.ticks,
      cost: opt.cost,
      enabled: opt.enabled,
      reason: opt.reason,
    });
  }
  const yard = body.infrastructure?.find((i) => i.kind === "shipyard_ring");
  const shipNote = interceptionNote(yard?.description);
  for (const b of f.bodies) {
    if (b.id === body.id || b.owner !== "you" || b.destroyed || !hasForces(b.forces) || b.forces.ships <= 0) continue;
    out.push({
      key: `ships-${b.id}`,
      kind: "warships",
      infra: null,
      label: `Station warships from ${b.name}`,
      note: shipNote,
      ticks: null,
      cost: null,
      enabled: true,
      reason: null,
      origin: b,
      forces: { ships: b.forces.ships, troops: 0 },
    });
  }
  return out;
}

/** Whether an order that takes `ticks` is done before something `left` ticks away. */
export function inTime(ticks: number | null, left: number): boolean | null {
  if (ticks === null || !known(ticks)) return null;
  return ticks < left;
}

/** The strike events that end a salvo, for the log and the beats. */
export const STRIKE_ENDINGS: ReadonlySet<string> = new Set(["strike_intercepted", "strike_landed", "strike_disarmed", "world_crippled", "world_destroyed"]);

/** "3 of 3", from the sim's sentence "Defences stopped all 3 warheads." (or "the warhead") or "2 intercepted, 1 penetrated." */
export function interceptCount(text: string): { stopped: number; of: number } | null {
  const all = /stopped all (\d+) warheads?/i.exec(text);
  if (all) return { stopped: Number(all[1]), of: Number(all[1]) };
  if (/stopped the warhead/i.test(text)) return { stopped: 1, of: 1 };
  const some = /(\d+) intercepted, (\d+) penetrated/i.exec(text);
  if (some) return { stopped: Number(some[1]), of: Number(some[1]) + Number(some[2]) };
  return null;
}
