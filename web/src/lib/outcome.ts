/**
 * The end of a skirmish in words: one card per result (won or lost, by the
 * model or by conquest). Names and tiers come from the frame; losing is
 * brief and plain. A player is out the moment they lose their homeworld, and the
 * last player holding their homeworld wins by conquest.
 *
 * Alone (an empty table) it says how long the climb took and on how many
 * worlds; there is no losing.
 *
 * At a table (three or four players) the card says who won and how, tells
 * the story in a sentence or two, and lists the standings with each
 * player's worlds as the outcome recorded them. Your own defeat ends your
 * match while the others may play on: the sim names the player leading at
 * that moment as the winner, and the card says so.
 */
import type { Frame, GameEvent, Outcome, Player } from "../sim/contract";
import { fmtClock, fmtDuration } from "./format";
import { opponents, standings, type Standing } from "./players";
import { tierName } from "./text";

type LogEvent = Pick<GameEvent, "kind" | "actor" | "body" | "tick"> & { target_id?: number | null; actor_id?: number | null };

/** How a player went out, from the log: their original homeworld, when, and who took it. */
export interface HomeworldLoss {
  /** Their homeworld, by name, when the log has it. */
  name: string | null;
  /** When they went out. */
  tick: number;
  /** Who took it, by player id; null when it was destroyed or the sim does not say. */
  by: number | null;
  /** It was destroyed, not taken. */
  destroyed: boolean;
}

const LOSSES = new Set<string>(["world_lost", "world_captured", "foreign_world_captured", "world_destroyed"]);

/**
 * A player is out the moment they lose their homeworld (`player_defeated`, with the
 * taker in `target_id`). The world itself is the loss reported at that same
 * tick, when the viewer saw it.
 */
export function homeworldLoss(events: readonly LogEvent[], player: number, bodies: Pick<Frame, "bodies">["bodies"]): HomeworldLoss | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.kind !== "player_defeated" || e.actor_id !== player) continue;
    let lost: LogEvent | null = null;
    for (let j = i - 1; j >= 0 && events[j]!.tick === e.tick; j--) {
      const w = events[j]!;
      if (LOSSES.has(w.kind) && w.target_id === player && w.body !== null) {
        lost = w;
        break;
      }
    }
    const destroyed = lost?.kind === "world_destroyed";
    return {
      name: lost ? bodies.find((b) => b.id === lost.body)?.name ?? null : null,
      tick: e.tick,
      by: destroyed ? null : e.target_id ?? lost?.actor_id ?? null,
      destroyed,
    };
  }
  return null;
}

export interface ResultCopy {
  won: boolean;
  /** Small caps over the title. */
  kicker: string;
  /** The serif heading. */
  title: string;
  /** One line under it. */
  line: string;
}

/**
 * The end of a game played alone (an empty table): it ends only when the
 * model gets there, so the card tells that, with the time it took and what
 * it was built on. No race, no "first".
 */
export function soloResultCopy(outcome: Outcome, f: Pick<Frame, "model" | "match" | "you">): ResultCopy {
  const worlds = outcome.worlds.find((w) => w.id === f.you)?.worlds ?? null;
  const on = worlds !== null ? `, on ${worlds} ${worlds === 1 ? "world" : "worlds"}` : "";
  const took = fmtDuration(outcome.tick);
  if (f.match.mode === "full") {
    return { won: true, kicker: "Won · the ascension, alone", title: `${f.model.tier_name}.`, line: `Alone with the star, your mind ascended in ${took}${on}.` };
  }
  return { won: true, kicker: "Won · the model, alone", title: `${f.model.tier_name}.`, line: `Alone with the star, your model reached ${f.model.tier_name} in ${took}${on}.` };
}

export function resultCopy(
  outcome: Outcome,
  f: Pick<Frame, "model" | "rival" | "bodies" | "match"> & Partial<Pick<Frame, "players" | "you">>,
  events: readonly LogEvent[] = [],
): ResultCopy {
  const won = outcome.winner === "you";
  // once out, the opponent is no longer `frame.rival`: the players list still names it
  const other = f.players?.find((p) => !p.you) ?? null;
  const rival = f.rival?.name ?? other?.name ?? "The rival";
  const winning = outcome.path === "model" && won ? f.model.tier_name : tierName(f.match.winning_tier);
  const theirTier = f.rival?.model.tier_name;
  if (outcome.path === "model" && f.match.mode === "full") {
    return won
      ? {
          won,
          kicker: "Match won · the ascension",
          title: `${winning}.`,
          line: theirTier ? `Your ascension completed while ${rival} stood at ${theirTier}.` : "Your ascension completed first.",
        }
      : {
          won,
          kicker: "Match lost · the ascension",
          title: `${rival} has ascended.`,
          line: `Its sequence ran to the end. Yours stands at ${f.model.tier_name}.`,
        };
  }
  if (outcome.path === "model") {
    return won
      ? {
          won,
          kicker: "Match won · the model",
          title: `${winning}, first.`,
          line: theirTier ? `Your model reached ${winning} while ${rival} was at ${theirTier}.` : `Your model reached ${winning} first.`,
        }
      : {
          won,
          kicker: "Match lost · the model",
          title: `${rival} reached ${winning} first.`,
          line: `Yours stands at ${f.model.tier_name}.`,
        };
  }
  // conquest: the log records the fall of the original homeworld
  const loserId = won ? other?.id ?? f.rival?.id ?? null : f.you ?? null;
  const last = loserId === null ? null : homeworldLoss(events, loserId, f.bodies);
  const when = last ? ` at ${fmtClock(last.tick)}` : "";
  if (won) {
    const how = last?.name ? (last.destroyed ? `${last.name} was destroyed${when}` : `You took ${last.name}${when}`) : null;
    return {
      won,
      kicker: "Match won · conquest",
      title: `${rival} lost their homeworld.`,
      line: how ? `${how}: you are the last sovereign standing.` : "You are the last sovereign standing.",
    };
  }
  return {
    won,
    kicker: "Match lost · conquest",
    title: "You lost your homeworld.",
    line: last?.name ? (last.destroyed ? `${last.name} was destroyed${when}.` : `${rival} took ${last.name}${when}.`) : `${rival} is the last sovereign standing.`,
  };
}

/** The result at a table: the card's words plus the standings. */
export interface TableResult extends ResultCopy {
  /** Every player, winner first, with the worlds the outcome recorded. */
  standings: Standing[];
  /** You were defeated while others played on: the match goes on without you. */
  out: boolean;
}

type TableFrame = Pick<Frame, "model" | "rival" | "bodies" | "match" | "players" | "you">;

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function countWord(n: number): string {
  return ["no", "one", "two", "three"][n] ?? String(n);
}

/** The opponent at the highest tier, other than `not`: the nearest rival in a race. */
function nearest(f: TableFrame, not: number | null): Player | null {
  const list = opponents(f).filter((p) => p.id !== not);
  return list.sort((a, b) => b.model.tier - a.model.tier || Number(a.defeated) - Number(b.defeated) || a.id - b.id)[0] ?? null;
}

/**
 * `final`: the caller knows the table is decided (a hosted match whose server
 * says finished). Without it the frame decides: one sovereign left standing,
 * or a model run to the winning tier.
 */
export function tableResultCopy(outcome: Outcome, f: TableFrame, events: readonly LogEvent[] = [], final?: boolean): TableResult {
  const won = outcome.winner === "you";
  const rows = standings(f);
  const you = f.players.find((p) => p.you) ?? null;
  const winner = f.players.find((p) => p.id === outcome.winner_id) ?? null;
  const winnerName = winner && !winner.you ? winner.name : "A rival";
  const full = f.match.mode === "full";
  const winning = outcome.path === "model" && won ? f.model.tier_name : tierName(f.match.winning_tier);
  const fallen = opponents(f).filter((p) => p.defeated).sort((a, b) => (a.defeated_tick ?? 0) - (b.defeated_tick ?? 0));
  const name = (id: number | null) => (id === null ? null : f.players.find((p) => p.id === id)?.name ?? null);
  const base = { won, standings: rows, out: false };

  // your own defeat: the match ends for you; the sim names whoever is closest to winning then (by tier, then run)
  const playing = opponents(f).filter((p) => !p.defeated);
  const decided =
    final ??
    (playing.length === 0 ||
      (playing.length === 1 && winner?.id === playing[0]!.id) ||
      (outcome.path === "model" && !!winner && !winner.defeated && winner.model.tier >= f.match.winning_tier));
  if (!won && you?.defeated) {
    const last = homeworldLoss(events, you.id, f.bodies);
    const captor = name(last?.by ?? null);
    const story = last?.name
      ? last.destroyed
        ? `${last.name} was destroyed at ${fmtClock(last.tick)}.`
        : `${captor ?? "A rival"} took ${last.name} at ${fmtClock(last.tick)}.`
      : "Your homeworld fell.";
    // the table is decided after you fell (or as you fell): the final result, with your fall as its story
    if (decided && winner && !winner.you) {
      const others = fallen.filter((p) => p.id !== winner.id);
      const outBefore = others.length ? ` ${joinNames(others.map((p) => p.name))} ${others.length === 1 ? "was" : "were"} out too.` : "";
      return outcome.path === "model"
        ? {
            ...base,
            kicker: `Match lost · ${full ? "the ascension" : "the model"}`,
            title: full ? `${winnerName} has ascended.` : `${winnerName} reached ${winning} first.`,
            line: `${story}${outBefore}`,
          }
        : { ...base, kicker: "Match lost · conquest", title: `${winnerName} is the last sovereign standing.`, line: `${story}${outBefore}` };
    }
    const on =
      playing.length > 1
        ? ` ${joinNames(playing.map((p) => p.name))} play on; ${winnerName} is closest to winning.`
        : playing.length === 1
          ? ` ${playing[0]!.name} plays on${winner?.id === playing[0]!.id ? "" : `; ${winnerName} is closest to winning`}.`
          : "";
    return { ...base, out: true, kicker: "Defeated · out of the match", title: "You lost your homeworld.", line: `${story}${on}` };
  }

  if (outcome.path === "model") {
    const kind = full ? "the ascension" : "the model";
    if (won) {
      const near = nearest(f, null);
      const line = full
        ? `Your ascension completed${near ? ` while ${near.name}, the nearest, stood at ${near.model.name}` : " first"}.`
        : `Your model reached ${winning}${near ? ` while ${near.name}, the nearest, was at ${near.model.name}` : " first"}.`;
      return { ...base, kicker: `Match won · ${kind}`, title: full ? `${winning}.` : `${winning}, first.`, line: `${line}${fallen.length ? ` ${joinNames(fallen.map((p) => p.name))} ${fallen.length === 1 ? "was" : "were"} out before the end.` : ""}` };
    }
    return {
      ...base,
      kicker: `Match lost · ${kind}`,
      title: full ? `${winnerName} has ascended.` : `${winnerName} reached ${winning} first.`,
      line: `${full ? "Its sequence ran to the end. " : ""}Yours stands at ${f.model.tier_name}.${fallen.length ? ` ${joinNames(fallen.map((p) => p.name))} ${fallen.length === 1 ? "was" : "were"} out before the end.` : ""}`,
    };
  }

  // conquest at a table: the last sovereign standing
  if (won) {
    const last = fallen[fallen.length - 1] ?? null;
    const took = fallen.filter((p) => homeworldLoss(events, p.id, f.bodies)?.by === f.you);
    return {
      ...base,
      kicker: "Match won · last sovereign standing",
      title: "The last sovereign standing.",
      line: `${countWord(fallen.length).replace(/^./, (c) => c.toUpperCase())} ${fallen.length === 1 ? "rival" : "rivals"} fell${
        last ? `, the last of them ${last.name}${last.defeated_tick !== null ? ` at ${fmtClock(last.defeated_tick)}` : ""}` : ""
      }.${took.length ? ` You took the homeworld${took.length === 1 ? "" : "s"} of ${joinNames(took.map((p) => p.name))}.` : ""}`,
    };
  }
  return { ...base, kicker: "Match lost · conquest", title: `${winnerName} is the last sovereign standing.`, line: `Yours stands at ${f.model.tier_name}.` };
}
