/**
 * The log as the player reads it: events grouped where the sim repeats
 * itself, and an agent's own acts attributed to the agent. Pure.
 *
 * Collapsing: the rival's expeditions are sighted over and over as they
 * cross your sensors. Those lines fold into one entry ("Rival expeditions
 * sighted ×5") while they keep coming. Never folded: first contact (the
 * first sighting of the match), anything about one of your worlds, a raid
 * target the sim located (infra relay_uplink), and a sighting that names a
 * rival colony or homeworld, since each of those is news.
 */
import type { Agent, Body, GameEvent } from "../sim/contract";

export interface LogEntry {
  /** The newest event of the entry; its line and marker are used. */
  event: GameEvent;
  /** How many events the entry stands for (1 when not folded). */
  count: number;
  /** Tick of the oldest event folded in. */
  since: number;
}

/** Sightings this close together (ticks) fold into one entry. */
export const FOLD_WINDOW = 120;

/** May this event fold into a run of its kind? `first` is the match's first sighting. */
export function foldable(e: GameEvent, bodies: readonly Body[], first: number | null): boolean {
  if (e.kind !== "rival_sighted") return false;
  if (e.index === first) return false;
  if (e.infra === "relay_uplink") return false;
  if (/colony|homeworld/i.test(e.text)) return false;
  if (e.body !== null && bodies.find((b) => b.id === e.body)?.owner === "you") return false;
  return true;
}

/**
 * Newest first, at most `limit` entries. `firstSighting` is the index of the
 * first rival_sighted event of the match, when known (it may have scrolled
 * out of the kept events; then nothing in view is first contact).
 */
export function logEntries(events: readonly GameEvent[], bodies: readonly Body[], limit: number, firstSighting: number | null): LogEntry[] {
  const out: LogEntry[] = [];
  let run: LogEntry | null = null;
  for (let i = events.length - 1; i >= 0 && out.length <= limit; i--) {
    const e = events[i]!;
    if (foldable(e, bodies, firstSighting)) {
      if (run && run.since - e.tick <= FOLD_WINDOW) {
        run.count++;
        run.since = e.tick;
        continue;
      }
      run = { event: e, count: 1, since: e.tick };
      out.push(run);
      continue;
    }
    out.push({ event: e, count: 1, since: e.tick });
  }
  return out.slice(0, limit);
}

/** The line for a folded entry, or null when the entry is a single event. */
export function foldedLine(entry: LogEntry): string | null {
  if (entry.count <= 1) return null;
  return `Rival expeditions sighted ×${entry.count}.`;
}

/**
 * The agent an event belongs to: agent_* events start with the agent's name
 * in the sim's sentence ("Maintenance Overseer ordered repairs ..."). The
 * rest of the sentence is the act, in the sim's words.
 */
export function agentOf(e: GameEvent, agents: readonly Pick<Agent, "kind" | "name">[]): { agent: Pick<Agent, "kind" | "name">; act: string } | null {
  if (!e.kind.startsWith("agent_")) return null;
  for (const a of agents) {
    if (e.text.startsWith(a.name)) {
      const rest = e.text.slice(a.name.length).trim();
      return { agent: a, act: rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : e.text };
    }
  }
  return null;
}
