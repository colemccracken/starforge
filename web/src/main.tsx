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
import { randomSeed, type RulesSource, type SimClient } from "./sim/client";
import { hostOrigin, probeHost } from "./sim/remote/api";
import { RemoteSim, browserDeps } from "./sim/remote/remote";
import { browserStores } from "./sim/remote/seat";
import { EngineMissing, chooseSim } from "./sim/select";
import type { WasmSim } from "./sim/wasm";
import type { FixtureMissing } from "./dev/fixtures";
import type { PageHost } from "./dev/pageHost";
import { App } from "./ui/App";

interface Picked {
  sim: SimClient;
  note: string | null;
  hostError?: string;
  /** The engine in the page, when the game is hosted: the rules come from it. */
  engine?: SimClient;
  /** Dev: the in-page host playing a hosted fixture, for the dev panel's knobs. */
  pageHost?: PageHost;
  /** Dev: the hosted fixture asked for is not there. */
  problem?: FixtureMissing;
}

/**
 * Which client the page plays with:
 * - a hosted fixture (`?state=hs-...`, dev): the engine's match table, run in the page;
 * - a match server named by `?host=` (dev, or a link someone shared);
 * - the match server that served this page (a quick probe of /match/info on
 *   this origin, skipped with `?local` or a fixture, and raced against
 *   loading the wasm so it never holds up the start screen);
 * - otherwise the real engine in the page. There is no other local sim.
 */
async function pickSim(params: URLSearchParams): Promise<Picked> {
  const state = params.get("state");
  if (import.meta.env.DEV && state?.startsWith("hs-")) {
    const local = await chooseSim();
    const { loadHosted } = await import("./dev/hosted");
    const h = await loadHosted(state, local as WasmSim);
    if (h instanceof Error) return { sim: local, note: null, engine: local, problem: h };
    return { sim: h.sim, note: h.note, engine: local, pageHost: h.host };
  }
  const asked = params.get("host");
  if (asked !== null) {
    const origin = hostOrigin(asked);
    if (origin) return { sim: new RemoteSim(origin, browserDeps(browserStores())), note: null };
    return { sim: await chooseSim(), note: null, hostError: `“${asked}” is not an address a match can be at. Try one like 127.0.0.1:7777.` };
  }
  // a fixture is a saved game of the engine in the page: there is no host to look for
  const probing = !(import.meta.env.DEV && state) && !params.has("local");
  const probe = probing ? probeHost(location.origin, (i, init) => fetch(i, init)) : Promise.resolve(null);
  const [served, local] = await Promise.all([probe, chooseSim()]);
  if (served) return { sim: new RemoteSim(location.origin, browserDeps(browserStores())), note: null, engine: local };
  return { sim: local, note: null };
}

async function boot(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const state = params.get("state");
  const { sim, note: simNote, hostError, engine, pageHost, problem } = await pickSim(params);
  // dev only (a release folds this away, and with it the fixtures' code)
  if (import.meta.env.DEV && problem) {
    const dev = await import("./dev/boot");
    await dev.showMissing(document.getElementById("app")!, problem);
    return;
  }
  // dev: `?state=<name>` is an engine fixture (web/fixtures), played in memory so no real save is touched
  const fixture = import.meta.env.DEV && state && !state.startsWith("hs-") && sim.kind === "wasm" ? state : null;
  const dev = fixture ? await import("./dev/boot") : null;
  const game = new Game(sim, dev ? dev.memoryStores() : undefined);
  if (hostError) game.notify(hostError, "warn");
  // a hosted match: the page still reads the rules from an engine of its own (the copy states them)
  if (!sim.rules) {
    void (engine ? Promise.resolve(engine) : chooseSim())
      .then((local) => {
        if (local.rules) game.useRulesFrom(local as RulesSource);
      })
      .catch((err: unknown) => console.warn("[starforge] no engine for the rules; the copy goes without numbers:", err));
  }
  const seedParam = Number(params.get("seed"));
  const seed = Number.isFinite(seedParam) && seedParam > 0 ? Math.floor(seedParam) : randomSeed();
  const root = document.getElementById("app")!;

  if (dev && fixture) {
    const problem = await dev.loadFixture(game, fixture);
    if (problem) {
      await dev.showMissing(root, problem);
      return;
    }
  }
  const note = fixture ? `Fixture “${fixture}”: a saved game from web/fixtures, played in memory. Nothing here is saved.` : simNote;

  const tree = params.get("tree");
  if ((tree === "research" || tree === "upgrades") && game.rules.peek()) {
    game.techCards.value = params.get("layout") === "cards";
    game.techTree.value = tree;
  }
  game.run();
  render(<App game={game} seed={seed} note={note} fixture={fixture} pageHost={import.meta.env.DEV ? (pageHost ?? null) : null} />, root);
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
  // a dev build says the same, and one line more for whoever is building it
  const dev = import.meta.env.DEV && err instanceof EngineMissing ? document.createElement("p") : null;
  if (dev) {
    dev.className = "bootfail__dev";
    dev.textContent = `Dev build: ${err instanceof Error ? err.message : ""} Run \`make wasm\` at the repo root, then reload.`;
  }
  const again = document.createElement("button");
  again.type = "button";
  again.className = "btn btn--primary";
  again.textContent = "Reload";
  again.addEventListener("click", () => location.reload());
  box.append(h, p, ...(dev ? [dev] : []), again);
  root.replaceChildren(box);
}

boot().catch(bootFailed);
