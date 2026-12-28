/**
 * The player's exchange, read from the frame (it belongs to the player, not
 * to a place). Pure. The rate, the most you can buy and why it is closed are
 * the sim's. This picks an offer, limits the amount and prices the trade.
 */
import type { ExchangeOffer, Frame, Material, Resources } from "../sim/contract";

export const MATERIAL_ORDER: readonly Material[] = ["common", "volatiles", "rare"];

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

export interface Cover {
  /** The one material the order is short of. */
  material: Material;
  short: number;
  /** The offer that buys the shortfall and still leaves the rest of the order paid. */
  offer: ExchangeOffer;
  /** What buying it costs, in `offer.give`. */
  price: number;
}

/**
 * When an order is refused for want of exactly one material and the exchange
 * could buy the difference without leaving another part of the order short,
 * the offer that does it (paying with what is most left over). Read from the
 * sim's refusal ("Not enough ..."), the order's cost, the stockpile and the
 * sim's offers; null otherwise.
 */
export function exchangeCover(f: Pick<Frame, "exchange" | "stockpiles">, option: { cost: Resources; enabled: boolean; reason: string | null }): Cover | null {
  if (option.enabled || !f.exchange || !option.reason?.startsWith("Not enough ")) return null;
  const s = f.stockpiles;
  const shorts = MATERIAL_ORDER.filter((m) => option.cost[m] > s[m]);
  if (shorts.length !== 1) return null;
  const material = shorts[0]!;
  const short = Math.ceil(option.cost[material] - s[material]);
  const spare = (m: Material) => s[m] - option.cost[m];
  const offers = MATERIAL_ORDER.filter((m) => m !== material)
    .map((give) => offerFor(f, give, material))
    .filter((o): o is ExchangeOffer => !!o && o.enabled && o.max >= short && priceOf(o, short) <= spare(o.give))
    .sort((a, b) => spare(b.give) - priceOf(b, short) - (spare(a.give) - priceOf(a, short)));
  const offer = offers[0];
  return offer ? { material, short, offer, price: priceOf(offer, short) } : null;
}
