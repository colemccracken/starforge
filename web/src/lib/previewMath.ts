import type { AssaultOption, Body, Compute, ExpeditionOption, Frame, Infra, InfraEffect, InfraKind, ProjectOption, Resources } from "../sim/contract";
import { MATERIALS, STAT_NAME, countWord, fmtDuration, fmtInt, type Material } from "./format";

/** The expeditions a world can be the target of. Raid and assault are the hostile ones. */
export type ExpeditionKind = "survey" | "claim" | "pacify" | "raid" | "assault";
export const EXPEDITIONS: readonly ExpeditionKind[] = ["survey", "claim", "pacify", "raid", "assault"];
export const HOSTILE: ReadonlySet<ExpeditionKind> = new Set(["raid", "assault"]);

export function isExpedition(name: string): name is ExpeditionKind {
  return (EXPEDITIONS as readonly string[]).includes(name);
}

export type PreviewAction =
  | { bodyId: number; kind: ExpeditionKind; option: ExpeditionOption }
  | { bodyId: number; kind: "upgrade" | "repair"; infra: InfraKind; option: ProjectOption; effect: InfraEffect | null };

export function projectAction(body: Body, infra: Infra): PreviewAction | null {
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
export function findAction(frame: Frame, bodyId: number, name: string): PreviewAction | null {
  const body = frame.bodies.find(b => b.id === bodyId);
  if (!body) return null;
  if (isExpedition(name)) {
    const option = body[name];
    if (!option || frame.transits.some(t => t.owner === "you" && t.destination === bodyId && t.kind === name)) return null;
    return { bodyId, kind: name, option };
  }
  const infra = body.infrastructure?.find(i => i.kind === name);
  return infra ? projectAction(body, infra) : null;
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
export function costBlocked(option: Pick<ProjectOption, "enabled" | "reason">): boolean {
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
  verdict: string;
}

export function previewAction(frame: Frame, action: PreviewAction): ActionPreview {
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
  const paid = payment(frame.stockpiles, frame.income, action.option.cost);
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
  return {
    cost: action.option.cost,
    payment: paid,
    compute: { energy, capacity, throughput, limiter, free },
    change,
    income,
    worlds,
    newlyMeetsThroughput: crosses,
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
