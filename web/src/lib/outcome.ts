/**
 * The end of a skirmish in words: one card per result (won or lost, by the
 * model or by conquest). Names and tiers come from the frame; losing is
 * brief and plain.
 */
import type { Frame, GameEvent, Outcome, Owner } from "../sim/contract";
import { fmtClock, fmtDuration } from "./format";
import { tierName } from "./text";

/** The story of a conquest from the log: whose capital fell where and when, and whether a collapse ran out after it. */
export interface Fall {
  /** The capital that fell last, by name, when the log has it. */
  name: string | null;
  tick: number;
  /** A collapse followed it (the side had other worlds), and the match ended when it ran out. */
  collapsed: boolean;
  /** The side had moved its capital once already before it fell. */
  relocated: boolean;
}

export function fallOf(events: readonly Pick<GameEvent, "kind" | "actor" | "body" | "tick">[], side: Owner, bodies: Pick<Frame, "bodies">["bodies"]): Fall | null {
  let fall: Fall | null = null;
  let relocated = false;
  for (const e of events) {
    if (e.kind === "capital_relocated" && e.actor === side) relocated = true;
    if (e.kind === "capital_lost" && e.actor === side) {
      fall = { name: bodies.find((b) => b.id === e.body)?.name ?? null, tick: e.tick, collapsed: false, relocated };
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

export function resultCopy(
  outcome: Outcome,
  f: Pick<Frame, "model" | "rival" | "bodies" | "match">,
  events: readonly Pick<GameEvent, "kind" | "actor" | "body" | "tick">[] = [],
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
