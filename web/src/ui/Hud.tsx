import { useEffect, useRef } from "preact/hooks";
import type { Game } from "../game/game";
import { mapControls } from "../map/MapView";
import { MatchAlert } from "./MatchAlert";
import { Announcement } from "./Announcement";
import { Composer } from "./Composer";
import { EventLog } from "./EventLog";
import { IncidentCard } from "./Friction";
import { Glyph } from "./Glyph";
import { MindDrawer } from "./Mind";
import { isMatch } from "../lib/mode";
import { ModelPanel } from "./ModelPanel";
import { TopBar } from "./TopBar";
import { TablePanel } from "./Table";
import { ExchangePanel } from "./Exchange";
import { LinkBanner } from "./Hosted";
import { WorldPanel } from "./WorldPanel";
import { freeRect, rectOf, sameRect } from "./layout";

export function Hud({ game }: { game: Game }) {
  const skirmish = isMatch(game.frame.value?.match.mode);
  const centre = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = centre.current;
    if (!el) return;
    const update = () => {
      const r = rectOf(el);
      if (!sameRect(freeRect.peek(), r)) freeRect.value = r;
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div class={`hud${skirmish ? " hud--skirmish" : ""}${game.over ? " hud--over" : ""}`}
      data-panel={game.selected.value !== null ? "world" : game.compactPanel.value ?? "map"}>
      <TopBar game={game} />
      <aside class="col col--left" aria-label="Sovereign model and log">
        <ModelPanel game={game} />
        <EventLog game={game} />
      </aside>
      <div class="centre" ref={centre}>
        {skirmish && <MatchAlert game={game} />}
        {game.hosted ? <LinkBanner game={game} /> : null}
        {game.sim.system && (
          <div class="map-system">
            <span>{game.sim.system.name}</span> · {game.sim.system.spectral_class}
          </div>
        )}
        <div class={`centre__stage${game.mind.value ? " centre__stage--drawer" : ""}${game.composer.value ? " centre__stage--composer" : ""}`}>
          <MindDrawer game={game} />
          <Composer game={game} />
          <TablePanel game={game} />
          <ExchangePanel game={game} />
          <Announcement game={game} />
          <Toast game={game} />
          <IncidentCard game={game} />
        </div>
        <div class="map-controls" role="group" aria-label="Map controls">
          <button class="icon-btn" onClick={() => mapControls.zoomIn()} aria-label="Zoom in" data-tip="Zoom in (+)">
            <Glyph name="plus" size={14} />
          </button>
          <button class="icon-btn" onClick={() => mapControls.zoomOut()} aria-label="Zoom out" data-tip="Zoom out (−)">
            <Glyph name="minus" size={14} />
          </button>
          <button class="icon-btn" onClick={() => game.recentre()} aria-label="Recentre map" data-tip="Recentre (C)">
            <Glyph name="recentre" size={14} />
          </button>
        </div>
      </div>
      <aside class="col col--right" aria-label={game.selected.value === null ? "System directory" : "Selected world"}>
        <WorldPanel game={game} />
      </aside>
    </div>
  );
}

function Toast({ game }: { game: Game }) {
  const t = game.toast.value;
  useEffect(() => {
    if (!t) return;
    const id = setTimeout(() => {
      if (game.toast.peek()?.id === t.id) game.toast.value = null;
    }, 4200);
    return () => clearTimeout(id);
  }, [t?.id]);
  if (!t) return null;
  return (
    <div class={`toast toast--${t.tone}`} role="alert" key={t.id}>
      <Glyph name="alert" size={13} />
      {t.text}
    </div>
  );
}
