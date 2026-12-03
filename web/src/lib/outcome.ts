/**
 * The end of a skirmish in words: one card per result (won or lost, by the
 * model or by conquest). Names and tiers come from the frame; losing is
 * brief and plain.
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
import type { Frame, GameEvent, Outcome, Owner, Player } from "../sim/contract";
import { fmtClock, fmtDuration } from "./format";
import { opponents, standings, type Standing } from "./players";
import { tierName } from "./text";
import { capitalLoser } from "./war";

type LogEvent = Pick<GameEvent, "kind" | "actor" | "body" | "tick"> & { target_id?: number | null; actor_id?: number | null };

/** The story of a conquest from the log: whose capital fell where and when, and whether a collapse ran out after it. */
export interface Fall {
  /** The capital that fell last, by name, when the log has it. */
  name: string | null;
  tick: number;
  /** A collapse followed it (the side had other worlds), and the match ended when it ran out. */
  collapsed: boolean;
  /** The side had moved its capital once already before it fell. */
  relocated: boolean;
  /** Who took it, by player id, when the sim names the captor (newer engines). */
  by: number | null;
}

export function fallOf(events: readonly LogEvent[], side: Owner, bodies: Pick<Frame, "bodies">["bodies"]): Fall | null {
  let fall: Fall | null = null;
  let relocated = false;
  for (const e of events) {
    if (e.kind === "capital_relocated" && e.actor === side) relocated = true;
    if (e.kind === "capital_lost" && capitalLoser(e) === side) {
      const named = e.target_id !== undefined && e.target_id !== null;
      fall = { name: bodies.find((b) => b.id === e.body)?.name ?? null, tick: e.tick, collapsed: false, relocated, by: named ? e.actor_id ?? null : null };
    }
    if (fall && (e.kind === (side === "you" ? "collapse_started" : "rival_collapse_started"))) fall.collapsed = true;
    if (fall && (e.kind === (side === "you" ? "collapse_averted" : "rival_collapse_averted"))) fall = null;
  }
  return fall;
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
  f: Pick<Frame, "model" | "rival" | "bodies" | "match">,
  events: readonly LogEvent[] = [],
): ResultCopy {
  const won = outcome.winner === "you";
  const rival = f.rival?.name ?? "The rival";
  const winning = outcome.path === "model" && won ? f.model.tier_name : tierName(f.match.winning_tier);
  const myHome = f.bodies.find((b) => b.is_home)?.name ?? "Your homeworld";
  const theirHome = f.bodies.find((b) => b.id === f.rival?.home)?.name ?? "The rival homeworld";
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
  // the collapse story, when the log tells it: the capital fell, and the countdown ran out
  const fall = fallOf(events, won ? "rival" : "you", f.bodies);
  if (fall?.collapsed) {
    const after = fmtDuration(Math.max(0, outcome.tick - fall.tick));
    return won
      ? {
          won,
          kicker: "Match won · conquest",
          title: `${fall.name ?? theirHome} fell, and ${rival} never recovered.`,
          line: `You took its capital at ${fmtClock(fall.tick)}. ${after} later its command collapsed, the capital neither retaken nor moved.`,
        }
      : {
          won,
          kicker: "Match lost · conquest",
          title: `${fall.name ?? myHome} fell, and your command collapsed.`,
          line: `${rival} took your ${fall.relocated ? "new " : ""}capital at ${fmtClock(fall.tick)}. ${after} later the countdown ran out.`,
        };
  }
  return won
    ? {
        won,
        kicker: "Match won · conquest",
        title: `${fall?.name ?? theirHome} has fallen.`,
        line: `Its command nexus is yours. ${rival} has nowhere left to think.`,
      }
    : {
        won,
        kicker: "Match lost · conquest",
        title: `${fall?.name ?? myHome} has fallen.`,
        line: `${rival} holds your command nexus.`,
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
    const fall = fallOf(events, "you", f.bodies);
    const captor = name(fall?.by ?? null);
    const lost = you.defeated_tick ?? outcome.tick;
    const story = fall
      ? `${captor ?? "A rival"} took your ${fall.relocated ? "new " : ""}capital${fall.name ? `, ${fall.name},` : ""} at ${fmtClock(fall.tick)}${
          fall.collapsed ? `; ${fmtDuration(Math.max(0, lost - fall.tick))} later your command collapsed` : ""
        }.`
      : "Your sovereign command fell.";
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
    return { ...base, out: true, kicker: "Defeated · out of the match", title: fall?.name ? `${fall.name} fell, and your command collapsed.` : "Your command collapsed.", line: `${story}${on}` };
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
    const took = fallen.filter((p) => {
      for (let i = events.length - 1; i >= 0; i--) {
        const e = events[i]!;
        if ((e.kind === "capital_lost" || e.kind === "foreign_capital_fell") && e.target_id === p.id) return e.actor_id === f.you;
      }
      return false;
    });
    return {
      ...base,
      kicker: "Match won · last sovereign standing",
      title: "The last sovereign standing.",
      line: `${countWord(fallen.length).replace(/^./, (c) => c.toUpperCase())} ${fallen.length === 1 ? "rival" : "rivals"} fell${
        last ? `, the last of them ${last.name}${last.defeated_tick !== null ? ` at ${fmtClock(last.defeated_tick)}` : ""}` : ""
      }.${took.length ? ` You took the capital${took.length === 1 ? "" : "s"} of ${joinNames(took.map((p) => p.name))}.` : ""}`,
    };
  }
  return { ...base, kicker: "Match lost · conquest", title: `${winnerName} is the last sovereign standing.`, line: `Yours stands at ${f.model.tier_name}.` };
}
