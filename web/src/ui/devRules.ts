import { gameRules, type Game } from "../game/game";
import type { MatchMode } from "../sim/contract";

/** The rulesets a new game can start under, the game's own first. */
export const DEV_RULES: readonly MatchMode[] = ["full", "skirmish", "opening"];

/**
 * Dev escape: which rules the next new game starts with. The game is "full";
 * the opening and the skirmish are fixtures for testing and for making saves
 * under the earlier rules. The choice goes into the address (`?mode=`), so a
 * reload keeps it and a plain address is the game again.
 */
export function setDevRules(game: Game, mode: MatchMode): void {
  game.chooseMode(mode);
  const url = new URL(location.href);
  if (mode === gameRules(game.modes.peek())) url.searchParams.delete("mode");
  else url.searchParams.set("mode", mode);
  history.replaceState(null, "", url);
}
