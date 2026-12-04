/**
 * The game's rules, read from the engine (`rules`, stage 13), and the few
 * words the copy builds from them. Every rule number the page states in words
 * comes from here: nothing is typed into the copy when the engine supplies
 * it. Without rules (an engine from before stage 13, or a hosted match whose
 * page could not load one) the copy says the same thing without the number.
 */
import { signal } from "@preact/signals";
import type { BodyKind, GuideInstallation, GuideRules, MatchMode } from "../sim/contract";
import type { RulesSource } from "../sim/client";

/** The rules of the game on screen; set by the game, read by the copy (as `glossaryAlone` is). */
export const rulesOnScreen = signal<GuideRules | null>(null);

/** Rules per mode, asked of the engine once each. A source that refuses gives null, and is not asked again. */
export class RulesBook {
  private readonly cache = new Map<MatchMode, GuideRules | null>();
  constructor(private readonly source: RulesSource) {}

  get(mode: MatchMode): GuideRules | null {
    if (!this.cache.has(mode)) {
      let r: GuideRules | null = null;
      try {
        r = this.source.rules(mode);
      } catch (err) {
        console.warn(`[starforge] the engine gave no rules for ${mode}:`, err);
      }
      this.cache.set(mode, r);
    }
    return this.cache.get(mode) ?? null;
  }
}

/** "35% more" from 135, "25% less" from 75; null at 100. */
function moreOrLess(percent: number): string | null {
  if (percent === 100) return null;
  return percent > 100 ? `${percent - 100}% more` : `${100 - percent}% less`;
}

/** What pressing does, against steady: "deals 35% more and takes 25% more". */
export function pressEffect(r: GuideRules | null = rulesOnScreen.value): string {
  const stances = r?.battle?.stances;
  const press = stances?.find((s) => s.id === "press");
  const steady = stances?.find((s) => s.id === "steady");
  if (!press || !steady) return "deals more and takes more";
  const deals = moreOrLess(Math.round((press.fire_percent * 100) / steady.fire_percent)) ?? "the same";
  const takes = moreOrLess(Math.round((press.exposure_percent * 100) / steady.exposure_percent)) ?? "the same";
  return `deals ${deals} and takes ${takes}`;
}

/** A share in words: "half", "a quarter", "three quarters", else "40%". */
export function shareWords(percent: number): string {
  if (percent === 50) return "half";
  if (percent === 25) return "a quarter";
  if (percent === 75) return "three quarters";
  return `${percent}%`;
}

/** How much a multiplier is in words: "twice", "three times", "4 times". */
export function timesWords(n: number): string {
  if (n === 2) return "twice";
  if (n === 3) return "three times";
  return `${n} times`;
}

/** What recycling gives back: "half of what it cost". */
export function recycleRefund(r: GuideRules | null = rulesOnScreen.value): string {
  return r ? `${shareWords(r.recycling.refund_percent)} of what it cost` : "part of what it cost";
}

/** What a deep vein does to mining there: "yields twice as much". */
export function deepVein(r: GuideRules | null = rulesOnScreen.value): string {
  return r ? `yields ${timesWords(r.mining.deep_vein_multiplier)} as much` : "yields much more";
}

/** The highest level any family reaches on a world kind, by the engine's caps. */
export function levelCap(r: GuideRules, kind: BodyKind): number | null {
  const caps = r.unlocks.filter((u): u is GuideInstallation => u.kind === "installation").map((u) => u.world_caps[kind] ?? u.max_level);
  return caps.length ? Math.max(...caps) : null;
}

/** A world kind's claim cost against a core world's, in words: "Half the claim cost". Null at full price or without rules. */
export function claimShare(r: GuideRules | null, kind: BodyKind): string | null {
  const p = r?.production.world_modifiers[kind]?.claim_percent;
  if (p === undefined || p === 100) return null;
  const w = shareWords(p);
  return `${w.charAt(0).toUpperCase()}${w.slice(1)} the claim cost`;
}

/** A round's length in seconds, for a sentence. */
export function roundSeconds(r: GuideRules | null = rulesOnScreen.value): number | null {
  return r?.battle ? r.battle.round_ticks * r.tick_seconds : null;
}

/**
 * What a ruleset leaves out of the full game, from its own unlocks: "no
 * strikes", "no agents, research or strikes". Null when it leaves out none
 * of them, or with no rules to read.
 */
export function leftOut(r: GuideRules | null): string | null {
  if (!r) return null;
  const has = (kind: GuideRules["unlocks"][number]["kind"]) => r.unlocks.some((u) => u.kind === kind);
  const out = [has("agent") ? null : "agents", has("research") ? null : "research", r.strike ? null : "strikes"].filter((w): w is string => w !== null);
  if (!out.length) return null;
  return `no ${out.length === 1 ? out[0] : `${out.slice(0, -1).join(", ")} or ${out.at(-1)}`}`;
}

/** A ruleset's last tier by name, or a plain fallback with no rules. */
export function lastTier(r: GuideRules | null): string {
  return r?.tiers.at(-1)?.name ?? "the last tier";
}
