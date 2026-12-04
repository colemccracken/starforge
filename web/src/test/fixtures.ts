/**
 * Named game states from the engine's own saved games: web/fixtures/<name>.json,
 * written by `make fixtures` from the same build as web/public/starforge.wasm.
 * A won match, a cut relay, a salvo in flight, a table mid-game: states a test
 * could only reach by playing a long game, loaded as they were saved.
 *
 * Test-only: no page module imports this.
 */
import { existsSync, readFileSync } from "node:fs";
import type { Frame } from "../sim/contract";
import { normalizeFrame } from "../sim/normalize";
import type { WasmSim } from "../sim/wasm";
import { Play, engine } from "./engine";

const DIR = new URL("../../fixtures/", import.meta.url);

/** What a reader sees when the fixtures are not there. */
export const FIXTURES_MISSING =
  "The tests need the engine's saved games in web/fixtures, which are missing: run `make fixtures` at the repo root (after `make wasm`), then run the tests again.";

/** A fixture file as `make fixtures` wrote it: a saved game, or (`kind: "table"`) a saved match table and the seat the page plays. */
export interface FixtureFile {
  name: string;
  note: string;
  snapshot: string;
  kind?: "table";
  seat?: number | null;
  token?: string | null;
}

function read(name: string): FixtureFile {
  if (!existsSync(new URL("index.json", DIR))) throw new Error(FIXTURES_MISSING);
  const file = new URL(`${name}.json`, DIR);
  if (!existsSync(file)) throw new Error(`There is no fixture named “${name}” in web/fixtures. Run \`make fixtures\` at the repo root to write them again.`);
  return JSON.parse(readFileSync(file, "utf8")) as FixtureFile;
}

/** The fixture's saved game. */
function snapshot(name: string): string {
  const fx = read(name);
  if (fx.kind === "table") throw new Error(`“${name}” is a saved match table: use tableFixture.`);
  return fx.snapshot;
}

/** A hosted fixture (hs-…): the engine's saved match table, and the seat and token the page plays, if any. */
export function tableFixture(name: string): FixtureFile & { kind: "table" } {
  const fx = read(name);
  if (fx.kind !== "table") throw new Error(`“${name}” is a saved game, not a match table.`);
  return fx as FixtureFile & { kind: "table" };
}

/** A `fetch` that serves web/fixtures as the dev server serves them at /__fixtures/<name>.json. */
export const fixtureFetch: typeof fetch = async (input) => {
  const name = decodeURIComponent(String(input).split("/").pop() ?? "").replace(/\.json$/, "");
  return new Response(JSON.stringify(read(name)), { status: 200, headers: { "content-type": "application/json" } });
};

/** A fresh engine holding the named fixture's game, to play on from there. */
export function fixtureSim(name: string): WasmSim {
  const sim = engine();
  sim.load(snapshot(name));
  return sim;
}

/** The named fixture's game, with the tests' vocabulary to play it on. */
export function fixtureGame(name: string): Play {
  return new Play(fixtureSim(name));
}

/** The named fixture's frame, made whole as the page makes it, with every event so far. */
export function fixtureFrame(name: string): Frame {
  return normalizeFrame(fixtureSim(name).frame(0));
}
