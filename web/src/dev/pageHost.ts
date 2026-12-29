/**
 * The in-page host (dev only): a match server for `?state=hs-…` that is the
 * engine's own match table, run inside the page's WebAssembly module. It is a
 * `Fetch` that answers protocol v1 from the module's `table_*` operations
 * (each takes the HTTP body and answers the HTTP status and body), and the
 * clock that drives the table. Nothing here knows a seat, lobby or game rule:
 * the table does. The same Rust code serves `starforge-cli host`.
 *
 * A release has none of this: it is reached only through the dev build's
 * dynamic import.
 */
import type { Fetch } from "../sim/remote/api";
import type { MatchInfo } from "../sim/remote/protocol";
import type { WasmSim } from "../sim/wasm";

/** The in-page host's pretend address: RemoteSim fetches from it, and the page answers. */
export { PAGE_HOST_ORIGIN } from "../sim/remote/remote";

type AbiError = { ok: false; code: string; message: string };
/** A protocol operation's answer: the HTTP status and body, or the module's own refusal. */
type HttpReply = { status: number; body: unknown } | AbiError;

/** How often the clock wakes, ms. The table takes at most three due ticks per wake. */
const WAKE_MS = 25;

export interface PageHostDeps {
  now: () => number;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
}

const browser: PageHostDeps = {
  now: () => performance.now(),
  setTimer: (fn, ms) => setInterval(fn, ms),
  clearTimer: (h) => clearInterval(h as ReturnType<typeof setInterval>),
};

export class PageHost {
  private timer: unknown = null;
  private last = 0;

  constructor(
    private readonly engine: WasmSim,
    private readonly deps: PageHostDeps = browser,
  ) {}

  /** Replace the table with a saved one (a hosted fixture). The clock's baseline starts again. */
  load(snapshot: string): void {
    this.manage({ op: "table_load", snapshot });
    this.last = Math.floor(this.deps.now());
  }

  /** A new table: two to four seats, a human in seat one. */
  create(mode: "skirmish" | "full", seed: number | string, seats: readonly ("human" | "easy" | "standard" | "aggressor")[], code: string | null = null): void {
    this.manage({ op: "table_create", mode, seed, seats: [...seats], code });
    this.last = Math.floor(this.deps.now());
  }

  /** The whole table, to come back to. */
  save(): string {
    return (this.manage({ op: "table_save" }) as { snapshot: string }).snapshot;
  }

  /** Run the table's clock: every wake passes the whole milliseconds since the last, late wakes included. */
  start(): void {
    if (this.timer !== null) return;
    this.last = Math.floor(this.deps.now());
    this.timer = this.deps.setTimer(() => this.wake(), WAKE_MS);
  }

  stop(): void {
    if (this.timer === null) return;
    this.deps.clearTimer(this.timer);
    this.timer = null;
  }

  /** One wake of the clock (the timer calls it; tests may too). */
  wake(): void {
    const now = Math.floor(this.deps.now());
    const ms = now - this.last;
    this.last = now;
    if (ms > 0) this.advance(ms);
  }

  /** Move the table's virtual time on by `ms`; returns its tick. */
  advance(ms: number): number {
    return (this.manage({ op: "table_advance", ms }) as { tick: number }).tick;
  }

  /** The public info, as `GET /match/info` would answer it (null while the link is down). */
  info(): MatchInfo | null {
    const r = this.engine.call({ op: "table_info" } as never) as unknown as HttpReply;
    return "status" in r && r.status === 200 ? (r.body as MatchInfo) : null;
  }

  /** Dev: hold a seat connected (true), disconnected (false), or back to its own polling (null). */
  setConnected(seat: number, connected: boolean | null): void {
    this.manage({ op: "table_dev_set_connected", seat, connected });
  }

  /** Dev: the link goes down for `ms`, starting `afterMs` from now. */
  outage(ms: number, afterMs = 0): void {
    this.manage({ op: "table_dev_outage", ms, after_ms: afterMs });
  }

  /** Protocol v1, answered by the table: what RemoteSim fetches with. */
  readonly fetch: Fetch = async (input, init) => {
    const path = new URL(input, "http://page.host").pathname;
    const method = (init?.method ?? "GET").toUpperCase();
    const op = ROUTES[path];
    // the match server's own answers for a wrong path or method (its routing, not the table's)
    if (!op) return json(404, { ok: false, code: "unsupported", message: "No such match endpoint or static file." });
    if (method !== (op === "table_info" ? "GET" : "POST")) return json(405, { ok: false, code: "unsupported", message: "That HTTP method is unavailable here." });
    const r = this.engine.call((op === "table_info" ? { op } : { op, body: bodyOf(init?.body) }) as never) as unknown as HttpReply;
    if ("status" in r) return json(r.status, r.body);
    // the module's own refusal: a link that is down is a fetch that fails, as in a browser
    if (r.code === "offline") throw new TypeError("Failed to fetch");
    return json(500, r);
  };

  /** A management operation the page needs to succeed. */
  private manage(request: Record<string, unknown>): Record<string, unknown> {
    const r = this.engine.call(request as never) as unknown as Record<string, unknown>;
    if (r.ok !== true) throw new Error(`The match table refused ${String(request.op)}: ${String(r.code)}: ${String(r.message)}`);
    return r;
  }
}

const ROUTES: Record<string, "table_info" | "table_join" | "table_control" | "table_call"> = {
  "/match/info": "table_info",
  "/match/join": "table_join",
  "/match/control": "table_control",
  "/match/call": "table_call",
};

/** The request body as the table should read it: its JSON, or (when it is not JSON) the text, which the table refuses as a bad request. */
function bodyOf(raw: BodyInit | null | undefined): unknown {
  const text = typeof raw === "string" ? raw : "";
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
