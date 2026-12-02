import "@fontsource/cormorant-garamond/500.css";
import "@fontsource/cormorant-garamond/500-italic.css";
import "@fontsource/cormorant-garamond/600.css";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/hud.css";
import "./styles/screens.css";
import "./styles/world.css";
import "./styles/preview.css";
import "./styles/skirmish.css";
import "./styles/mind.css";
import "./styles/war.css";
import "./styles/escalation.css";
import "./styles/table.css";

import { render } from "preact";
import { Game } from "./game/game";
import { randomSeed } from "./sim/client";
import { MockSim } from "./sim/mock/mock";
import { applyPreset } from "./sim/mock/presets";
import { chooseSim, simPreference } from "./sim/select";
import { App } from "./ui/App";
import { adoptPreset } from "./ui/DevPanel";

async function boot(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const state = params.get("state");
  // presets are a mock feature; asking for one implies the mock
  const pref = state ? "mock" : simPreference(location.search);
  const { sim, note } = await chooseSim(pref);
  const game = new Game(sim);
  const seedParam = Number(params.get("seed"));
  const seed = Number.isFinite(seedParam) && seedParam > 0 ? Math.floor(seedParam) : randomSeed();

  if (state && sim instanceof MockSim) {
    adoptPreset(game, applyPreset(sim, state));
  }

  game.run();
  const root = document.getElementById("app")!;
  render(<App game={game} seed={seed} note={note} />, root);
  document.documentElement.dataset.sim = sim.kind;
  if (import.meta.env.DEV) (window as unknown as { starforge: Game }).starforge = game;
}

void boot();
