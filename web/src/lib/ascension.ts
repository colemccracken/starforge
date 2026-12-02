/**
 * The ascension, read from the frame: which side is channelling one, where,
 * how far along, and what the frame offers against the rival's. Pure; the
 * sim decides every rule, this only gathers what the frame already says.
 *
 * What stops a sequence is the contract's own description of it: it freezes
 * while throughput is short or the site's relay is cut, and is lost if the
 * site is captured. The counters listed here are only the options the frame
 * offers right now (a raid or an assault on the site, raids on the rival's
 * other worlds, which hold up its throughput).
 */
import type { Body, ExpeditionOption, Frame, GameEvent, Owner } from "../sim/contract";

export interface Ascension {
  side: Owner;
  /** Whose it is, by player id (an opponent's; absent for yours). */
  player?: number;
  /** The body channelling it, when the frame names it. */
  site: Body | null;
  /** 0..1, or null when the rival's progress is unknown. */
  progress: number | null;
  /** Ticks left at full rate, or null when unknown. */
  remaining: number | null;
  stalled: boolean;
}

/** Every ascension under way, yours first, then each opponent's (the one closest to winning first). */
export function ascensions(f: Pick<Frame, "training" | "rival" | "bodies"> & Partial<Pick<Frame, "players">>): Ascension[] {
  const out: Ascension[] = [];
  const byId = (id: number | null) => (id === null ? null : f.bodies.find((b) => b.id === id) ?? null);
  const mine = f.training;
  if (mine?.kind === "ascension") {
    out.push({
      side: "you",
      site: byId(mine.site),
      progress: Math.min(1, mine.progress_ticks / Math.max(1, mine.required_ticks)),
      remaining: Math.max(0, mine.required_ticks - mine.progress_ticks),
      stalled: mine.stalled,
    });
  }
  // at a table any opponent may be ascending; the roster says whose, the lead first
  const lead = f.rival?.id;
  const roster = (f.players ?? []).filter((p) => !p.you && !p.defeated).sort((a, b) => Number(b.id === lead) - Number(a.id === lead));
  const runs = roster.length ? roster.map((p) => ({ id: p.id as number | undefined, run: p.training })) : [{ id: f.rival?.id, run: f.rival?.training ?? null }];
  for (const { id, run: theirs } of runs) {
    if (theirs?.kind !== "ascension") continue;
    const known = theirs.progress_ticks !== null && theirs.required_ticks !== null;
    out.push({
      side: "rival",
      ...(id !== undefined ? { player: id } : {}),
      site: byId(theirs.site),
      progress: known ? Math.min(1, theirs.progress_ticks! / Math.max(1, theirs.required_ticks!)) : null,
      remaining: known ? Math.max(0, theirs.required_ticks! - theirs.progress_ticks!) : null,
      stalled: !!theirs.stalled,
    });
  }
  return out;
}

/** Your ascension, or an opponent's (`player` picks which at a table; otherwise the first under way). */
export function ascensionOf(f: Pick<Frame, "training" | "rival" | "bodies"> & Partial<Pick<Frame, "players">>, side: Owner, player?: number): Ascension | null {
  return ascensions(f).find((a) => a.side === side && (player === undefined || a.player === undefined || a.player === player)) ?? null;
}

export interface Counter {
  kind: "raid" | "assault";
  body: Body;
  /** True for the ascension site itself; false for a world that feeds the rival's compute. */
  atSite: boolean;
  option: ExpeditionOption;
  /** Raid launch strength when the frame states it (`raid.strength`; normalize maps the older `raid_strength`). */
  strength: number | null;
}

/** A raid's launch strength, if this build of the sim reports one. */
export function raidStrength(o: ExpeditionOption | null | undefined): number | null {
  const r = o as (ExpeditionOption & { strength?: unknown; raid_strength?: unknown }) | null | undefined;
  const v = r?.strength ?? r?.raid_strength;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/**
 * What the frame offers against the rival's ascension: the site first (raid,
 * then assault), then raids on other rival worlds whose relays are up.
 * Enabled options before disabled ones within each group.
 */
export function counters(f: Pick<Frame, "rival" | "bodies">, a: Ascension | null): Counter[] {
  if (!a || a.side !== "rival") return [];
  const out: Counter[] = [];
  const site = a.site;
  if (site?.raid) out.push({ kind: "raid", body: site, atSite: true, option: site.raid, strength: raidStrength(site.raid) });
  if (site?.assault) out.push({ kind: "assault", body: site, atSite: true, option: site.assault, strength: site.assault.strength });
  const feeders: Counter[] = [];
  for (const b of f.bodies) {
    if (b.owner !== "rival" || b.id === site?.id || !b.raid) continue;
    // at a table, only the ascending player's own worlds feed it
    if (a.player !== undefined && b.owner_id !== null && b.owner_id !== a.player) continue;
    if (b.relay?.status === "cut") continue;
    // when the sim says which worlds feed the rival's compute, only those are counters
    if (b.feeds_rival_compute === false) continue;
    feeders.push({ kind: "raid", body: b, atSite: false, option: b.raid, strength: raidStrength(b.raid) });
  }
  feeders.sort((x, y) => Number(y.option.enabled) - Number(x.option.enabled) || x.option.ticks - y.option.ticks);
  return out.concat(feeders);
}

/** The latest event body for an ascension change on one side (the sim's own sentence), if any; `player` narrows it to one opponent. */
export function latestAscensionNote(log: readonly GameEvent[], side: Owner, player?: number): GameEvent | null {
  const kinds: ReadonlySet<GameEvent["kind"]> =
    side === "you"
      ? new Set(["ascension_started", "ascension_interrupted", "ascension_resumed"])
      : new Set(["rival_ascension_started", "rival_ascension_interrupted", "ascension_resumed"]);
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i]!;
    if (!kinds.has(e.kind)) continue;
    // ascension_resumed is one kind for both sides; the actor tells them apart
    if (e.kind === "ascension_resumed" && (e.actor === "rival") !== (side === "rival")) continue;
    if (player !== undefined && e.actor_id !== null && e.actor_id !== undefined && e.actor_id !== player) continue;
    return e;
  }
  return null;
}

/**
 * Why a run is not progressing, in the sim's words: the run's own
 * `interruption` when the sim sends it, else the reason half of the latest
 * interruption event ("Ascension interrupted on X. <reason>").
 */
export function runInterruption(run: { interruption: string | null } | null | undefined, e: GameEvent | null): string | null {
  if (run?.interruption) return run.interruption;
  return interruptionReason(e);
}

/** The reason half of an interruption ("Ascension interrupted on X. <reason>"), in the sim's words. */
export function interruptionReason(e: GameEvent | null): string | null {
  if (!e || (e.kind !== "ascension_interrupted" && e.kind !== "rival_ascension_interrupted")) return null;
  const m = /^Ascension interrupted on [^.]+\.\s*(.*)$/.exec(e.text);
  return (m?.[1] ?? e.text).trim() || null;
}
