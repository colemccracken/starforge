/**
 * The log as the player reads it: events grouped where the sim repeats
 * itself, and an agent's own acts attributed to the agent. Pure.
 *
 * Collapsing: the rival's expeditions are sighted over and over as they
 * cross your sensors. Those lines fold into one entry ("Rival expeditions
 * sighted ×5") while they keep coming. Never folded: first contact (the
 * first sighting of the match), anything about one of your worlds, a raid
 * target the sim located (a sighting that names a relay), and one that names a
 * rival colony or homeworld, since each of those is news.
 *
 * The war repeats itself too: the same craft is reported again as it closes
 * (events carry its transit id), and a queue finishes units one by one at the
 * same world. Those fold by craft, and by world and unit.
 *
 * A battle (stage 12) reports every round. Rounds at one world and stage fold
 * into one entry that keeps the newest round and adds up what every round
 * cost each side; a battle's start, its end and any retreat stand alone. A
 * new battle at the same world and stage starts a new fold.
 */
import type { Agent, Body, GameEvent } from "../sim/contract";
import { lossesOf } from "./text";

export interface LogEntry {
  /** The newest event of the entry; its line and marker are used. */
  event: GameEvent;
  /** What it folds by: "sighted" for the rival's expeditions, else a craft or a world's unit; null when it never folds. */
  key: string | null;
  /** How many events the entry stands for (1 when not folded). */
  count: number;
  /** Tick of the oldest event folded in. */
  since: number;
  /** A battle's folded rounds: how many, and what they cost the attacker and the defender in all. */
  rounds?: { count: number; attacker: number; defender: number };
}

/** Sightings this close together (ticks) fold into one entry. */
export const FOLD_WINDOW = 120;

/** Speak the actor once, including possessives and folded sightings. */
export function spokenPrefix(name: string, sentence: string): string {
  const text = sentence.trimStart().toLowerCase();
  const actor = name.toLowerCase();
  const startsWithActor = (s: string) => s.startsWith(actor) && !/[\p{L}\p{N}_]/u.test(s.charAt(actor.length));
  if (startsWithActor(text) || (actor === "rival" && startsWithActor(text.replace(/^the /, "")))) return "";
  return `${name}: `;
}

/** May this event fold into a run of its kind? `first` is the match's first sighting. */
export function foldable(e: GameEvent, bodies: readonly Body[], first: number | null): boolean {
  if (e.kind !== "rival_sighted") return false;
  if (e.index === first) return false;
  if (/\brelay\b/i.test(e.text)) return false;
  if (/colony|homeworld/i.test(e.text)) return false;
  if (e.body !== null && bodies.find((b) => b.id === e.body)?.owner === "you") return false;
  return true;
}

/** The fold an event joins, or null when it stands alone. */
export function foldKey(e: GameEvent, bodies: readonly Body[], first: number | null): string | null {
  if (e.kind === "rival_sighted") return foldable(e, bodies, first) ? "sighted" : null;
  // a battle's rounds, by world and stage; a parting volley at a retreat stands alone
  if (e.kind === "battle_round" && e.body !== null && lossesOf(e) && !/parting fire/i.test(e.text)) return roundKey(e.body, e.data);
  if (e.kind === "unit_built" && e.body !== null) return `unit:${e.body}:${e.text}`;
  // the same craft, reported again: one entry per kind of report
  if (e.transit !== null && e.transit !== undefined && (e.kind === "rival_incoming" || e.kind === "rival_fleet_sighted")) return `${e.kind}:${e.transit}`;
  return null;
}

/**
 * Newest first, at most `limit` entries. `firstSighting` is the index of the
 * first rival_sighted event of the match, when known (it may have scrolled
 * out of the kept events; then nothing in view is first contact).
 */
export function logEntries(events: readonly GameEvent[], bodies: readonly Body[], limit: number, firstSighting: number | null): LogEntry[] {
  const out: LogEntry[] = [];
  const runs = new Map<string, LogEntry>();
  for (let i = events.length - 1; i >= 0 && out.length <= limit; i--) {
    const e = events[i]!;
    const key = foldKey(e, bodies, firstSighting);
    if (key !== null) {
      const run = runs.get(key);
      const l = e.kind === "battle_round" ? lossesOf(e) : null;
      if (run && run.since - e.tick <= FOLD_WINDOW) {
        run.count++;
        run.since = e.tick;
        if (run.rounds && l) {
          run.rounds.count++;
          run.rounds.attacker += l.attacker;
          run.rounds.defender += l.defender;
        }
        continue;
      }
      const fresh: LogEntry = { event: e, key, count: 1, since: e.tick, ...(l ? { rounds: { count: 1, attacker: l.attacker, defender: l.defender } } : {}) };
      runs.set(key, fresh);
      out.push(fresh);
      continue;
    }
    // reading back in time, a battle's start closes the fold of its rounds: an earlier battle there is another entry
    if (e.kind === "battle_started" && e.body !== null) runs.delete(roundKey(e.body, e.data));
    out.push({ event: e, key: null, count: 1, since: e.tick });
  }
  return out.slice(0, limit);
}

function roundKey(body: number, data: GameEvent["data"]): string {
  return `round:${body}:${data && "stage" in data ? data.stage : "?"}`;
}

/**
 * The line for a folded entry, or null when the entry is a single event.
 * `line` is the newest event's own line, for folds that keep it.
 */
export function foldedLine(entry: LogEntry, line?: string): string | null {
  // a battle's rounds have their own running line (text.ts roundsLine)
  if (entry.rounds) return null;
  if (entry.count <= 1) return null;
  if (entry.key === "sighted" || !line) return `Rival expeditions sighted ×${entry.count}.`;
  return `${line.replace(/\.$/, "")} ×${entry.count}.`;
}

/**
 * The agent an event belongs to. The sim names it (`event.agent`); older
 * engines did not, and their agent_* sentences start with the agent's name
 * ("Maintenance Overseer ordered repairs ..."), which is read instead. The
 * rest of the sentence is the act, in the sim's words.
 */
export function agentOf(e: GameEvent, agents: readonly Pick<Agent, "kind" | "name">[]): { agent: Pick<Agent, "kind" | "name">; act: string } | null {
  if (e.agent) {
    const a = agents.find((x) => x.kind === e.agent);
    if (a) {
      const rest = e.text.startsWith(a.name) ? e.text.slice(a.name.length).trim() : e.text;
      return { agent: a, act: rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : e.text };
    }
  }
  if (!e.kind.startsWith("agent_")) return null;
  for (const a of agents) {
    if (e.text.startsWith(a.name)) {
      const rest = e.text.slice(a.name.length).trim();
      return { agent: a, act: rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : e.text };
    }
  }
  return null;
}
