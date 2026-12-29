/**
 * Engine fixtures (dev only): named saved games from the real engine, loaded
 * into the WebAssembly sim so a UI state can be looked at without playing to
 * it. `make fixtures` writes them to `web/fixtures/<name>.json` with an
 * `index.json` beside it (the same list without the snapshots); the dev
 * server serves that folder at `/__fixtures/` and a release build has none of
 * it.
 *
 * A fixture is the game's state. What the page does on top of it (open the
 * composer, play the end card, announce a run) is not state, so it is kept
 * here, keyed by the fixture's name: `FIXTURE_STEPS`.
 */
import type { Game } from "../game/game";
import type { Forces, Frame, MatchMode, Material, Personality, StrikeYield } from "../sim/contract";

/** One entry of `index.json`: a fixture without its snapshot. */
export interface FixtureInfo {
  name: string;
  /** The dev panel's heading. */
  group: string;
  label: string;
  note: string;
  mode: MatchMode;
  rivals: Personality[];
  /** The world the card opens on, or none. */
  focus: number | null;
  tick: number;
  /** A hosted fixture (`hs-…`) is a whole match table, not a game: played through the in-page host. */
  kind?: "table";
  /** Hosted: the seat the page plays and its token; null for both when the page has yet to join. */
  seat?: number | null;
  token?: string | null;
}

/** `<name>.json`: the entry and the engine's own save string. */
export interface Fixture extends FixtureInfo {
  snapshot: string;
}

/** Where a step points: the fixture's focus, or your homeworld. */
export type BodyRef = "focus" | "home";

/** What a preset did beyond the sim's state, applied once the fixture is loaded. */
export interface FixtureSteps {
  /** Start paused: the state would otherwise be gone within a second (an agent about to answer). */
  pause?: boolean;
  /** Show the end card at once rather than playing the beat. */
  showEndCard?: boolean;
  /** Play the announcement the state calls for (a rival run, an ascension) on arrival. */
  announce?: boolean;
  /** Open the mind drawer on this tab. */
  mind?: "agents" | "research";
  /** Open the fleet composer with this order. */
  composer?: { origin?: BodyRef; target?: BodyRef; forces?: Forces };
  /** Open the strike composer. */
  strike?: { origin?: BodyRef; target?: BodyRef; yield?: StrikeYield };
  /** Ticks to play once loaded, so what they bring (a salvo landing) arrives as it would live. */
  after?: number;
  /** Show the start screen under these rules instead of playing: no snapshot is needed. */
  start?: MatchMode;
  /** With `start`: the opponents the start screen shows chosen. */
  rivals?: Personality[];
  /** Open the full table of players. */
  table?: boolean;
  /** Open the exchange on this offer. */
  exchange?: { give?: Material; get?: Material };
}

const TABLE_RIVALS: Personality[] = ["easy", "standard", "aggressor"];

/** The presets' page steps, by fixture name. A fixture missing here just opens on its focus. */
export const FIXTURE_STEPS: Readonly<Record<string, FixtureSteps>> = {
  // the opening
  endcard: { showEndCard: true },
  // skirmish
  "sk-rival-run": { announce: true },
  "sk-rival-known": { announce: true },
  "sk-won-model": { showEndCard: true },
  "sk-lost-model": { showEndCard: true },
  "sk-won-conquest": { showEndCard: true },
  "sk-lost-conquest": { showEndCard: true },
  // the mind
  "mind-agents": { mind: "agents" },
  "mind-suspended": { mind: "agents" },
  "mind-research": { mind: "research" },
  "mind-choices": { mind: "research" },
  "mind-paths": { mind: "research" },
  "mind-paused": { mind: "research" },
  "mind-parallel": { mind: "research" },
  "mind-same-track": { mind: "research" },
  // war
  "war-start": { start: "full", rivals: ["standard"] },
  "war-compose-win": { composer: { origin: "home", target: "focus", forces: { ships: 4, troops: 6 } } },
  "war-compose-lose": { composer: { origin: "home", target: "focus", forces: { ships: 4, troops: 6 } } },
  "war-compose-stale": { composer: { origin: "home", target: "focus", forces: { ships: 3, troops: 5 } } },
  "war-incoming": { announce: true },
  "war-won-conquest": { showEndCard: true },
  "war-lost-conquest": { showEndCard: true },
  // the full game
  "full-rival-asc": { announce: true },
  "full-won": { showEndCard: true },
  "full-lost": { showEndCard: true },
  // escalation and friction
  "esc-compose": { strike: { origin: "home", target: "focus", yield: "cripple" } },
  "esc-compose-stopped": { strike: { origin: "home", target: "focus", yield: "cripple" } },
  "esc-compose-stale": { strike: { origin: "home", target: "focus", yield: "cripple" } },
  "esc-compose-destroy": { strike: { origin: "home", target: "focus", yield: "destroy" } },
  "esc-intercepted": { after: 3 },
  "esc-crippled": { after: 3 },
  "esc-destroyed": { after: 3 },
  "fr-incident-agent": { pause: true },
  // the table
  "tb-start": { start: "full", rivals: TABLE_RIVALS },
  "tb-table": { table: true },
  "tb-defeated": { after: 6 },
  "tb-three-party-compose": { composer: { origin: "home", target: "focus", forces: { ships: 5, troops: 6 } } },
  "tb-you-defeated": { showEndCard: true },
  "tb-won-model": { showEndCard: true },
  "tb-won-sovereign": { showEndCard: true },
  "tb-lost-model": { showEndCard: true },
  "tb-exchange": { exchange: { give: "common", get: "rare" } },
  "tb-exchange-closed": { exchange: { give: "common", get: "rare" } },
  "tb-unknown": { composer: { origin: "home", target: "focus", forces: { ships: 4, troops: 6 } } },
  // alone
  "solo-start": { start: "full", rivals: [] },
  "solo-won": { showEndCard: true },
};

/**
 * The start-screen entries need no saved game, so they are listed even
 * before `make fixtures` has run, under the headings they had as presets.
 */
export const START_ENTRIES: readonly FixtureInfo[] = [
  { name: "war-start", group: "war", label: "Rival choice", note: "Start screen: choose the rival's personality", mode: "full", rivals: ["standard"], focus: null, tick: 0 },
  { name: "tb-start", group: "table", label: "Table start", note: "Start screen with three opponents chosen", mode: "full", rivals: TABLE_RIVALS, focus: null, tick: 0 },
  { name: "solo-start", group: "solo", label: "Empty table", note: "Start screen with every rival removed", mode: "full", rivals: [], focus: null, tick: 0 },
];

/** The dev panel's headings, in the order they always had; any new group the generator adds follows. */
export const GROUP_ORDER: readonly string[] = ["opening", "skirmish", "mind", "war", "full", "escalation", "friction", "table", "solo", "stage10", "hosted"];

const BASE = `${import.meta.env.BASE_URL}__fixtures/`;

/** A fixture name is a file name: nothing that could leave the folder. */
export function fixtureName(name: string): boolean {
  return /^[a-z0-9][a-z0-9-]*$/.test(name);
}

/** Why a fixture could not be had, in one sentence for the page. */
export class FixtureMissing extends Error {
  constructor(
    readonly fixture: string,
    why: string,
  ) {
    super(why);
    this.name = "FixtureMissing";
  }
}

const RUN_FIXTURES = "Run `make fixtures` at the repo root to write them.";

/** The list in `index.json`, with the start-screen entries added; empty when there is none yet. */
export async function fetchIndex(get: typeof fetch = fetch): Promise<{ list: FixtureInfo[]; missing: boolean }> {
  let list: FixtureInfo[] = [];
  let missing = false;
  try {
    const res = await get(`${BASE}index.json`, { cache: "no-store" });
    if (res.ok) list = (await res.json()) as FixtureInfo[];
    else missing = true;
  } catch {
    missing = true;
  }
  const have = new Set(list.map((f) => f.name));
  return { list: [...list, ...START_ENTRIES.filter((s) => !have.has(s.name))], missing };
}

/** One fixture, snapshot and all. Throws FixtureMissing with a sentence the page can show. */
export async function fetchFixture(name: string, get: typeof fetch = fetch): Promise<Fixture> {
  if (!fixtureName(name)) throw new FixtureMissing(name, `“${name}” is not a fixture name.`);
  let res: Response;
  try {
    res = await get(`${BASE}${name}.json`, { cache: "no-store" });
  } catch {
    throw new FixtureMissing(name, `The dev server did not answer for the fixture “${name}”.`);
  }
  if (!res.ok) throw new FixtureMissing(name, `There is no fixture named “${name}” in web/fixtures. ${RUN_FIXTURES}`);
  const fx = (await res.json()) as Partial<Fixture>;
  if (typeof fx.snapshot !== "string") throw new FixtureMissing(name, `The fixture “${name}” has no snapshot. ${RUN_FIXTURES}`);
  return { name, group: "", label: name, note: "", mode: "full", rivals: [], focus: null, tick: 0, ...fx } as Fixture;
}

/** Group a list for the dev panel: the usual headings first, in their usual order. */
export function grouped(list: readonly FixtureInfo[]): Array<{ group: string; items: FixtureInfo[] }> {
  const groups = new Map<string, FixtureInfo[]>();
  for (const g of GROUP_ORDER) groups.set(g, []);
  for (const f of list) {
    const g = f.group || "other";
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(f);
  }
  return [...groups].filter(([, items]) => items.length).map(([group, items]) => ({ group, items }));
}

function homeOf(f: Frame | null): number | undefined {
  return f?.bodies.find((b) => b.owner === "you" && b.is_home)?.id ?? f?.bodies.find((b) => b.owner === "you")?.id;
}

/**
 * Put the game into a fixture's state: the sim already holds its snapshot
 * (or, for a start-screen entry, nothing needs to). Then the page steps.
 */
export function adoptFixture(game: Game, fx: Pick<FixtureInfo, "name" | "focus">, steps: FixtureSteps = FIXTURE_STEPS[fx.name] ?? {}): void {
  if (steps.start) {
    game.chooseMode(steps.start);
    if (steps.rivals && steps.start !== "opening") game.setRivals(steps.rivals);
    game.phase.value = "start";
    return;
  }
  game.adoptCurrent(fx.focus, { showEndCard: steps.showEndCard, announce: steps.announce, mind: steps.mind });
  const f = game.frame.peek();
  const at = (r: BodyRef | undefined): number | undefined => (r === "focus" ? (fx.focus ?? undefined) : r === "home" ? homeOf(f) : undefined);
  if (steps.composer) game.openComposer({ origin: at(steps.composer.origin), target: at(steps.composer.target), forces: steps.composer.forces });
  if (steps.strike) game.openStrike({ origin: at(steps.strike.origin), target: at(steps.strike.target), yield: steps.strike.yield });
  if (steps.table) game.table.value = true;
  if (steps.exchange) game.openExchange(steps.exchange);
  // what the next ticks bring (a salvo landing) arrives as it would in play
  if (steps.after) game.stepNow(steps.after);
  if (steps.pause) game.setSpeed(0);
}
