import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import type { Game } from "../game/game";
import { MapView } from "../map/MapView";
import { Celebration } from "./Celebration";
import { DevPanel } from "./DevPanel";
import type { PageHost } from "../dev/pageHost";
import { Hud } from "./Hud";
import { Lobby } from "./Lobby";
import { ReplaceSaveDialog, StartScreen } from "./StartScreen";
import { TooltipLayer } from "./bits";
import { TechTree } from "./TechTree";
import { mindAwake } from "../lib/allocation";
import { leaveTree, openTree, restoreTreeFocus } from "../lib/treeRoute";

export function App({ game, seed, note, fixture = null, pageHost = null }: { game: Game; seed: number | string; note: string | null; fixture?: string | null; pageHost?: PageHost | null }) {
  const phase = game.phase.value;
  const error = game.error.value;
  const route = game.techTree.value;
  const rules = game.rules.value;
  // A direct visit needs only the catalog. Keep a previously opened game
  // mounted so returning restores the same camera, drawer and setup choices.
  const visitedGame = useRef(false);
  if (!route || !rules) visitedGame.current = true;

  useLayoutEffect(() => {
    if (!route) restoreTreeFocus(game);
  }, [game, route]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (game.pendingStart.peek()) return;
      if (game.techTree.peek()) {
        if (e.key === "Escape" && !e.defaultPrevented) leaveTree(game);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (e.key !== "Escape" && (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT")) return;
      if (game.phase.peek() !== "playing") return;
      if (e.key.toLowerCase() === "t" && !game.celebration.peek() && game.rules.peek()) {
        openTree(game, game.frame.peek()?.research ? "research" : "upgrades");
      } else if (e.key === " ") {
        if (tag === "BUTTON" || tag === "SUMMARY") return;
        e.preventDefault();
        game.togglePause();
      } else if (e.key === "1" || e.key === "2" || e.key === "4") {
        game.setSpeed(Number(e.key) as 1 | 2 | 4);
      } else if (e.key === "Escape") {
        if (game.celebration.peek()) return;
        if (game.exchange.peek()) {
          game.exchange.value = null;
          return;
        }
        if (game.table.peek()) {
          game.table.value = false;
          return;
        }
        if (game.mind.peek()) {
          game.openMind(null);
          return;
        }
        const c = game.composer.peek();
        if (c) {
          // picking on the map backs out first; then the order closes
          if (c.picking && c.origin !== null && c.target !== null) game.setComposer({ picking: null });
          else game.closeComposer();
          return;
        }
        game.select(null);
      } else if (e.key === "a" || e.key === "A" || e.key === "r" || e.key === "R") {
        const f = game.frame.peek();
        if (!f || !mindAwake(f)) return;
        game.openMind(e.key.toLowerCase() === "a" ? "agents" : "research", true);
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [game]);

  return (
    <>
      {visitedGame.current && (
        <div class={`app app--${phase}`} hidden={!!route && !!rules}>
          <MapView game={game} />
          {phase === "playing" ? <Hud game={game} /> : phase === "lobby" ? <Lobby game={game} /> : <StartScreen game={game} initialSeed={seed} />}
          <Celebration game={game} />
          <ReplaceSaveDialog game={game} />
          {error ? (
            <div class="fault" role="alert">
              <span class="label">Simulation fault</span>
              <p>{error}</p>
              <button class="btn btn--quiet btn--small" onClick={() => location.reload()}>
                Reload
              </button>
            </div>
          ) : null}
          <DevPanel game={game} note={note} fixture={fixture} pageHost={pageHost} />
        </div>
      )}
      {route && rules && <TechTree game={game} route={route} rules={rules} />}
      <TooltipLayer />
    </>
  );
}
