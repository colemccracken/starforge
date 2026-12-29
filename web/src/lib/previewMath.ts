import { purseFor } from "./friction";
import { defenceIntel, defenceTick, forecastOf, known, observationTime, unknownDefence, verdictOf } from "./war";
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
  ResearchOption,
  Resources,
  TrackKind,
} from "../sim/contract";
import { fragilityLine, reserve, shedFirst, splitOf, worstExposure, type ReservationPreview, newestAgent, newestProject } from "./allocation";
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
  | { bodyId: number; kind: "upgrade" | "repair"; infra: InfraKind; option: ProjectOption; effect: InfraEffect | null };

/** The mind's choices: each takes (or gives back) a share of free throughput. */
export type MindAction =
  | { bodyId: null; kind: "deploy" | "retire"; agent: AgentKind; option: OptionLike; throughput: number }
  | { bodyId: null; kind: "research"; track: TrackKind; option: ResearchOption; throughput: number }
  | { bodyId: null; kind: "train"; option: OptionLike; throughput: number };

export type PreviewAction = BodyAction | MindAction;

const NO_COST: Resources = { common: 0, volatiles: 0, rare: 0 };

export function isMindAction(a: PreviewAction): a is MindAction {
  return a.bodyId === null;
}

/** The name that, with the kind, identifies an action: its family, agent, research ID or "next". */
export function actionName(a: PreviewAction): string {
  if ("infra" in a) return a.infra;
  if ("agent" in a) return a.agent;
  if ("track" in a) return a.option.id;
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
      for (const t of frame.research?.tracks ?? []) {
        // Retain track-only preview pins. A project ID always resolves to its
        // own quote or disappears when complete, never to a different project.
        const option = name === t.kind ? t.next : t.options.find(o => o.id === name);
        if (option) return { bodyId: null, kind, track: t.kind, throughput: option.throughput, option };
      }
      return null;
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
        const other = effect.stat === "energy" ? "capacity" : "energy";
        largest = Math.max(largest, frame.compute[effect.stat] + effect.next - effect.current,
          frame.compute[other] + (effect.paired_gain ?? 0));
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
    else if (paid.wait > 0) verdict += ` Affordable in ${fmtDuration(paid.wait)}.`;
    else {
      const running = frame.agents.filter((a) => a.active && !a.suspended).length;
      // a project just started is the newest, so it is the first research paused
      const newest = newestProject(frame.research);
      const first = shedFirst({
        research: action.kind === "research" || !!newest,
        project: action.kind === "research" ? action.option.name : newest?.name ?? null,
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
  const c = frame.compute;
  const opt = frame.training_option;
  const effect = action.kind === "upgrade" ? action.effect : null;
  const gain = effect ? effect.next - effect.current : 0;
  const energy = c.energy + (effect?.stat === "energy" ? gain : effect?.paired_gain ?? 0);
  const capacity = c.capacity + (effect?.stat === "capacity" ? gain : effect?.paired_gain ?? 0);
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
    verdict = assaultVerdict(action.option, frame.bodies.find(b => b.id === action.bodyId), frame.tick);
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
    verdict = `Affordable in ${fmtDuration(paid.wait)}.`;
  } else if (action.kind === "survey") {
    const refresh = frame.bodies.find(b => b.id === action.bodyId)?.intel === "surveyed";
    verdict = `${refresh ? "Defences updated" : "Traits revealed"} in ${fmtDuration(action.option.ticks)}.`;
  } else if (action.kind === "pacify") {
    verdict = `Remnant cleared in ${fmtDuration(action.option.ticks)}.`;
  } else if (action.kind === "raid") {
    const body = frame.bodies.find(b => b.id === action.bodyId);
    const intel = body && defenceIntel(body, frame.tick);
    const raid = body?.raid;
    if (intel?.kind === "unknown") verdict = "Orbital defence unknown. Survey before raiding.";
    else if (raid && known(raid.strength) && known(raid.defence)) {
      const date = intel?.kind === "seen" ? ` ${observationTime(intel.observedTick)}` : "";
      verdict = `Orbital defence ${fmtInt(raid.defence)}${date}. ${raid.strength > raid.defence ? "The raid lands" : "The raid is repelled"}.`;
    } else verdict = `Raid arrives in ${fmtDuration(action.option.ticks)}.`;
  } else if (action.kind === "assault") {
    verdict = `Lands in ${fmtDuration(action.option.ticks)}.`;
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

/** The orbital comparison alone cannot predict whether the landing succeeds. */
export function assaultVerdict(option: ExpeditionOption | AssaultOption, body: Body | undefined, tick: number): string {
  if (!("strength" in option)) return `Lands in ${fmtDuration(option.ticks)}.`;
  const forecast = forecastOf(option.forecast);
  const intel = body && defenceIntel(body, tick);
  if (forecast ? unknownDefence(forecast) : intel?.kind === "unknown" || !known(option.defence)) {
    return "Defence unknown. Survey before attacking.";
  }
  const stale = forecast?.stale ?? (intel?.kind === "seen");
  const date = stale ? ` ${observationTime(body ? defenceTick(body) : null)}` : "";
  const outcome = forecast ? verdictOf(forecast, "attack").title : option.strength > option.defence ? "Wins orbit" : "Lost in orbit";
  return `Orbit ${fmtInt(option.strength)} against ${fmtInt(option.defence)}${date}. ${outcome}.`;
}
