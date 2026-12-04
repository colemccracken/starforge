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
import "./styles/hosted.css";

import { render } from "preact";
import { Game } from "./game/game";
import { randomSeed, type SimClient } from "./sim/client";
import { MockSim } from "./sim/mock/mock";
import { applyPreset } from "./sim/mock/presets";
import { hostOrigin, probeHost } from "./sim/remote/api";
import { hostedPreset } from "./sim/remote/presets";
import { RemoteSim, browserDeps } from "./sim/remote/remote";
import { browserStores, memoryStores } from "./sim/remote/seat";
import { EngineMissing, chooseSim, simPreference } from "./sim/select";
import { App } from "./ui/App";
import { adoptPreset } from "./ui/DevPanel";

/**
 * Which client the page plays with:
 * - a hosted mock preset (`?state=hs-...`, dev);
 * - a match server named by `?host=` (dev, or a link someone shared);
 * - the match server that served this page (a quick probe of /match/info on
 *   this origin, skipped with `?local`, `?sim=` or a preset, and raced against
 *   loading the wasm so it never holds up the start screen);
 * - otherwise the local sim, as always.
 */
async function pickSim(params: URLSearchParams): Promise<{ sim: SimClient; note: string | null; hostError?: string }> {
  const state = params.get("state");
  if (state?.startsWith("hs-")) {
    const p = hostedPreset(state);
    return { sim: new RemoteSim(p.origin, { ...browserDeps(memoryStores(p.origin, p.seat), p.host.fetch) }), note: "Hosted mock: a fake match server in the page." };
  }
  const asked = params.get("host");
  if (asked !== null) {
    const origin = hostOrigin(asked);
    if (origin) return { sim: new RemoteSim(origin, browserDeps(browserStores())), note: null };
    const local = await chooseSim(simPreference(location.search));
    return { ...local, hostError: `“${asked}” is not an address a match can be at. Try one like 127.0.0.1:7777.` };
  }
  // presets are a mock feature; asking for one implies the mock
  const pref = state ? "mock" : simPreference(location.search);
  const probing = !state && !params.has("local") && !params.has("sim");
  const probe = probing ? probeHost(location.origin, (i, init) => fetch(i, init)) : Promise.resolve(null);
  const [served, local] = await Promise.all([probe, chooseSim(pref)]);
  if (served) return { sim: new RemoteSim(location.origin, browserDeps(browserStores())), note: null };
  return local;
}

async function boot(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const state = params.get("state");
  const { sim, note, hostError } = await pickSim(params);
  const game = new Game(sim);
  if (hostError) game.notify(hostError, "warn");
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

/** The page could not start. Plain DOM: nothing of the app is known to work here. */
function bootFailed(err: unknown): void {
  console.error("[starforge] could not start:", err);
  const root = document.getElementById("app")!;
  const box = document.createElement("div");
  box.className = "bootfail";
  box.setAttribute("role", "alert");
  const h = document.createElement("h1");
  h.textContent = "Starforge could not start";
  const p = document.createElement("p");
  p.textContent =
    err instanceof EngineMissing
      ? "The game engine did not load. Reload the page; if it keeps happening, the site is missing a file and no game can be played here yet."
      : "Something failed while the game was loading. Reload the page to try again.";
  const again = document.createElement("button");
  again.type = "button";
  again.className = "btn btn--primary";
  again.textContent = "Reload";
  again.addEventListener("click", () => location.reload());
  box.append(h, p, again);
  root.replaceChildren(box);
}

boot().catch(bootFailed);
