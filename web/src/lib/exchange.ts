/**
 * The player's exchange, read from the frame (it belongs to the player, not
 * to a place). Pure. The rate, the most you can buy and why it is closed are
 * the sim's (`frame.exchange`); this only picks an offer, keeps an amount
 * inside it, prices it at the sim's rate, and says when the frame shows you
 * are stuck for a material you make none of (the advisor then points at a
 * mine that could work it, or failing that at the exchange).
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
  /** The offer that would buy it, when it can (enabled and large enough); null where there is no exchange. */
  offer: ExchangeOffer | null;
}

/**
 * Stuck for a material: something you could otherwise order is refused for
 * want of a material whose income is zero or less. Read from the sim's own
 * refusals ("Not enough volatiles (have 4, need 20)") on upgrades, repairs,
 * units, expeditions and the training option. The smallest shortfall wins;
 * the exchange offer, where there is an exchange, is the one that buys it
 * from what you hold most of.
 */
export function stuckFor(f: Frame): Stuck | null {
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
