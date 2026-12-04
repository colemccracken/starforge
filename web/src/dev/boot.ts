/**
 * `?state=<name>` in a dev build: load that engine fixture into the page's
 * WebAssembly sim and apply its page steps. The game it starts saves to
 * memory only, so looking at a fixture never overwrites the game you were
 * playing. A fixture that is not there is said plainly in the page.
 */
import type { MatchMode } from "../sim/contract";
import { localSaveStore, type SaveStore } from "../game/save";
import type { Game } from "../game/game";
import { FIXTURE_STEPS, FixtureMissing, adoptFixture, fetchFixture, fetchIndex, type FixtureInfo } from "./fixtures";

/** Save slots that live as long as the page: a fixture session never writes to the real ones. */
export function memoryStores(): Record<MatchMode, SaveStore> {
  const m = new Map<string, string>();
  const storage = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
  return { opening: localSaveStore(storage, "o"), skirmish: localSaveStore(storage, "s"), full: localSaveStore(storage, "f") };
}

/** Load the named fixture into the game's sim and adopt it. Null when it worked; otherwise why not. */
export async function loadFixture(game: Game, name: string): Promise<FixtureMissing | null> {
  const steps = FIXTURE_STEPS[name];
  // a start-screen entry needs no saved game: it only sets the screen up
  if (steps?.start) {
    adoptFixture(game, { name, focus: null }, steps);
    return null;
  }
  try {
    const fx = await fetchFixture(name);
    try {
      game.sim.load(fx.snapshot);
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      return new FixtureMissing(name, `The engine refused the fixture “${name}” (${why}). It was likely made by another engine version: run \`make wasm fixtures\` at the repo root.`);
    }
    adoptFixture(game, fx);
    return null;
  } catch (err) {
    if (err instanceof FixtureMissing) return err;
    throw err;
  }
}

/**
 * The page in place of the game when the fixture asked for is not there:
 * what is wrong, the fixtures there are, and a way into the game without one.
 */
export async function showMissing(root: HTMLElement, problem: FixtureMissing): Promise<void> {
  const box = document.createElement("div");
  box.className = "bootfail";
  box.setAttribute("role", "alert");
  const h = document.createElement("h1");
  h.textContent = "No such fixture";
  const p = document.createElement("p");
  p.textContent = problem.message;
  box.append(h, p);
  const { list } = await fetchIndex();
  const saved = list.filter((f: FixtureInfo) => !FIXTURE_STEPS[f.name]?.start);
  if (saved.length) {
    const there = document.createElement("p");
    there.textContent = saved.length === 1 ? "The one fixture there:" : `The ${saved.length} fixtures there:`;
    const list = document.createElement("p");
    for (const f of saved) {
      const url = new URL(location.href);
      url.searchParams.set("state", f.name);
      const a = document.createElement("a");
      a.href = url.toString();
      a.textContent = f.name;
      a.title = f.note;
      list.append(a, document.createTextNode(" "));
    }
    box.append(there, list);
  }
  const play = document.createElement("button");
  play.type = "button";
  play.className = "btn btn--primary";
  play.textContent = "Open the game without it";
  play.addEventListener("click", () => {
    const url = new URL(location.href);
    url.searchParams.delete("state");
    location.assign(url);
  });
  box.append(play);
  root.replaceChildren(box);
}
