/**
 * Stage 12: one simultaneous volley, ported exactly from the engine's
 * crates/starforge-core/src/war_rounds.rs. Both the live battles in the mock
 * and their forecasts use it. Whole numbers throughout: damage is counted in
 * thousandths of an enemy unit and the residue carries across rounds. Pure:
 * no state, no randomness. The UI never imports this file.
 */
import type { Stance } from "../contract";

/** The engine's war rules: a round every five ticks (skirmish and full). */
export const ROUND_TICKS = 5;

/** One side of a fight: its units, each unit's strength, fixed defences that fire every round and are never damaged, and its stance. */
export interface Line {
  units: number;
  unit: number;
  fixed: number;
  stance: Stance;
}

export interface Losses {
  attacker_lost: number;
  defender_lost: number;
}

/** Two lines (attacker first) and the damage each has carried over, in thousandths of a unit: [against the attacker, against the defender]. */
export interface Exchange {
  lines: [Line, Line];
  remainder: [number, number];
}

const fireOf = (s: Stance): number => (s === "press" ? 135 : 100);
const exposureOf = (s: Stance): number => (s === "press" ? 125 : 100);
const divCeil = (a: number, b: number): number => Math.floor((a + b - 1) / b);

export function strength(l: Line): number {
  return l.units * l.unit + l.fixed;
}

function weight(l: Line, other: Line): number {
  return fireOf(l.stance) * exposureOf(other.stance);
}

function fire(l: Line, other: Line): number {
  return strength(l) * weight(l, other);
}

/**
 * Whole units of `target` that `l` destroys this round, with the residue
 * carried: returns [units, carry].
 */
export function hits(l: Line, target: Line, carry: number): [number, number] {
  const damage = Math.floor(fire(l, target) / (50 * Math.max(1, target.unit)));
  const amount = damage + carry;
  return [Math.min(Math.floor(amount / 1000), target.units), amount % 1000];
}

/**
 * One round. The stronger line inflicts at least one casualty. At threefold
 * superiority the opposing line breaks. Fixed batteries fire through the
 * final volley. Whole-unit rounding alone cannot reverse the stronger line:
 * just enough of it is preserved to keep its advantage for the next exchange.
 * Mutates `x`; `winner` is set once the fight is over (true: the attacker).
 */
export function volley(x: Exchange): { losses: Losses; winner: boolean | null } {
  const [a, d] = x.lines;
  const power = [fire(a, d), fire(d, a)];
  const win = power[0]! > power[1]!;
  const winner = win ? 0 : 1;
  const loser = 1 - winner;
  const [hitA, carryA] = hits(d, a, x.remainder[0]);
  const [hitD, carryD] = hits(a, d, x.remainder[1]);
  x.remainder = [carryA, carryD];
  const losses = [hitA, hitD];
  const weak = x.lines[loser]!;
  const strong = x.lines[winner]!;
  losses[loser] = Math.min(Math.max(losses[loser]!, 1), weak.units);
  if (power[winner]! >= 3 * power[loser]! || d.units === 0 || a.units === 0) losses[loser] = weak.units;
  const left = weak.units - losses[loser]!;
  const terminal = left === 0 || d.units === 0 || a.units === 0;
  let required: number;
  if (terminal) {
    required = strong.units > 0 && (win || strong.fixed === 0) ? 1 : 0;
  } else {
    const remaining = fire({ ...weak, units: left }, strong);
    const need = divCeil(remaining + (win ? 1 : 0), weight(strong, weak));
    required = divCeil(Math.max(0, need - strong.fixed), Math.max(1, strong.unit));
  }
  losses[winner] = Math.min(losses[winner]!, Math.max(0, strong.units - required));
  x.lines = [
    { ...x.lines[0], units: x.lines[0].units - losses[0]! },
    { ...x.lines[1], units: x.lines[1].units - losses[1]! },
  ];
  return { losses: { attacker_lost: losses[0]!, defender_lost: losses[1]! }, winner: terminal ? win : null };
}

/** The fight to its end from these lines, nothing changing between rounds: who wins (true: the attacker), in how many rounds, and what each side loses. */
export function resolve(start: Exchange): { win: boolean; rounds: number; losses: Losses } {
  const x: Exchange = { lines: [{ ...start.lines[0] }, { ...start.lines[1] }], remainder: [...start.remainder] };
  // every round costs the losing line at least one unit, so this ends within a + d + 1 rounds
  for (let rounds = 1; ; rounds++) {
    const { winner } = volley(x);
    if (winner !== null) {
      return {
        win: winner,
        rounds,
        losses: { attacker_lost: start.lines[0].units - x.lines[0].units, defender_lost: start.lines[1].units - x.lines[1].units },
      };
    }
  }
}
