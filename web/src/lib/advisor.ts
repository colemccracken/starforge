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
 * At a table every opponent counts: each one's run or ascension is its own
 * observation, keyed and named by player id. When the frame shows you stuck
 * for a material you make none of, the line points at the mine that could
 * work it (every world yields all three; a mine works one at a time), and at
 * the exchange only when no mine of yours can.
 */
import type { Body, Frame, InfraKind, Transit } from "../sim/contract";
import { MATERIALS, type Material } from "./format";
import { raiseTarget, sideToRaise } from "./guide";
import { isMatch } from "./mode";
import { ascensionOf, counters, type Counter } from "./ascension";
import { incomingSalvos, oddsAt, type Odds } from "./strike";
import { stuckFor, type Stuck } from "./exchange";
import { bestSwitch, yieldRank, type MineSwitch } from "./mining";
import { isRelief, roleIn } from "./war";

export type Observation =
  | { kind: "salvo"; key: string; transit: Transit; target: Body; odds: Odds }
  | { kind: "inbound"; key: string; transit: Transit; target: Body }
  /** A battle being fought at a world the viewer is party to (stage 12): the card holds its orders. */
  | { kind: "battle"; key: string; body: Body; role: "attacker" | "defender"; relief: boolean }
  | { kind: "besieged"; key: string; body: Body; stage: "blockade" | "hold"; remaining: number | null }
  | { kind: "siege"; key: string; body: Body; stage: "blockade" | "hold"; remaining: number | null }
  | { kind: "rival_ascension"; key: string; site: Body | null; stalled: boolean; counters: Counter[]; player?: number }
  | { kind: "relay_cut"; key: string; body: Body; restore: number | null; stalled: boolean }
  | { kind: "rival_run"; key: string; target: number; targetName: string; remaining: number | null; wins: boolean; stalled: boolean; home: Body | null; player?: number }
  | { kind: "stalled"; key: string; side: "energy" | "capacity"; focus: { body: Body; infra: InfraKind } | null }
  | { kind: "window"; key: string; body: Body; action: WindowAction; now: number; best: number; wait: number }
  /** Stuck for a material none of your mines works, and one of them could: switch it. */
  | { kind: "mine"; key: string; material: Material; sw: MineSwitch; stuck: Stuck }
  | { kind: "exchange"; key: string; stuck: Stuck & { offer: NonNullable<Stuck["offer"]> } }
  /** Nothing of a material coming in: the mine of yours that could work it best, or else the nearest unheld world known to yield it well. */
  | { kind: "scarce"; key: string; material: Material; sw: MineSwitch | null; source: Body | null }
  | { kind: "limiter"; key: string; side: "energy" | "capacity"; have: number; need: number; focus: { body: Body; infra: InfraKind } | null };

export type WindowAction = "survey" | "claim" | "pacify";

/** Lower is more urgent. */
const PRIORITY: Record<Observation["kind"], number> = {
  salvo: -1,
  inbound: 1,
  battle: 2,
  besieged: 2,
  rival_ascension: 3,
  relay_cut: 4,
  rival_run: 6,
  stalled: 7,
  siege: 8,
  window: 9,
  mine: 10,
  exchange: 11,
  scarce: 12,
  limiter: 13,
};

/**
 * Observations that stay while they are true; the rest are advice and retire.
 * A rival run is urgent only when finishing it wins the match: an earlier
 * run is announced, said once, and then left to the rival strip.
 */
const URGENT: ReadonlySet<Observation["kind"]> = new Set(["salvo", "inbound", "battle", "besieged", "rival_ascension", "relay_cut", "stalled"]);

/** Ticks advice is shown before it retires, and ticks it then stays quiet. */
export const ADVICE_HOLD = 30;
export const ADVICE_REST = 240;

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

  for (const t of f.transits) {
    if (t.owner !== "rival" || (t.kind !== "raid" && t.kind !== "assault" && t.kind !== "fleet")) continue;
    const target = bodyById(f, t.destination);
    if (target?.owner === "you") out.push({ kind: "inbound", key: `inbound:${t.id}`, transit: t, target });
  }

  for (const b of f.bodies) {
    const c = b.contest;
    if (!c) continue;
    const role = roleIn(c, b, f.you);
    // a battle the viewer fights in, either side (a relief of a world of yours included): it leads to the card's orders
    if (c.stage === "orbit_battle" || c.stage === "surface_battle") {
      if (c.engagement && role !== "observer") out.push({ kind: "battle", key: `battle:${b.id}:${c.stage}`, body: b, role, relief: isRelief(c, b) });
      continue;
    }
    if (c.attacker !== "you" && b.owner === "you") out.push({ kind: "besieged", key: `besieged:${b.id}:${c.stage}`, body: b, stage: c.stage, remaining: c.remaining_ticks });
    else if (c.attacker === "you") out.push({ kind: "siege", key: `siege:${b.id}:${c.stage}`, body: b, stage: c.stage, remaining: c.remaining_ticks });
  }

  const stalled = !!f.training?.stalled;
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

  // something you want is refused for a material you make none of: a mine of yours that could work it first, the exchange only failing that
  const stuck = stuckFor(f);
  const sw = stuck ? bestSwitch(f, stuck.material) : null;
  if (stuck && sw) out.push({ kind: "mine", key: `mine:${stuck.material}:${sw.body.id}`, material: stuck.material, sw, stuck });
  else if (stuck?.offer) out.push({ kind: "exchange", key: `exchange:${stuck.material}`, stuck: { ...stuck, offer: stuck.offer } });

  for (const m of MATERIALS) {
    if (f.income[m] > 0 || stuck?.material === m) continue;
    const near = bestSwitch(f, m);
    const source = near ? null : nearestSource(f, m);
    // nothing to point at: say nothing rather than nag
    if (!near && !source) continue;
    out.push({ kind: "scarce", key: `scarce:${m}`, material: m, sw: near, source });
  }

  const opt = f.training_option;
  if (opt && opt.owned_worlds >= opt.required_worlds && opt.available_throughput < opt.required_throughput && f.compute.limiter !== "balanced") {
    const side = f.compute.limiter;
    out.push({ kind: "limiter", key: `limiter:${side}`, side, have: opt.available_throughput, need: opt.required_throughput, focus: raiseTarget(f, side) });
  }

  return out.filter((o) => !hide.has(o.kind)).sort((a, b) => rank(a) - rank(b));
}

function rank(o: Observation): number {
  return PRIORITY[o.kind];
}

const NONE: ReadonlySet<Observation["kind"]> = new Set();

/**
 * The opponents still in the match whose state the advisor reads: every one
 * at a table (the one closest to winning first), keyed by id; in a duel, or
 * on a frame without a roster, the rival alone with the duel's keys.
 */
function theirs(f: Frame): Array<{ key: string; id: { player?: number }; training: Frame["players"][number]["training"]; home: number | null }> {
  const lead = f.rival?.id;
  const roster = (f.players ?? []).filter((p) => !p.you && !p.defeated);
  if (roster.length > 1) {
    return roster
      .sort((a, b) => Number(b.id === lead) - Number(a.id === lead) || a.id - b.id)
      .map((p) => ({ key: `:p${p.id}`, id: { player: p.id }, training: p.training, home: p.home }));
  }
  const r = f.rival;
  if (!r) return [];
  return [{ key: "", id: r.id !== undefined ? { player: r.id } : {}, training: r.training, home: r.home }];
}

/**
 * Launch windows on worlds worth reaching, soonest first. The engine offers a
 * window only when waiting saves enough within its own horizon
 * (`rules.navigation`: window_horizon, window_min, window_percent), so every
 * window it offers is worth a mention; the page adds no threshold of its own.
 */
export function windowsSoon(f: Frame): Extract<Observation, { kind: "window" }>[] {
  const out: Extract<Observation, { kind: "window" }>[] = [];
  for (const b of f.bodies) {
    if (b.owner === "you" || b.owner === "rival") continue;
    for (const action of ["pacify", "claim", "survey"] as const) {
      const o = b[action];
      if (!o?.window || !o.enabled) continue;
      if (f.transits.some((t) => t.owner === "you" && t.destination === b.id)) continue;
      out.push({ kind: "window", key: `window:${action}:${b.id}`, body: b, action, now: o.ticks, best: o.window.best_ticks, wait: o.window.wait_ticks });
      break;
    }
  }
  return out.sort((a, b) => a.wait - b.wait || b.now - b.best - (a.now - a.best));
}

/**
 * The nearest world nobody is known to hold that the frame says yields `m`
 * well (high, else medium): its yields are known once surveyed. Null when
 * no such world is known.
 */
export function nearestSource(f: Frame, m: Material): Body | null {
  let best: Body | null = null;
  let bestKey = [0, Infinity];
  for (const b of f.bodies) {
    if (b.owner || b.destroyed) continue;
    const rank = yieldRank(b, m);
    const t = reachTicks(b);
    if (rank < 2 || t === null) continue;
    if (rank > bestKey[0]! || (rank === bestKey[0] && t < bestKey[1]!)) {
      best = b;
      bestKey = [rank, t];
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

