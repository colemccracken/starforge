/**
 * How free throughput is shared, read from the frame. Throughput is split
 * into upkeep, training, agents, research and free (the contract's
 * invariant). When it falls short the sim sheds load in a fixed order:
 * research pauses (the newest project first; each project pauses and resumes
 * by itself), then agents suspend, then training stalls. Everything
 * here is arithmetic on the frame's own numbers; the sim decides what is
 * shed, this only says what it decided and what each side of a choice costs.
 */
import type { Agent, Body, Compute, Frame, Research, ResearchProject } from "../sim/contract";
import { fmtInt } from "./format";

/** The drawer is available as soon as any track is unlocked, even when materials are short. */
export function mindAwake(f: Pick<Frame, "agents" | "research" | "model">): boolean {
  if (!f.agents.length && !f.research) return false;
  if (f.model.tier >= 2) return true;
  return f.agents.some((a) => a.active || a.deploy.enabled) || !!f.research?.projects.length || !!f.research?.tracks.some((t) => t.min_level <= f.model.tier || t.options.some(o => o.enabled));
}

export interface Split {
  upkeep: number;
  training: number;
  agents: number;
  research: number;
  free: number;
}

export const SPLIT_KEYS = ["upkeep", "training", "agents", "research", "free"] as const;
export type SplitKey = (typeof SPLIT_KEYS)[number];

export function splitOf(c: Compute): Split {
  return { upkeep: c.upkeep, training: c.training, agents: c.agents, research: c.research, free: c.free };
}

/** What the sim has shed, and the throughput each shed load is waiting for. */
export interface Shed {
  /** The run cannot progress. */
  trainingStalled: boolean;
  /** Throughput the run needs and is not getting (0 when it holds its reservation, e.g. a cut site). */
  training: number;
  /** Deployed agents that are suspended, in the frame's order. */
  agents: Agent[];
  agentsThroughput: number;
  /** Any research project paused. */
  researchPaused: boolean;
  /** The paused projects, oldest first. */
  projects: ResearchProject[];
  /** The paused projects' reservations together. */
  research: number;
  /** Throughput all shed loads together are waiting for. */
  total: number;
  /** How much more throughput would let every shed load run again (0 when the shortfall is not throughput). */
  short: number;
}

export function shedOf(f: Pick<Frame, "compute" | "training" | "agents" | "research">): Shed {
  const run = f.training;
  const training = run && f.compute.training < run.required_throughput ? run.required_throughput - f.compute.training : 0;
  const agents = f.agents.filter((a) => a.active && a.suspended);
  const agentsThroughput = agents.reduce((s, a) => s + a.throughput, 0);
  const projects = (f.research?.projects ?? []).filter((p) => p.paused);
  const research = projects.reduce((s, p) => s + p.throughput, 0);
  const total = training + agentsThroughput + research;
  return {
    trainingStalled: !!run?.stalled,
    training,
    agents,
    agentsThroughput,
    researchPaused: projects.length > 0,
    projects,
    research,
    total,
    short: Math.max(0, total - f.compute.free),
  };
}

export function anyShed(s: Shed): boolean {
  return s.trainingStalled || s.agents.length > 0 || s.researchPaused;
}

/**
 * What a single relay cut on one of your worlds would take out of
 * throughput, at worst: the pooled energy and capacity lose that world's
 * output, and throughput is the lesser of what is left.
 */
export interface Exposure {
  body: Body;
  /** Throughput lost if this world dropped out of the pool. */
  loss: number;
}

export function worstExposure(f: Pick<Frame, "bodies" | "compute">): Exposure | null {
  const { energy, capacity, throughput } = f.compute;
  let worst: Exposure | null = null;
  for (const b of f.bodies) {
    if (b.owner !== "you" || b.connected !== true || b.relay?.status === "cut" || !b.output) continue;
    const loss = throughput - Math.max(0, Math.min(energy - b.output.energy, capacity - b.output.capacity));
    if (loss > 0 && (!worst || loss > worst.loss)) worst = { body: b, loss };
  }
  return worst;
}

/** A research track's name, from the frame. */
export function trackName(research: Pick<Research, "tracks"> | null | undefined, track: string): string {
  return research?.tracks.find((t) => t.kind === track)?.name ?? "Research";
}

/** The running project started last, which the sim pauses first; null when none runs. */
export function newestProject(research: Pick<Research, "projects"> | null | undefined): ResearchProject | null {
  const running = (research?.projects ?? []).filter((p) => !p.paused);
  return running.at(-1) ?? null;
}

/**
 * The order loads are shed in, as the contract states it: research first
 * (the newest project), agents next, training last.
 */
export type ShedFirst = { kind: "research"; name: string | null } | { kind: "agent"; name: string | null } | { kind: "training"; ascension: boolean } | null;

/**
 * What would go first if throughput fell, given what will be running. The
 * contract sheds agents most recently deployed first; the frame does not
 * say which that is, so an agent is named only when it is the one just
 * being deployed (it is then the most recent).
 */
export function shedFirst(opts: {
  research: boolean;
  /** The project that would be newest (the one just being started, else the last running), when known. */
  project?: string | null;
  agents: number;
  newAgent?: string | null;
  /** The running agent deployed last (highest `deploy_order`), when the sim says. */
  newest?: string | null;
  training: boolean;
  ascension?: boolean;
}): ShedFirst {
  if (opts.research) return { kind: "research", name: opts.project ?? null };
  if (opts.newAgent) return { kind: "agent", name: opts.newAgent };
  if (opts.agents > 0) return { kind: "agent", name: opts.newest ?? null };
  if (opts.training) return { kind: "training", ascension: !!opts.ascension };
  return null;
}

export function shedVerb(s: ShedFirst): string | null {
  if (!s) return null;
  switch (s.kind) {
    case "research":
      return s.name ? `pause ${s.name}` : "pause research";
    case "agent":
      return s.name ? `suspend the ${s.name}` : "suspend an agent";
    case "training":
      return s.ascension ? "interrupt the ascension" : "stall training";
  }
}

/**
 * The second line of a reservation preview: how much room is left, and
 * what a single cut relay would shed first. Null when the worst cut still
 * leaves room for everything.
 */
export function fragilityLine(free: number, exposure: Exposure | null, first: ShedFirst): string | null {
  if (!exposure || !first) return null;
  if (exposure.loss <= free) return null;
  const verb = shedVerb(first);
  return verb ? `A cut relay on ${exposure.body.name} would ${verb} first.` : null;
}

function list(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/**
 * One sentence naming what is shed and why, for the line under the gauge.
 * Null when nothing is shed.
 */
export function shedSentence(f: Pick<Frame, "compute" | "training" | "agents" | "research" | "bodies">): string | null {
  const s = shedOf(f);
  if (!anyShed(s)) return null;
  const parts: string[] = [];
  const run = f.training;
  if (s.trainingStalled && run) parts.push(run.kind === "ascension" ? "ascension interrupted" : "training stalled");
  if (s.agents.length === 1) parts.push(`${s.agents[0]!.name} suspended`);
  else if (s.agents.length > 1) parts.push(`${s.agents.length} agents suspended`);
  if (s.projects.length === 1) {
    const p = s.projects[0]!;
    parts.push(`${p.name ?? trackName(f.research, p.track)} paused`);
  } else if (s.projects.length > 1) parts.push(`${s.projects.length} research projects paused`);
  const head = list(parts);
  const first = head.charAt(0).toUpperCase() + head.slice(1);
  // a run that keeps its reservation but cannot progress is held by its site or worlds, not throughput
  if (run?.stalled && s.training === 0) {
    const site = run.site !== null ? f.bodies.find((b) => b.id === run.site) : undefined;
    if (site?.relay?.status === "cut") return `${first}: ${site.name}’s relay is cut.`;
  }
  if (s.short > 0) {
    const lim = f.compute.limiter === "balanced" ? "" : `; ${f.compute.limiter} is the limiter`;
    return `${first}. ${fmtInt(s.short)} more throughput runs ${parts.length > 1 || s.agents.length > 1 || s.projects.length > 1 ? "them all" : "it"}${lim}.`;
  }
  return `${first}.`;
}

export interface ReservationPreview {
  before: Split;
  after: Split;
  /** Which part of the split the action changes. */
  part: SplitKey;
  /** The throughput moved into (positive) or out of (negative) that part. */
  delta: number;
}

/** A new reservation of `amount`, taken from free. */
export function reserve(c: Compute, part: SplitKey, amount: number): ReservationPreview {
  const before = splitOf(c);
  const after = { ...before, [part]: before[part] + amount, free: before.free - amount };
  return { before, after, part, delta: amount };
}

/** The running agent deployed last, which the sim sheds first; null when the frame does not say. */
export function newestAgent(agents: readonly Pick<Agent, "name" | "active" | "suspended" | "deploy_order">[]): string | null {
  let best: { name: string; order: number } | null = null;
  for (const a of agents) {
    if (!a.active || a.suspended || a.deploy_order === null) continue;
    if (!best || a.deploy_order > best.order) best = { name: a.name, order: a.deploy_order };
  }
  return best?.name ?? null;
}
