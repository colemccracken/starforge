/**
 * The skirmish advisor: at most one concrete observation drawn from the
 * frame, chosen so the line holds still. Pure and frame-only; the component
 * turns an observation into words.
 *
 * Rules for not nagging:
 *  - An observation keeps the line while it stays true, unless something
 *    more urgent appears.
 *  - Advice (a window, a missing material, the limiter, a rival run that
 *    does not yet decide anything) is said for a while, then retires and
 *    stays quiet for longer before it may return. Urgent facts (an inbound
 *    raid, a cut relay, a stalled run, a rival run that would win) stay while
 *    they are true.
 *  - Time is game time, so a paused game never runs advice out.
 *
 * At a table every opponent counts: each one's collapse, run or ascension is
 * its own observation, keyed and named by player id. The exchange is pointed
 * at only when the frame shows you stuck for a material you make none of.
 */
import type { Body, Frame, InfraKind, Transit } from "../sim/contract";
import { MATERIALS, type Material } from "./format";
import { raiseTarget, sideToRaise } from "./guide";
import { isMatch } from "./mode";
import { ascensionOf, counters, type Counter } from "./ascension";
import { incomingSalvos, oddsAt, type Odds } from "./strike";
import { stuckFor, type Stuck } from "./exchange";

export type Observation =
  | { kind: "salvo"; key: string; transit: Transit; target: Body; odds: Odds }
  | { kind: "collapse"; key: string; remaining: number }
  | { kind: "inbound"; key: string; transit: Transit; target: Body }
  | { kind: "besieged"; key: string; body: Body; stage: "blockade" | "hold"; remaining: number | null }
  | { kind: "rival_collapse"; key: string; remaining: number; player?: number }
  | { kind: "siege"; key: string; body: Body; stage: "blockade" | "hold"; remaining: number | null }
  | { kind: "rival_ascension"; key: string; site: Body | null; stalled: boolean; counters: Counter[]; player?: number }
  | { kind: "relay_cut"; key: string; body: Body; restore: number | null; stalled: boolean }
  | { kind: "rival_run"; key: string; target: number; targetName: string; remaining: number | null; wins: boolean; stalled: boolean; home: Body | null; player?: number }
  | { kind: "stalled"; key: string; side: "energy" | "capacity"; focus: { body: Body; infra: InfraKind } | null }
  | { kind: "window"; key: string; body: Body; action: WindowAction; now: number; best: number; wait: number }
  | { kind: "exchange"; key: string; stuck: Stuck & { offer: NonNullable<Stuck["offer"]> } }
  | { kind: "scarce"; key: string; material: Material; source: Body | null }
  | { kind: "limiter"; key: string; side: "energy" | "capacity"; have: number; need: number; focus: { body: Body; infra: InfraKind } | null }
  | {
      kind: "overdrive";
      key: string;
      body: Body;
      have: number;
      need: number;
      /** The throughput switching on would add, as the sim states it (`overdrive.delta`); null on an engine that does not say. */
      gain: number | null;
      /** The sim says switching on here would, by itself, restart the stalled run (`overdrive.would_unstall`). */
      unstall: boolean;
    };

export type WindowAction = "survey" | "claim" | "pacify";

/** Lower is more urgent. */
const PRIORITY: Record<Observation["kind"], number> = {
  salvo: -1,
  collapse: 0,
  inbound: 1,
  besieged: 2,
  rival_ascension: 3,
  relay_cut: 4,
  rival_collapse: 5,
  rival_run: 6,
  stalled: 7,
  siege: 8,
  window: 9,
  exchange: 10,
  scarce: 11,
  limiter: 12,
  overdrive: 13,
};

/**
 * Observations that stay while they are true; the rest are advice and retire.
 * A rival run is urgent only when finishing it wins the match: an earlier
 * run is announced, said once, and then left to the rival strip.
 */
const URGENT: ReadonlySet<Observation["kind"]> = new Set(["salvo", "collapse", "inbound", "besieged", "rival_ascension", "relay_cut", "rival_collapse", "stalled"]);

/** Ticks advice is shown before it retires, and ticks it then stays quiet. */
export const ADVICE_HOLD = 30;
export const ADVICE_REST = 240;
/** A window is worth mentioning when it opens this soon. */
export const WINDOW_SOON = 40;

/** The material each role kind is the large source of. */
const SOURCE_KIND: Partial<Record<Material, Body["kind"]>> = {
  volatiles: "gas_giant",
  rare: "asteroid_cluster",
};

function bodyById(f: Frame, id: number | null): Body | null {
  return id === null ? null : f.bodies.find((b) => b.id === id) ?? null;
}

/** Ticks to reach a body by the expedition the frame offers for it, for ranking "nearest". */
function reachTicks(b: Body): number | null {
  const o = b.claim ?? b.pacify ?? b.survey;
  return o ? o.ticks : null;
}

/** Every observation true of this frame, most urgent first. `hide` drops kinds something else is already saying. */
export function observations(f: Frame, hide: ReadonlySet<Observation["kind"]> = NONE): Observation[] {
  const out: Observation[] = [];
  if (!isMatch(f.match.mode) || f.match.outcome) return out;

  for (const s of incomingSalvos(f)) {
    if (!s.target) continue;
    out.push({ kind: "salvo", key: `salvo:${s.transit.id}`, transit: s.transit, target: s.target, odds: oddsAt(s.target, s.warheads) });
  }
  if (f.collapse) out.push({ kind: "collapse", key: "collapse", remaining: f.collapse.remaining_ticks });
  for (const r of theirs(f)) {
    if (r.collapse) out.push({ kind: "rival_collapse", key: `rival_collapse${r.key}`, remaining: r.collapse.remaining_ticks, ...r.id });
  }

  for (const t of f.transits) {
    if (t.owner !== "rival" || (t.kind !== "raid" && t.kind !== "assault" && t.kind !== "fleet")) continue;
    const target = bodyById(f, t.destination);
    if (target?.owner === "you") out.push({ kind: "inbound", key: `inbound:${t.id}`, transit: t, target });
  }

  for (const b of f.bodies) {
    const c = b.contest;
    if (!c) continue;
    if (c.attacker !== "you" && b.owner === "you") out.push({ kind: "besieged", key: `besieged:${b.id}:${c.stage}`, body: b, stage: c.stage, remaining: c.remaining_ticks });
    else if (c.attacker === "you") out.push({ kind: "siege", key: `siege:${b.id}:${c.stage}`, body: b, stage: c.stage, remaining: c.remaining_ticks });
  }

  const stalled = !!f.training?.stalled;
  // a stalled run that overdrive alone would restart: the sim says so outright
  const unstalls = stalled ? overdriveCandidate(f) : null;
  if (unstalls?.overdrive?.would_unstall && f.training) {
    out.push({
      kind: "overdrive",
      key: `overdrive:unstall:${unstalls.id}`,
      body: unstalls,
      have: f.compute.throughput,
      need: f.compute.throughput,
      gain: unstalls.overdrive.delta?.throughput ?? null,
      unstall: true,
    });
  }
  for (const b of f.bodies) {
    // a blockade cuts the relay too; the siege line says so
    if (b.owner === "you" && b.relay?.status === "cut" && !b.contest) {
      out.push({ kind: "relay_cut", key: `cut:${b.id}`, body: b, restore: b.relay.restore_ticks, stalled });
    }
  }

  for (const r of theirs(f)) {
    const run = r.training;
    if (run?.kind === "ascension") {
      const a = ascensionOf(f, "rival", r.id.player);
      out.push({ kind: "rival_ascension", key: `rival_ascension${r.key}:${run.site ?? "?"}`, site: a?.site ?? null, stalled: !!run.stalled, counters: counters(f, a), ...r.id });
    } else if (run) {
      const remaining = run.progress_ticks !== null && run.required_ticks !== null ? Math.max(0, run.required_ticks - run.progress_ticks) : null;
      out.push({
        kind: "rival_run",
        key: `rival_run${r.key}:${run.target_tier}`,
        target: run.target_tier,
        targetName: run.target_name,
        remaining,
        wins: run.target_tier >= f.match.winning_tier,
        stalled: !!run.stalled,
        home: bodyById(f, r.home),
        ...r.id,
      });
    }
  }

  if (stalled && !out.some((o) => o.kind === "relay_cut")) {
    const side = sideToRaise(f);
    out.push({ kind: "stalled", key: "stalled", side, focus: raiseTarget(f, side) });
  }

  const windows = windowsSoon(f);
  if (windows[0]) out.push(windows[0]);

  // the one case the exchange is worth a word: something you want is refused for a material you make none of
  const stuck = stuckFor(f);
  if (stuck?.offer) out.push({ kind: "exchange", key: `exchange:${stuck.material}`, stuck: { ...stuck, offer: stuck.offer } });

  for (const m of MATERIALS) {
    const kind = SOURCE_KIND[m];
    if (!kind || f.income[m] > 0) continue;
    out.push({ kind: "scarce", key: `scarce:${m}`, material: m, source: nearestSource(f, kind) });
  }

  const opt = f.training_option;
  if (opt && opt.owned_worlds >= opt.required_worlds && opt.available_throughput < opt.required_throughput && f.compute.limiter !== "balanced") {
    const side = f.compute.limiter;
    out.push({ kind: "limiter", key: `limiter:${side}`, side, have: opt.available_throughput, need: opt.required_throughput, focus: raiseTarget(f, side) });
    const od = overdriveCandidate(f);
    if (od && !out.some((o) => o.kind === "overdrive")) {
      out.push({
        kind: "overdrive",
        key: `overdrive:${od.id}`,
        body: od,
        have: opt.available_throughput,
        need: opt.required_throughput,
        gain: od.overdrive?.delta?.throughput ?? null,
        unstall: false,
      });
    }
  }

  return out.filter((o) => !hide.has(o.kind)).sort((a, b) => rank(a) - rank(b));
}

/** Overdrive that the sim says would restart a stalled run is the answer to the stall, so it is said before the stall's own line. */
function rank(o: Observation): number {
  return o.kind === "overdrive" && o.unstall ? PRIORITY.stalled - 0.5 : PRIORITY[o.kind];
}

const NONE: ReadonlySet<Observation["kind"]> = new Set();

/**
 * The opponents still in the match whose state the advisor reads: every one
 * at a table (the one closest to winning first), keyed by id; in a duel, or
 * on a frame without a roster, the rival alone with the duel's keys.
 */
function theirs(f: Frame): Array<{ key: string; id: { player?: number }; training: Frame["players"][number]["training"]; collapse: { remaining_ticks: number } | null; home: number | null }> {
  const lead = f.rival?.id;
  const roster = (f.players ?? []).filter((p) => !p.you && !p.defeated);
  if (roster.length > 1) {
    return roster
      .sort((a, b) => Number(b.id === lead) - Number(a.id === lead) || a.id - b.id)
      .map((p) => ({ key: `:p${p.id}`, id: { player: p.id }, training: p.training, collapse: p.collapse, home: p.home }));
  }
  const r = f.rival;
  if (!r) return [];
  return [{ key: "", id: r.id !== undefined ? { player: r.id } : {}, training: r.training, collapse: r.collapse, home: r.home }];
}

/**
 * A world where the frame offers overdrive now (its switch is enabled), when
 * no world runs it yet and no incident is open. Where the sim states what
 * switching would do (`overdrive.delta`), the world it says would restart a
 * stalled run by itself comes first, then the one that adds the most
 * throughput, and a switch that adds none is never suggested. An engine that
 * states no delta falls back to the world producing the most energy and
 * capacity, where the bargain is worth the most.
 */
export function overdriveCandidate(f: Pick<Frame, "bodies" | "incidents">): Body | null {
  if (f.incidents.length) return null;
  const mine = f.bodies.filter((b) => b.owner === "you" && !b.destroyed);
  if (mine.some((b) => b.overdrive?.on)) return null;
  const ready = mine.filter((b) => b.overdrive?.enabled && !b.overdrive.on);
  if (ready.some((b) => b.overdrive!.delta)) {
    const gain = (b: Body) => b.overdrive?.delta?.throughput ?? 0;
    const stated = ready.filter((b) => gain(b) > 0);
    return stated.sort((a, b) => Number(!!b.overdrive!.would_unstall) - Number(!!a.overdrive!.would_unstall) || gain(b) - gain(a) || a.id - b.id)[0] ?? null;
  }
  const worth = (b: Body) => (b.output ? b.output.energy + b.output.capacity : 0);
  return ready.sort((a, b) => worth(b) - worth(a) || a.id - b.id)[0] ?? null;
}

/** Launch windows about to open on worlds worth reaching, soonest first. */
export function windowsSoon(f: Frame): Extract<Observation, { kind: "window" }>[] {
  const out: Extract<Observation, { kind: "window" }>[] = [];
  for (const b of f.bodies) {
    if (b.owner === "you" || b.owner === "rival") continue;
    for (const action of ["pacify", "claim", "survey"] as const) {
      const o = b[action];
      if (!o?.window || !o.enabled || o.window.wait_ticks > WINDOW_SOON) continue;
      if (f.transits.some((t) => t.owner === "you" && t.destination === b.id)) continue;
      out.push({ kind: "window", key: `window:${action}:${b.id}`, body: b, action, now: o.ticks, best: o.window.best_ticks, wait: o.window.wait_ticks });
      break;
    }
  }
  return out.sort((a, b) => a.wait - b.wait || b.now - b.best - (a.now - a.best));
}

/** The nearest world of a source kind that nobody is known to hold. */
export function nearestSource(f: Frame, kind: Body["kind"]): Body | null {
  let best: Body | null = null;
  let bestT = Infinity;
  for (const b of f.bodies) {
    if (b.kind !== kind || b.owner) continue;
    const t = reachTicks(b);
    if (t !== null && t < bestT) {
      best = b;
      bestT = t;
    }
  }
  return best;
}

export function isUrgent(o: Observation): boolean {
  return URGENT.has(o.kind) || (o.kind === "rival_run" && o.wins);
}

/** Remembers what the line said, so it holds still and retires advice. */
export class Advisor {
  private current: { key: string; since: number } | null = null;
  private resting = new Map<string, number>();

  /** The observation to show at tick `tick`, or null for a quiet line. */
  pick(f: Frame, tick: number = f.tick, hide: ReadonlySet<Observation["kind"]> = NONE): Observation | null {
    const all = observations(f, hide);
    for (const [key, until] of this.resting) if (tick >= until) this.resting.delete(key);
    const live = all.filter((o) => !this.resting.has(o.key));
    const cur = this.current ? live.find((o) => o.key === this.current!.key) ?? null : null;

    if (cur && !isUrgent(cur) && tick - this.current!.since >= ADVICE_HOLD) {
      // said long enough: retire it, and let the line fall quiet or move on
      this.resting.set(cur.key, tick + ADVICE_REST);
      this.current = null;
      return this.pick(f, tick, hide);
    }
    const top = live[0] ?? null;
    if (cur && top && rank(top) >= rank(cur)) return cur;
    if (!top) {
      this.current = null;
      return null;
    }
    if (!cur || top.key !== cur.key) this.current = { key: top.key, since: tick };
    return top;
  }

  reset(): void {
    this.current = null;
    this.resting.clear();
  }
}

