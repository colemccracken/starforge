import { purseFor } from "./friction";
import type {
  AgentKind,
  AssaultOption,
  Body,
  Compute,
  ExpeditionOption,
  Frame,
  Infra,
  InfraEffect,
  InfraKind,
  ProjectOption,
  Resources,
  TrackKind,
} from "../sim/contract";
import { fragilityLine, reserve, shedFirst, splitOf, worstExposure, type ReservationPreview, newestAgent } from "./allocation";
import { MATERIALS, STAT_NAME, countWord, fmtDuration, fmtInt, type Material } from "./format";

/** The expeditions a world can be the target of. Raid and assault are the hostile ones. */
export type ExpeditionKind = "survey" | "claim" | "pacify" | "raid" | "assault";
export const EXPEDITIONS: readonly ExpeditionKind[] = ["survey", "claim", "pacify", "raid", "assault"];
/** Kinds that are always hostile. A fleet is hostile by where it goes (lib/war.ts `isAttack`). */
export const HOSTILE: ReadonlySet<string> = new Set<ExpeditionKind>(["raid", "assault"]);

export function isExpedition(name: string): name is ExpeditionKind {
  return (EXPEDITIONS as readonly string[]).includes(name);
}

/** What every option shares: a cost, and whether (and why not) it can be taken now. */
export interface OptionLike {
  cost: Resources;
  enabled: boolean;
  reason: string | null;
}

export type BodyAction =
  | { bodyId: number; kind: ExpeditionKind; option: ExpeditionOption }
  | { bodyId: number; kind: "upgrade" | "repair"; infra: InfraKind; option: ProjectOption; effect: InfraEffect | null }
  | OverdriveAction;

/** Flipping a world's overdrive switch, with the change the sim says it would make now (stage 7). */
export interface OverdriveAction {
  bodyId: number;
  kind: "overdrive";
  option: OptionLike;
  on: boolean;
  delta: { energy: number; capacity: number; throughput: number };
  unstall: boolean;
}

/** The mind's choices: each takes (or gives back) a share of free throughput. */
export type MindAction =
  | { bodyId: null; kind: "deploy" | "retire"; agent: AgentKind; option: OptionLike; throughput: number }
  | { bodyId: null; kind: "research"; track: TrackKind; option: OptionLike; throughput: number }
  | { bodyId: null; kind: "train"; option: OptionLike; throughput: number };

export type PreviewAction = BodyAction | MindAction;

const NO_COST: Resources = { common: 0, volatiles: 0, rare: 0 };

export function isMindAction(a: PreviewAction): a is MindAction {
  return a.bodyId === null;
}

/** The name that, with the kind, identifies an action: its family, agent, track or "next". */
export function actionName(a: PreviewAction): string {
  if ("infra" in a) return a.infra;
  if ("agent" in a) return a.agent;
  if ("track" in a) return a.track;
  return a.kind === "train" ? "next" : a.kind;
}

/** The mind's actions as the frame offers them now, disabled ones included. */
export function findMindAction(frame: Frame, kind: string, name: string): MindAction | null {
  switch (kind) {
    case "deploy":
    case "retire": {
      const a = frame.agents.find((x) => x.kind === name);
      if (!a) return null;
      if (kind === "retire") {
        if (!a.active) return null;
        return { bodyId: null, kind, agent: a.kind, throughput: a.throughput, option: { cost: NO_COST, enabled: true, reason: null } };
      }
      if (a.active) return null;
      return { bodyId: null, kind, agent: a.kind, throughput: a.throughput, option: { cost: NO_COST, enabled: a.deploy.enabled, reason: a.deploy.reason } };
    }
    case "research": {
      const t = frame.research?.tracks.find((x) => x.kind === name);
      if (!t?.next) return null;
      return { bodyId: null, kind, track: t.kind, throughput: t.next.throughput, option: t.next };
    }
    case "train": {
      const o = frame.training_option;
      if (!o) return null;
      return { bodyId: null, kind, throughput: o.required_throughput, option: { cost: o.cost, enabled: o.enabled, reason: o.enabled ? null : o.blockers[0] ?? null } };
    }
    default:
      return null;
  }
}

/** Re-read an action from a newer frame; null when it is no longer offered or changed kind. */
export function resolveAction(frame: Frame, a: { bodyId: number | null; kind: string; name: string }): PreviewAction | null {
  if (a.bodyId === null) return findMindAction(frame, a.kind, a.name);
  const live = findAction(frame, a.bodyId, a.name);
  return live && live.kind === a.kind ? live : null;
}

export type ProjectAction = Extract<BodyAction, { kind: "upgrade" | "repair" }>;

export function projectAction(body: Body, infra: Infra): ProjectAction | null {
  const option = infra.repair ?? infra.upgrade;
  if (!option || infra.project) return null;
  return {
    bodyId: body.id,
    kind: infra.repair ? "repair" : "upgrade",
    infra: infra.kind,
    option,
    effect: infra.repair || !body.connected ? null : infra.effect,
  };
}

/** Resolve the action actually offered by the panel, including disabled options. */
export function findAction(frame: Frame, bodyId: number, name: string): BodyAction | null {
  const body = frame.bodies.find(b => b.id === bodyId);
  if (!body) return null;
  if (isExpedition(name)) {
    const option = body[name];
    if (!option || frame.transits.some(t => t.owner === "you" && t.destination === bodyId && t.kind === name)) return null;
    return { bodyId, kind: name, option };
  }
  if (name === "overdrive") return overdriveAction(body);
  const infra = body.infrastructure?.find(i => i.kind === name);
  return infra ? projectAction(body, infra) : null;
}

/** The overdrive switch as a previewable action; null without the sim's numbers (older engines). */
export function overdriveAction(body: Body): OverdriveAction | null {
  const o = body.overdrive;
  if (!o?.delta) return null;
  return {
    bodyId: body.id,
    kind: "overdrive",
    option: { cost: NO_COST, enabled: o.enabled, reason: o.reason },
    on: o.on,
    delta: o.delta,
    unstall: o.would_unstall,
  };
}

function overdrivePreview(frame: Frame, action: OverdriveAction): ActionPreview {
  const c = frame.compute;
  const { delta } = action;
  const energy = c.energy + delta.energy;
  const capacity = c.capacity + delta.capacity;
  const throughput = c.throughput + delta.throughput;
  const limiter = energy === capacity ? "balanced" : energy < capacity ? "energy" : "capacity";
  const free = c.free + delta.throughput;
  const opt = frame.training_option;
  const crosses = !!opt && c.free < opt.required_throughput && free >= opt.required_throughput;
  let verdict: string;
  if (!action.option.enabled && action.option.reason) verdict = action.option.reason;
  else if (delta.throughput !== 0) {
    verdict = `Throughput ${fmtInt(c.throughput)} → ${fmtInt(throughput)}.`;
    if (action.unstall) verdict += ` Enough to restart ${frame.training?.target_name ?? "the stalled run"}.`;
    else if (crosses && opt) verdict += ` Enough throughput for ${opt.target_name}.`;
  } else if (delta.energy !== 0 || delta.capacity !== 0) {
    const stat = delta.energy !== 0 ? "energy" : "capacity";
    const n = stat === "energy" ? delta.energy : delta.capacity;
    verdict = `Throughput stays ${fmtInt(throughput)}. ${n > 0 ? "Adds" : "Removes"} ${fmtInt(Math.abs(n))} idle ${stat}.`;
  } else verdict = `Throughput stays ${fmtInt(throughput)}.`;
  const before = splitOf(c);
  return {
    cost: NO_COST,
    payment: payment(frame.stockpiles, frame.income, NO_COST),
    compute: { energy, capacity, throughput, limiter, free },
    change: { ...delta },
    income: null,
    worlds: null,
    newlyMeetsThroughput: crosses || action.unstall,
    allocation: delta.throughput !== 0 ? { before, after: { ...before, free }, part: "free", delta: delta.throughput } : null,
    verdict,
  };
}

/** Reserve dial headroom before hover so comparing actions never moves the live band. */
export function largestPreviewRail(frame: Frame): number {
  let largest = Math.max(frame.compute.energy, frame.compute.capacity);
  for (const body of frame.bodies) {
    for (const infra of body.infrastructure ?? []) {
      const action = projectAction(body, infra);
      const effect = action?.kind === "upgrade" ? action.effect : null;
      if (effect?.stat === "energy" || effect?.stat === "capacity") {
        largest = Math.max(largest, frame.compute[effect.stat] + effect.next - effect.current);
      }
    }
  }
  return largest;
}

export interface Payment {
  after: Resources;
  /** Zero when covered, null when this stock cannot catch up at the current rate. */
  waits: Record<Material, number | null>;
  wait: number | null;
}

export function payment(stock: Resources, income: Resources, cost: Resources): Payment {
  const after = { ...stock };
  const waits: Payment["waits"] = { common: 0, volatiles: 0, rare: 0 };
  let wait: number | null = 0;
  for (const m of MATERIALS) {
    after[m] -= cost[m];
    if (after[m] >= 0) continue;
    const seconds = income[m] > 0 ? Math.ceil(-after[m] / income[m]) : null;
    waits[m] = seconds;
    wait = wait === null || seconds === null ? null : Math.max(wait, seconds);
  }
  return { after, waits, wait };
}

// Both sims put the first blocker in reason. The contract has no separate blocker code.
export function costBlocked(option: Pick<OptionLike, "enabled" | "reason">): boolean {
  return !option.enabled && !!option.reason?.startsWith("Not enough ");
}

export interface ActionPreview {
  cost: Resources;
  payment: Payment;
  compute: Pick<Compute, "energy" | "capacity" | "throughput" | "limiter" | "free">;
  change: Pick<Compute, "energy" | "capacity" | "throughput">;
  income: { material: Material; now: number; after: number; change: number } | null;
  worlds: { now: number; after: number; required: number | null } | null;
  newlyMeetsThroughput: boolean;
  /** How the split of throughput would change, when it would. */
  allocation: ReservationPreview | null;
  verdict: string;
}

function mindPreview(frame: Frame, action: MindAction): ActionPreview {
  const c = frame.compute;
  const paid = payment(frame.stockpiles, frame.income, action.option.cost);
  const agent = "agent" in action ? frame.agents.find((a) => a.kind === action.agent) : undefined;
  let allocation: ReservationPreview;
  if (action.kind === "retire") allocation = reserve(c, "agents", agent?.suspended ? 0 : -action.throughput);
  else allocation = reserve(c, action.kind === "deploy" ? "agents" : action.kind === "research" ? "research" : "training", action.throughput);
  const free = allocation.after.free;
  let verdict: string;
  if (!action.option.enabled && action.option.reason && !costBlocked(action.option)) {
    verdict = action.option.reason;
  } else if (action.kind === "retire") {
    verdict = agent?.suspended ? "Suspended, it holds no throughput now." : `Free ${fmtInt(c.free)} → ${fmtInt(free)}.`;
  } else {
    verdict = `Free ${fmtInt(c.free)} → ${fmtInt(free)}.`;
    if (paid.wait === null) verdict += " Current income cannot cover the cost.";
    else if (paid.wait > 0) verdict += ` Affordable in ${fmtInt(paid.wait)} s.`;
    else {
      const running = frame.agents.filter((a) => a.active && !a.suspended).length;
      const project = frame.research?.active;
      const first = shedFirst({
        research: action.kind === "research" || (!!project && !project.paused),
        agents: running + (action.kind === "deploy" ? 1 : 0),
        newAgent: action.kind === "deploy" ? agent?.name ?? null : null,
        newest: newestAgent(frame.agents),
        training: action.kind === "train" || !!frame.training,
        ascension: action.kind === "train" ? frame.training_option?.kind === "ascension" : frame.training?.kind === "ascension",
      });
      const fragile = fragilityLine(free, worstExposure(frame), first);
      if (fragile) verdict += ` ${fragile}`;
    }
  }
  return {
    cost: action.option.cost,
    payment: paid,
    compute: { energy: c.energy, capacity: c.capacity, throughput: c.throughput, limiter: c.limiter, free },
    change: { energy: 0, capacity: 0, throughput: 0 },
    income: null,
    worlds: null,
    newlyMeetsThroughput: false,
    allocation,
    verdict,
  };
}

export function previewAction(frame: Frame, action: PreviewAction): ActionPreview {
  if (isMindAction(action)) return mindPreview(frame, action);
  if (action.kind === "overdrive") return overdrivePreview(frame, action);
  const c = frame.compute;
  const opt = frame.training_option;
  const effect = action.kind === "upgrade" ? action.effect : null;
  const gain = effect ? effect.next - effect.current : 0;
  const energy = c.energy + (effect?.stat === "energy" ? gain : 0);
  const capacity = c.capacity + (effect?.stat === "capacity" ? gain : 0);
  const throughput = Math.min(energy, capacity);
  const limiter = energy === capacity ? "balanced" : energy < capacity ? "energy" : "capacity";
  const change = { energy: energy - c.energy, capacity: capacity - c.capacity, throughput: throughput - c.throughput };
  const free = c.free + change.throughput;
  const crosses = !!opt && c.free < opt.required_throughput && free >= opt.required_throughput;
  let income: ActionPreview["income"] = null;
  if (effect && effect.stat !== "energy" && effect.stat !== "capacity") {
    const now = frame.income[effect.stat];
    income = { material: effect.stat, now, after: now + gain, change: gain };
  }
  let worlds: ActionPreview["worlds"] = null;
  if (action.kind === "claim") {
    const now = opt?.owned_worlds ?? frame.bodies.filter(b => b.connected).length;
    worlds = { now, after: now + 1, required: opt?.required_worlds ?? null };
  }
  // a world cut off from the network pays from its own stock
  const purse = purseFor(frame, action.bodyId);
  const paid = payment(purse.have, purse.income, action.option.cost);
  let verdict: string;
  if (action.kind === "assault" && "strength" in action.option) {
    verdict = assaultVerdict(action.option);
  } else if (!action.option.enabled && action.option.reason && !costBlocked(action.option)) {
    verdict = action.option.reason;
  } else if (change.throughput !== 0) {
    verdict = `Throughput ${fmtInt(c.throughput)} → ${fmtInt(throughput)}.`;
    if (crosses && opt) verdict += ` Enough throughput for ${opt.target_name}.`;
  } else if (gain > 0 && (effect?.stat === "energy" || effect?.stat === "capacity")) {
    verdict = `Throughput stays ${fmtInt(throughput)}. Adds ${fmtInt(gain)} idle ${effect.stat}.`;
  } else if (income) {
    verdict = `${STAT_NAME[income.material]} income ${fmtInt(income.now)} → ${fmtInt(income.after)} a second.`;
  } else if (worlds) {
    verdict = `Connected worlds ${fmtInt(worlds.now)} → ${fmtInt(worlds.after)}.`;
    if (worlds.required !== null) verdict += ` Training needs ${countWord(worlds.required)}.`;
  } else if (paid.wait === null) {
    verdict = "Current income cannot cover the cost.";
  } else if (paid.wait > 0) {
    verdict = `Affordable in ${fmtInt(paid.wait)} s.`;
  } else if (action.kind === "survey") {
    verdict = `Traits revealed in ${fmtDuration(action.option.ticks)}.`;
  } else if (action.kind === "pacify") {
    verdict = `Remnant cleared in ${fmtDuration(action.option.ticks)}.`;
  } else if (action.kind === "raid") {
    const name = frame.bodies.find(b => b.id === action.bodyId)?.name ?? "its";
    verdict = `Cuts ${name}'s relay in ${fmtDuration(action.option.ticks)}.`;
  } else if (action.kind === "assault") {
    verdict = assaultVerdict(action.option);
  } else if (action.kind === "repair") {
    verdict = "Repair cost covered.";
  } else {
    verdict = `Throughput stays ${fmtInt(throughput)}.`;
  }
  const before = splitOf(c);
  return {
    cost: action.option.cost,
    payment: paid,
    compute: { energy, capacity, throughput, limiter, free },
    change,
    income,
    worlds,
    newlyMeetsThroughput: crosses,
    allocation: change.throughput !== 0 ? { before, after: { ...before, free }, part: "free", delta: change.throughput } : null,
    verdict,
  };
}

/** Strength against defence decides an assault; say it plainly, with the frame's two numbers. */
export function assaultVerdict(option: ExpeditionOption | AssaultOption): string {
  if (!("strength" in option)) return `Lands in ${fmtDuration(option.ticks)}.`;
  const { strength, defence } = option;
  return strength > defence
    ? `Strength ${fmtInt(strength)} against defence ${fmtInt(defence)}, as last seen.`
    : `Strength ${fmtInt(strength)} against defence ${fmtInt(defence)}: not enough.`;
}
