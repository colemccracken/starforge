/**
 * Mining focus, read from the frame (stage 10). Pure. Every world yields each
 * material at a level the sim states (`Traits.yields`); an owned world's mine
 * works one of them at a time, and `Body.mining` says what each choice would
 * bring in. This answers "where can I get X" without opening every world:
 * which mine to switch, which known world yields it best, and what to say
 * beside an order refused for want of a material.
 */
import type { Body, Frame, Level3, Material, MiningOption } from "../sim/contract";
import { MATERIALS, MATERIAL_WORD, fmtInt } from "./format";

export const LEVEL_RANK: Record<Level3, number> = { low: 1, medium: 2, high: 3 };

/** The sim's words for a refusal for want of a material ("Not enough rare materials (have 6, need 10)"). */
const SHORT_OF: Record<Material, RegExp> = {
  common: /^Not enough common materials\b/,
  volatiles: /^Not enough volatiles\b/,
  rare: /^Not enough rare materials\b/,
};

/** The material a sim refusal is short of, or null when the reason is something else. */
export function shortOf(reason: string | null | undefined): Material | null {
  if (!reason) return null;
  for (const m of MATERIALS) if (SHORT_OF[m].test(reason)) return m;
  return null;
}

/** How well a known world yields `m` (1 low, 2 medium, 3 high); 0 when unknown. */
export function yieldRank(b: Pick<Body, "traits">, m: Material): number {
  const y = b.traits?.yields;
  return y ? LEVEL_RANK[y[m]] : 0;
}

/** The material a world's mine is working now, or null when it has no mine. */
export function activeMaterial(b: Pick<Body, "mining">): Material | null {
  return b.mining?.find((o) => o.active)?.material ?? null;
}

export interface MineSwitch {
  body: Body;
  /** The option to take: `m`, on that world. */
  option: MiningOption;
  /** Its income of `m` per tick if switched. */
  gain: number;
  /** What the mine works now. */
  from: Material;
}

/**
 * The best of the player's own mines to point at `m`: the one that would
 * bring in the most of it, among those not already on it and allowed to
 * switch. Null when none would bring in any.
 */
export function bestSwitch(f: Pick<Frame, "bodies">, m: Material): MineSwitch | null {
  let best: MineSwitch | null = null;
  for (const b of f.bodies) {
    if (b.owner !== "you" || !b.mining) continue;
    const option = b.mining.find((o) => o.material === m);
    const from = activeMaterial(b);
    if (!option || option.active || !option.enabled || !from) continue;
    const gain = option.income[m];
    if (gain <= 0 || (best && best.gain >= gain)) continue;
    best = { body: b, option, gain, from };
  }
  return best;
}

/** Worlds the player knows that yield `m` best, richest first: for "where can I get it" when no mine of yours can. */
export function richestIn(f: Pick<Frame, "bodies">, m: Material, n = 2): Body[] {
  return f.bodies
    .filter((b) => !b.destroyed && yieldRank(b, m) >= 2 && b.owner !== "rival")
    .sort((a, b) => yieldRank(b, m) - yieldRank(a, m) || Number(b.owner === "you") - Number(a.owner === "you"))
    .slice(0, n);
}

/**
 * What to say beside an order refused for want of `m`, in the sim's terms:
 * switch a mine (naming the best one and what it would bring in), else the
 * exchange where there is one, else the known world that yields it. Null when
 * the player already mines it.
 */
export function materialFix(f: Pick<Frame, "bodies" | "income" | "exchange">, m: Material): string | null {
  if (f.income[m] > 0) return null;
  const word = MATERIAL_WORD[m];
  const sw = bestSwitch(f, m);
  if (sw) return `Switch ${sw.body.name}'s mine to ${word}: +${fmtInt(sw.gain)}/s.`;
  if (f.exchange?.some((o) => o.get === m && o.enabled)) return `No mine of yours works ${word}: switch one, or trade for it at the exchange.`;
  const rich = richestIn(f, m, 1)[0];
  if (rich) return rich.owner === "you" ? `Build a mine on ${rich.name} for ${word}.` : `${rich.name} yields ${word} well: claim it and mine there.`;
  return null;
}
