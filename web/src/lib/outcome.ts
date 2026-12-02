/**
 * The end of a skirmish in words: one card per result (won or lost, by the
 * model or by conquest). Names and tiers come from the frame; losing is
 * brief and plain.
 */
import type { Frame, Outcome } from "../sim/contract";
import { tierName } from "./text";

export interface ResultCopy {
  won: boolean;
  /** Small caps over the title. */
  kicker: string;
  /** The serif heading. */
  title: string;
  /** One line under it. */
  line: string;
}

export function resultCopy(outcome: Outcome, f: Pick<Frame, "model" | "rival" | "bodies" | "match">): ResultCopy {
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
  return won
    ? {
        won,
        kicker: "Match won · conquest",
        title: `${theirHome} has fallen.`,
        line: `Its command nexus is yours. ${rival} has nowhere left to think.`,
      }
    : {
        won,
        kicker: "Match lost · conquest",
        title: `${myHome} has fallen.`,
        line: `${rival} holds your command nexus.`,
      };
}
