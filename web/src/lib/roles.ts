/**
 * What a world is for. In a skirmish a body's kind is its role; the copy
 * here comes from the proposal's table (docs/rivals-and-worlds-proposal.md)
 * and only says what the world is for. Every number that goes with the role
 * (level caps, a family that cannot be built, the claim cost) is read from
 * the frame, never from this file. The opening has no roles: callers show
 * none there.
 */
import type { Body, BodyKind, InfraKind } from "../sim/contract";
import { claimShare, levelCap, rulesOnScreen } from "./rules";

export interface RoleCopy {
  /** The role in a word or two, for the serif line. */
  name: string;
  /** One line in the game's voice: what the world is for. */
  line: string;
}

export const ROLE: Record<BodyKind, RoleCopy> = {
  habitable_planet: { name: "Core world", line: "Balanced. The only kind that builds every family to the top." },
  gas_giant: { name: "Volatiles", line: "Harvest platforms produce extra volatiles here. No surface, so no datacenter." },
  asteroid_cluster: { name: "Rare materials", line: "Rich in rare materials, especially at a deep vein. Little room for upgrades." },
  volcanic_world: { name: "Energy", line: "The highest energy ceiling. Always hazardous, so the wear never stops." },
  ice_world: { name: "Compute", line: "Free cooling lifts datacenter capacity. Poor for energy." },
  barren_world: { name: "Bulk materials", line: "Common materials, cheap and plentiful. The filler." },
  moon: {
    name: "Outpost",
    get line() {
      const r = rulesOnScreen.value;
      const cap = r ? levelCap(r, "moon") : null;
      const cost = claimShare(r, "moon") ?? "A cheaper claim";
      return `${cost}${cap === null ? " and fewer levels" : `, and no family above level ${cap}`}. It travels with its planet: a forward base.`;
    },
  },
};

/** The three families a player builds; the rest are fixed. */
export const BUILT: readonly InfraKind[] = ["mining_site", "energy_producer", "datacenter"];

export interface FamilyCap {
  kind: InfraKind;
  /** The highest level the frame allows here; 0 means it cannot be built on this kind. */
  max: number;
}

/**
 * The role's rule, read from an owned world's infrastructure: how high each
 * built family can go here, and which cannot be built at all. Null when the
 * frame does not show the families (worlds you do not hold).
 */
export function familyCaps(body: Pick<Body, "infrastructure">): FamilyCap[] | null {
  const rows = body.infrastructure;
  if (!rows) return null;
  return BUILT.map((kind) => {
    const row = rows.find((r) => r.kind === kind);
    // a family missing from the list cannot be built here either
    return { kind, max: row ? row.max_level : 0 };
  });
}

/** "Every family to level 5" or the exceptions, in one short line, from the caps. */
export function capsLine(caps: readonly FamilyCap[], names: Record<InfraKind, string>): string {
  const built = caps.filter((c) => c.max > 0);
  const banned = caps.filter((c) => c.max === 0);
  const levels = new Set(built.map((c) => c.max));
  const parts: string[] = [];
  if (built.length && levels.size === 1) {
    parts.push(banned.length ? `Level ${[...levels][0]} at most` : `Every family to level ${[...levels][0]}`);
  } else if (built.length) {
    parts.push(built.map((c) => `${names[c.kind].toLowerCase()} to ${c.max}`).join(", "));
  }
  for (const c of banned) parts.push(`no ${names[c.kind].toLowerCase()}`);
  const line = parts.join("; ");
  return line.charAt(0).toUpperCase() + line.slice(1) + ".";
}

/**
 * What a family is for, in one line, for the rows that have no output
 * number of their own. Words only: the numbers stay with the sim.
 */
export const INFRA_PURPOSE: Partial<Record<InfraKind, string>> = {
  military_works: "Builds assault strength, pooled from every connected world.",
  ground_defense_site: "The garrison. Holds the world against raids and assaults.",
  shipyard_ring: "Builds and launches craft.",
  ascension_complex: "Channels the ascension. The sequence holds only while this world stays connected and yours.",
};
