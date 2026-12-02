import type { MatchMode } from "../sim/contract";

/** Every mode but the opening is a match against the rival: skirmish and full share its HUD. */
export function isMatch(mode: MatchMode | null | undefined): boolean {
  return mode === "skirmish" || mode === "full";
}

export const MATCH_MODES: readonly MatchMode[] = ["opening", "skirmish", "full"];
