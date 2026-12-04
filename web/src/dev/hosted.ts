/**
 * `?state=hs-…` in a dev build: a hosted fixture is a whole match table saved
 * by the engine. Load it into the page's module, run it with the in-page host,
 * and seat this tab where the fixture says (its seat and token) through the
 * same stores RemoteSim always uses. Fixtures with no seat open the join flow.
 */
import { RemoteSim, PAGE_HOST_ORIGIN, browserDeps, type RemoteDeps } from "../sim/remote/remote";
import { memoryStores, type SeatRecord, type SeatStores } from "../sim/remote/seat";
import type { Fetch } from "../sim/remote/api";
import type { WasmSim } from "../sim/wasm";
import { FixtureMissing, fetchFixture } from "./fixtures";
import { PageHost } from "./pageHost";

export interface Hosted {
  sim: RemoteSim;
  host: PageHost;
  note: string;
}

/** What the page supplies; tests pass a file reader and hand-turned clocks. */
export interface HostedDeps {
  get: typeof fetch;
  host: (engine: WasmSim) => PageHost;
  remote: (stores: SeatStores, fetchFn: Fetch) => RemoteDeps;
}

const PAGE: HostedDeps = {
  get: (input, init) => fetch(input, init),
  host: (engine) => new PageHost(engine),
  remote: browserDeps,
};

/** The hosted fixture, playing; or why not. */
export async function loadHosted(name: string, engine: WasmSim, deps: HostedDeps = PAGE): Promise<Hosted | FixtureMissing> {
  let fx;
  try {
    fx = await fetchFixture(name, deps.get);
  } catch (err) {
    if (err instanceof FixtureMissing) return err;
    throw err;
  }
  if (fx.kind !== "table") return new FixtureMissing(name, `“${name}” is a saved game, not a hosted match table.`);
  const host = deps.host(engine);
  try {
    host.load(fx.snapshot);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    return new FixtureMissing(name, `The engine refused the table “${name}” (${why}). It was likely made by another engine version: run \`make wasm fixtures\` at the repo root.`);
  }
  host.start();
  // the seat the page plays, as the table names it
  let seat: SeatRecord | null = null;
  if (fx.seat && fx.token) {
    const s = host.info()?.seats.find((x) => x.seat === fx.seat);
    seat = { token: fx.token, seat: fx.seat, name: s?.name ?? `Seat ${fx.seat}`, host: !!s?.host };
  }
  const sim = new RemoteSim(PAGE_HOST_ORIGIN, deps.remote(memoryStores(PAGE_HOST_ORIGIN, seat), host.fetch));
  return { sim, host, note: `Hosted fixture “${name}”: the engine's match table, run in this page. ${fx.note}` };
}
