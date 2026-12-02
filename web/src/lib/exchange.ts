/**
 * The capital exchange, read from the frame. Pure. The rate, the most you
 * can buy and why it is closed are the sim's (`frame.exchange`); this only
 * picks an offer, keeps an amount inside it, prices it at the sim's rate,
 * and says when the frame shows you are stuck for a material you make none
 * of (the one case the advisor may point at the exchange).
 */
import type { ExchangeOffer, Frame, Material, Resources } from "../sim/contract";
import { INFRA_NAME } from "./format";

export const MATERIAL_ORDER: readonly Material[] = ["common", "volatiles", "rare"];

/** The sim's words for each material in a refusal ("Not enough volatiles (have 4, need 20)"). */
const SHORT_WORD: Record<Material, RegExp> = {
  common: /^Not enough common materials \(have (\d+), need (\d+)\)/,
  volatiles: /^Not enough volatiles \(have (\d+), need (\d+)\)/,
  rare: /^Not enough rare materials \(have (\d+), need (\d+)\)/,
};

export function offerFor(f: Pick<Frame, "exchange">, give: Material, get: Material): ExchangeOffer | null {
  return f.exchange?.find((o) => o.give === give && o.get === get) ?? null;
}

/** An amount to receive, kept to what the offer allows: at least 1 while anything can be bought, never above `max`. */
export function clampAmount(n: number, offer: Pick<ExchangeOffer, "max"> | null): number {
  const max = Math.max(0, Math.floor(offer?.max ?? 0));
  if (max === 0) return 0;
  const v = Number.isFinite(n) ? Math.floor(n) : 1;
  return Math.max(1, Math.min(max, v));
}

/** What `amount` costs at the offer's rate: the sim's rate times the sim's amount, nothing invented. */
export function priceOf(offer: Pick<ExchangeOffer, "rate">, amount: number): number {
  return offer.rate * amount;
}

/** The trade as resources paid, for the cost readout. */
export function payment(give: Material, n: number): Resources {
  return { common: 0, volatiles: 0, rare: 0, [give]: n };
}

/** The other two materials, for a choice that must differ from `not`. */
export function others(not: Material): Material[] {
  return MATERIAL_ORDER.filter((m) => m !== not);
}

export interface Stuck {
  /** The material you are short of and make none of. */
  material: Material;
  /** How much more the cheapest blocked thing needs. */
  short: number;
  /** What the shortfall blocks, by name, for the advisor's line. */
  what: string;
  /** The offer that would buy it, when it can (enabled and large enough). */
  offer: ExchangeOffer | null;
}

/**
 * Stuck for a material: something you could otherwise order is refused for
 * want of a material whose income is zero or less. Read from the sim's own
 * refusals ("Not enough volatiles (have 4, need 20)") on upgrades, repairs,
 * units, expeditions and the training option. The smallest shortfall wins;
 * the exchange offer is the one that buys it from what you hold most of.
 */
export function stuckFor(f: Frame): Stuck | null {
  if (!f.exchange) return null;
  let best: Stuck | null = null;
  const consider = (reason: string | null | undefined, what: string) => {
    if (!reason) return;
    for (const m of MATERIAL_ORDER) {
      const hit = SHORT_WORD[m].exec(reason);
      if (!hit) continue;
      if (f.income[m] > 0) return;
      const short = Number(hit[2]) - Number(hit[1]);
      if (short <= 0 || (best && best.short <= short)) return;
      best = { material: m, short, what, offer: null };
      return;
    }
  };
  for (const b of f.bodies) {
    if (b.owner !== "you") continue;
    for (const i of b.infrastructure ?? []) {
      consider(i.upgrade?.reason, `${b.name}'s ${INFRA_NAME[i.kind].toLowerCase()}`);
      consider(i.repair?.reason, `the repair on ${b.name}`);
    }
    for (const u of b.units ?? []) consider(u.reason, u.name.toLowerCase());
  }
  for (const b of f.bodies) {
    consider(b.claim?.reason, `the claim on ${b.name}`);
    consider(b.survey?.reason, `the survey of ${b.name}`);
  }
  for (const r of f.training_option?.blockers ?? []) consider(r, `the run to ${f.training_option!.target_name}`);
  const found = best as Stuck | null;
  if (!found) return null;
  const s = f.stockpiles;
  const offers = MATERIAL_ORDER.filter((m) => m !== found.material)
    .map((give) => offerFor(f, give, found.material))
    .filter((o): o is ExchangeOffer => !!o && o.enabled && o.max >= found.short)
    .sort((a, b) => s[b.give] - s[a.give]);
  return { ...found, offer: offers[0] ?? null };
}
