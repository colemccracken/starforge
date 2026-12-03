/**
 * Who is who at the table. Pure: reads `frame.players` and the `*_id` fields
 * the sim sends wherever it says "rival", and answers the questions the UI
 * asks about players: which one holds this world, what to call them, which
 * colour slot and mark they wear, who is still in.
 *
 * Identity is three things at once, so colour never carries it alone:
 *  - the colour slot the sim gives (`Player.colour`: 0 is always you, the
 *    opponents 1 to 3 in seat order), which picks a palette in tokens.css;
 *  - a mark (the shape on the map, beside every name): your four-pointed
 *    star, then a diamond, a triangle and a square;
 *  - the name ("Sovereign 3"), which the UI prints wherever it once said
 *    "the rival".
 *
 * A two-seat match reads exactly as it always did: the one opponent is slot
 * 1 (teal, the diamond), and it is still called by its name.
 */
import type { Body, Frame, GameEvent, Owner, Player, Transit } from "../sim/contract";

export type Slot = 0 | 1 | 2 | 3;
export type Mark = "star" | "diamond" | "triangle" | "square";

const MARKS: readonly Mark[] = ["star", "diamond", "triangle", "square"];

type Table = Pick<Frame, "players" | "you">;

export function markOf(slot: Slot): Mark {
  return MARKS[slot]!;
}

/** Clamp whatever the sim sent to a slot the palette has. */
export function asSlot(n: number | null | undefined): Slot {
  return n === 1 || n === 2 || n === 3 ? n : 0;
}

export function playerOf(f: Table, id: number | null | undefined): Player | null {
  if (id === null || id === undefined) return null;
  return f.players.find((p) => p.id === id) ?? null;
}

export function me(f: Table): Player | null {
  return f.players.find((p) => p.you) ?? playerOf(f, f.you);
}

/** Everyone but you, in seat order, the defeated included. */
export function opponents(f: Table): Player[] {
  return f.players.filter((p) => !p.you);
}

/** Opponents still in the match. */
export function standing(f: Table): Player[] {
  return opponents(f).filter((p) => !p.defeated);
}

/** A person at a hosted table: the sim gives humans no personality (older engines' bots default to one in normalize). */
export function isHuman(p: Pick<Player, "personality" | "you">): boolean {
  return !p.you && p.personality === null;
}

/** "its" for a sovereign the sim plays, "their" for a person. */
export function its(p: Pick<Player, "personality" | "you"> | null | undefined): string {
  return p && isHuman(p) ? "their" : "its";
}

/** More than one opponent: the table, rather than a duel. */
export function isTable(f: Pick<Frame, "players" | "match">): boolean {
  return Math.max(f.match.players, f.players.length) > 2;
}

/**
 * A game with no opponents at all (the table was set empty): the same game,
 * alone with the star. Not the opening fixture, and not a table whose
 * opponents have all fallen (they are still listed, defeated).
 */
export function isSolo(f: Pick<Frame, "players" | "match">): boolean {
  return f.match.mode !== "opening" && Math.max(f.match.players, f.players.length) <= 1;
}

/**
 * The colour slot of a player id. An id the roster does not list (a frame
 * that lost a player) falls back to the duel's slots: you 0, anyone else 1.
 */
export function slotOf(f: Table, id: number | null | undefined): Slot {
  if (id === null || id === undefined) return 0;
  const p = playerOf(f, id);
  if (p) return asSlot(p.colour);
  return id === f.you ? 0 : 1;
}

/** The slot of an owner word plus the id the sim gave with it. */
export function slotOfOwner(f: Table, owner: Owner | null, id: number | null | undefined): Slot | null {
  if (!owner) return null;
  if (owner === "you") return 0;
  return id === null || id === undefined ? 1 : slotOf(f, id);
}

/** Which player holds a world, as far as you know. */
export function holderOf(f: Table, b: Pick<Body, "owner" | "owner_id">): Player | null {
  if (!b.owner) return null;
  if (b.owner === "you") return me(f);
  return playerOf(f, b.owner_id);
}

export function bodySlot(f: Table, b: Pick<Body, "owner" | "owner_id">): Slot | null {
  return slotOfOwner(f, b.owner, b.owner_id);
}

export function transitSlot(f: Table, t: Pick<Transit, "owner" | "owner_id">): Slot {
  return slotOfOwner(f, t.owner, t.owner_id) ?? 0;
}

/**
 * A player's name for a sentence: "you" for the viewer, the sim's name for
 * anyone else ("Sovereign 3"), or `fallback` when the id is unknown.
 */
export function nameOf(f: Table, id: number | null | undefined, fallback = "the rival"): string {
  if (id !== null && id !== undefined && id === f.you) return "you";
  return playerOf(f, id)?.name ?? fallback;
}

/** The same, capitalised for the start of a line. */
export function NameOf(f: Table, id: number | null | undefined, fallback = "The rival"): string {
  const n = nameOf(f, id, fallback);
  return n === "you" ? "You" : n;
}

/**
 * Whoever holds a world or flies a craft, for a sentence: "you", the holder's
 * name, or (an id the frame does not list) the lead opponent's name, then
 * `fallback`.
 */
export function ownerName(f: Table & Pick<Frame, "rival">, owner: Owner | null, id: number | null | undefined, fallback = "the rival"): string {
  if (owner === "you") return "you";
  if (!owner) return fallback;
  return playerOf(f, id)?.name ?? f.rival?.name ?? fallback;
}

/** The player an event's actor is: by `actor_id` when sent, else the duel's words. */
export function actorOf(f: Table & Pick<Frame, "rival">, e: Pick<GameEvent, "actor" | "actor_id">): Player | null {
  if (e.actor_id !== null && e.actor_id !== undefined) return playerOf(f, e.actor_id);
  if (e.actor === "you") return me(f);
  if (e.actor === "rival") return playerOf(f, f.rival?.id) ?? opponents(f)[0] ?? null;
  return null;
}

/** The player an event was done to, when the sim names one. */
export function targetOf(f: Table, e: Pick<GameEvent, "target_id">): Player | null {
  return playerOf(f, e.target_id);
}

/**
 * Standings at the end: every player with the world count the outcome
 * recorded (or the frame's when the outcome predates it), the winner first,
 * then those still standing by worlds, then the defeated, the last to fall
 * first.
 */
export interface Standing {
  player: Player;
  worlds: number;
  winner: boolean;
}

export function standings(f: Pick<Frame, "players" | "you" | "match">): Standing[] {
  const o = f.match.outcome;
  const counted = new Map((o?.worlds ?? []).map((w) => [w.id, w.worlds]));
  const rows = f.players.map((p) => ({ player: p, worlds: counted.get(p.id) ?? p.worlds, winner: !!o && o.winner_id === p.id }));
  return rows.sort(
    (a, b) =>
      Number(b.winner) - Number(a.winner) ||
      Number(a.player.defeated) - Number(b.player.defeated) ||
      (a.player.defeated ? (b.player.defeated_tick ?? 0) - (a.player.defeated_tick ?? 0) : b.worlds - a.worlds) ||
      a.player.id - b.player.id,
  );
}

/**
 * The opponents in the order the table shows them: the most pressing first
 * (`frame.rival`, the one closest to winning), then the rest still standing
 * in seat order, then the defeated in the order they fell.
 */
export function pressingOrder(f: Pick<Frame, "players" | "you" | "rival">): Player[] {
  const lead = f.rival ? playerOf(f, f.rival.id) : null;
  const rest = standing(f).filter((p) => p !== lead);
  const out = opponents(f).filter((p) => p.defeated).sort((a, b) => (a.defeated_tick ?? 0) - (b.defeated_tick ?? 0));
  return [...(lead && !lead.defeated ? [lead] : []), ...rest, ...out];
}
