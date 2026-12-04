import { describe, expect, it } from "vitest";
import type { Frame, GameEvent } from "../contract";
import type { Fetch } from "./api";
import { hostOrigin, probeHost } from "./api";
import type { MatchInfo, SeatInfo } from "./protocol";
import { RemoteSim, backoff, stoppedReason, type Change, type RemoteDeps } from "./remote";
import { forgetSeat, memoryStores, readName, readPeak, readSeat, writeSeat, type SeatRecord, type SeatStores } from "./seat";

const ORIGIN = "http://127.0.0.1:7777";

function seat(n: number, over: Partial<SeatInfo> = {}): SeatInfo {
  return { seat: n, kind: "human", personality: null, name: null, claimed: false, connected: false, host: false, ...over };
}

function info(over: Partial<MatchInfo> = {}): MatchInfo {
  return {
    protocol: 1,
    mode: "skirmish",
    seed: 42,
    state: "running",
    speed: 4,
    tick: 10,
    code_required: false,
    seats: [seat(1, { name: "Ada", claimed: true, connected: true, host: true }), seat(2, { name: "Grace", claimed: true, connected: true }), seat(3, { kind: "bot", personality: "standard", claimed: true })],
    ...over,
  };
}

function ev(index: number, tick = 1): GameEvent {
  return { index, tick, kind: "survey_launched", text: `event ${index}`, body: null, tone: "info", actor: "you", actor_id: 1, target_id: null, transit: null, agent: null, infra: null, strike: null } as GameEvent;
}

function frame(tick: number, events: GameEvent[], next: number): Frame {
  return { tick, events, next_event_index: next, bodies: [], you: 2 } as unknown as Frame;
}

type Reply = { status?: number; body: unknown } | "down";
type Handler = (path: string, body: Record<string, unknown> | undefined) => Reply;

interface Harness {
  sim: RemoteSim;
  calls: { path: string; body: Record<string, unknown> | undefined }[];
  timers: { fn: () => void; ms: number }[];
  stores: SeatStores;
  setNow(ms: number): void;
  setHidden(h: boolean): void;
  changes: Change[];
  refusals: string[];
}

function harness(handler: Handler, opts: { seated?: SeatRecord | null; local?: SeatRecord | null } = {}): Harness {
  const calls: Harness["calls"] = [];
  const fetchFn: Fetch = async (url, init) => {
    const path = new URL(url).pathname;
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    calls.push({ path, body });
    const r = handler(path, body);
    if (r === "down") throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "Content-Type": "application/json" } });
  };
  const stores = memoryStores(ORIGIN, opts.seated ?? null);
  if (opts.local) stores.local!.setItem(`starforge.seat:${ORIGIN}`, JSON.stringify(opts.local));
  let now = 0;
  let hidden = false;
  const timers: Harness["timers"] = [];
  const deps: RemoteDeps = {
    fetch: fetchFn,
    now: () => now,
    setTimer: (fn, ms) => {
      const t = { fn, ms };
      timers.push(t);
      return t;
    },
    clearTimer: () => {},
    hidden: () => hidden,
    stores,
  };
  const sim = new RemoteSim(ORIGIN, deps);
  const changes: Change[] = [];
  const refusals: string[] = [];
  sim.subscribe((c) => changes.push(c));
  sim.refusal = (m) => refusals.push(m);
  return { sim, calls, timers, stores, setNow: (ms) => (now = ms), setHidden: (h) => (hidden = h), changes, refusals };
}

const GRACE: SeatRecord = { token: "t-grace", seat: 2, name: "Grace", host: false };
const ADA: SeatRecord = { token: "t-ada", seat: 1, name: "Ada", host: true };

/** Let pending promise callbacks run. */
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("RemoteSim: frames and the event cursor", () => {
  it("polls with its own cursor, keeps unread events, and serves them from any index", async () => {
    let served = 0;
    const h = harness((path, body) => {
      if (path === "/match/join") return { body: { ok: true, token: "t-grace", seat: 2, host: false } };
      if (path === "/match/call") {
        const from = (body!.request as { events_from: number }).events_from;
        served++;
        if (served === 1) {
          expect(from).toBe(0);
          return { body: { ok: true, frame: frame(10, [ev(0), ev(1), ev(2)], 3), info: info() } };
        }
        expect(from).toBe(3);
        return { body: { ok: true, frame: frame(11, [ev(3, 11)], 4), info: info({ tick: 11 }) } };
      }
      return { status: 404, body: {} };
    }, { seated: GRACE });
    h.sim.start();
    await settle();
    await h.sim.poll();
    expect(h.sim.hasFrame).toBe(true);
    // the page reads everything once, then only what is new
    expect(h.sim.frame(0).events.map((e) => e.index)).toEqual([0, 1, 2]);
    await h.sim.poll();
    expect(h.sim.frame(3).events.map((e) => e.index)).toEqual([3]);
    expect(h.sim.frame(4).events).toEqual([]);
    expect(h.sim.frame(4).tick).toBe(11);
  });

  it("does not announce the same frame twice (paused, or between ticks)", async () => {
    const same = frame(20, [], 5);
    const h = harness((path) => (path === "/match/call" ? { body: { ok: true, frame: same, info: info({ state: "paused" }) } } : { body: { ok: true, token: "t-grace", seat: 2, host: false } }), { seated: GRACE });
    h.sim.start();
    await settle();
    await h.sim.poll();
    await h.sim.poll();
    expect(h.changes.filter((c) => c === "frame").length).toBe(1);
  });

  it("refuses to make up a frame before the first one arrives", () => {
    const h = harness(() => ({ body: info() }));
    expect(() => h.sim.frame(0)).toThrow(/No frame/);
  });
});

describe("RemoteSim: seats and tokens", () => {
  it("re-attaches with this tab's token on start, by joining with it", async () => {
    const h = harness((path, body) => {
      if (path === "/match/join") {
        expect(body).toEqual({ name: "Grace", token: "t-grace" });
        return { body: { ok: true, token: "t-grace", seat: 2, host: false } };
      }
      return { body: { ok: true, frame: frame(1, [], 0), info: info() } };
    }, { seated: GRACE });
    expect(h.sim.attaching.value).toBe(true);
    h.sim.start();
    await settle();
    expect(h.sim.attaching.value).toBe(false);
    expect(h.sim.seat.value).toEqual(GRACE);
    await h.sim.poll();
    expect(h.calls.at(-1)!.body).toEqual({ token: "t-grace", request: { op: "frame", events_from: 0 } });
  });

  it("forgets a token the server no longer knows (a restart) and says why", async () => {
    const h = harness((path) =>
      path === "/match/join" ? { status: 403, body: { ok: false, code: "bad_code", message: "The join code or reconnect token is incorrect." } } : { body: info({ state: "lobby" }) },
    { seated: GRACE });
    h.sim.start();
    await settle();
    expect(h.sim.seat.value).toBeNull();
    expect(h.sim.notice.value).toMatch(/restarted/);
    expect(readSeat(h.stores, ORIGIN)).toEqual({ here: null, remembered: [] });
  });

  it("joins: keeps the seat in this tab and this browser, remembers the name, and takes the name the table kept", async () => {
    const lin = seat(3, { name: "Lin", claimed: true, connected: true });
    const h = harness((path, body) => {
      if (path === "/match/call") return { body: { ok: true, frame: frame(10, [], 0), info: info({ seats: [seat(1, { name: "Ada", claimed: true, host: true }), seat(2), lin] }) } };
      expect(path).toBe("/match/join");
      // the name goes as typed: the table trims it and drops control characters (or refuses it)
      expect(body).toEqual({ name: "  Lin\u0007 ", code: "c0ffee42" });
      return { body: { ok: true, token: "t-lin", seat: 3, host: false } };
    });
    const res = await h.sim.join("  Lin\u0007 ", " c0ffee42 ");
    expect(res.ok).toBe(true);
    expect(h.sim.seat.value).toMatchObject({ token: "t-lin", seat: 3, host: false });
    expect(readSeat(h.stores, ORIGIN).here?.token).toBe("t-lin");
    expect(readSeat(h.stores, ORIGIN).remembered.map((r) => r.token)).toEqual(["t-lin"]);
    expect(readName(h.stores)).toBe("  Lin\u0007 ");
    await h.sim.poll();
    expect(h.sim.seat.value).toEqual({ token: "t-lin", seat: 3, name: "Lin", host: false });
    expect(readSeat(h.stores, ORIGIN).here?.name).toBe("Lin");
  });

  it("passes the server's refusals through, and says when nothing answers", async () => {
    const full = harness(() => ({ status: 409, body: { ok: false, code: "full", message: "All human seats are taken." } }));
    expect(await full.sim.join("Lin")).toEqual({ ok: false, code: "full", message: "All human seats are taken." });
    expect(full.sim.seat.value).toBeNull();
    const down = harness(() => "down");
    const res = await down.sim.join("Lin");
    expect(res.ok).toBe(false);
    expect(!res.ok && res.code).toBe("unreachable");
  });

  it("offers a seat this browser held (another tab's) without taking it", async () => {
    // an older page kept one record, not a list
    const h = harness(() => ({ body: info() }), { local: ADA });
    expect(h.sim.seat.value).toBeNull();
    expect(h.sim.remembered.value).toEqual([ADA]);
  });

  it("keeps the seat's peak throughput by token across a reload, and drops it with the token", async () => {
    const h = harness((path) => (path === "/match/join" ? { body: { ok: true, token: GRACE.token, seat: 2, host: false } } : { body: info() }), { seated: GRACE });
    expect(h.sim.peak).toBe(0);
    h.sim.start();
    await settle();
    h.sim.notePeak(240);
    // what a reloaded page reads back for the same seat
    expect(readPeak(h.stores, GRACE.token)).toBe(240);
    expect(h.sim.peak).toBe(240);
    forgetSeat(h.stores, ORIGIN, GRACE.token);
    expect(readPeak(h.stores, GRACE.token)).toBe(0);
  });

  it("remembers every seat this browser took on the origin, newest first, and forgets only a dead token", async () => {
    const stores = memoryStores();
    writeSeat(stores, ORIGIN, ADA);
    writeSeat(stores, ORIGIN, GRACE);
    expect(readSeat(stores, ORIGIN).remembered.map((r) => r.name)).toEqual(["Grace", "Ada"]);
    // the same seat again replaces its record and moves it to the front
    writeSeat(stores, ORIGIN, { ...ADA, token: "t-ada-2" });
    expect(readSeat(stores, ORIGIN).remembered.map((r) => r.token)).toEqual(["t-ada-2", GRACE.token]);
    forgetSeat(stores, ORIGIN, GRACE.token);
    expect(readSeat(stores, ORIGIN).remembered.map((r) => r.name)).toEqual(["Ada"]);
    // this tab's own record (Ada, written last) is not Grace's, so it stays
    expect(readSeat(stores, ORIGIN).here?.token).toBe("t-ada-2");
  });

  it("is unseated when a frame poll is refused as unauthorized", async () => {
    const h = harness((path) =>
      path === "/match/join" ? { body: { ok: true, token: "t-grace", seat: 2, host: false } } : { status: 401, body: { ok: false, code: "unauthorized", message: "Join with a valid seat token." } },
    { seated: GRACE });
    h.sim.start();
    await settle();
    await h.sim.poll();
    expect(h.sim.seat.value).toBeNull();
    expect(h.sim.notice.value).toMatch(/restarted/);
    expect(h.sim.link.value).toBe("online");
  });
});

describe("RemoteSim: losing and finding the host", () => {
  it("backs off from half a second to five, calls the link lost from the second failure, and recovers", async () => {
    let down = true;
    const h = harness((path) => {
      if (down) return "down";
      if (path === "/match/join") return { body: { ok: true, token: "t-grace", seat: 2, host: false } };
      return { body: { ok: true, frame: frame(3, [], 0), info: info() } };
    }, { seated: GRACE });
    h.sim.start();
    await settle();
    // unreachable on re-attach: the seat is kept and polling finds the host again
    expect(h.sim.seat.value?.token).toBe("t-grace");
    const delays: number[] = [];
    for (let i = 0; i < 6; i++) {
      await h.sim.poll();
      delays.push(h.timers.at(-1)!.ms);
      if (i === 0) expect(h.sim.link.value).toBe("connecting");
      if (i === 1) expect(h.sim.link.value).toBe("lost");
    }
    expect(delays).toEqual([500, 1000, 2000, 4000, 5000, 5000]);
    expect(h.sim.downSince.value).not.toBeNull();
    expect(h.sim.seat.value?.token).toBe("t-grace");
    down = false;
    await h.sim.poll();
    expect(h.sim.link.value).toBe("online");
    expect(h.sim.downSince.value).toBeNull();
    expect(h.timers.at(-1)!.ms).toBe(250);
  });

  it("polls four times a second in play, once a second in the lobby or a hidden tab", async () => {
    let state: MatchInfo["state"] = "lobby";
    const h = harness((path) => (path === "/match/join" ? { body: { ok: true, token: "t-grace", seat: 2, host: false } } : { body: { ok: true, frame: frame(0, [], 0), info: info({ state }) } }));
    h.sim.start();
    await h.sim.join("Grace");
    await h.sim.poll();
    expect(h.timers.at(-1)!.ms).toBe(1000);
    state = "running";
    await h.sim.poll();
    expect(h.timers.at(-1)!.ms).toBe(250);
    h.setHidden(true);
    await h.sim.poll();
    expect(h.timers.at(-1)!.ms).toBe(1000);
  });

  it("polls the public info, not a frame, before joining", async () => {
    const h = harness((path) => {
      expect(path).toBe("/match/info");
      return { body: info({ state: "lobby" }) };
    });
    await h.sim.poll();
    expect(h.sim.info.value?.state).toBe("lobby");
    expect(h.sim.link.value).toBe("online");
  });

  it("treats an answer that is not the protocol as a failure", async () => {
    const h = harness(() => ({ status: 500, body: { oops: true } }));
    await h.sim.poll();
    await h.sim.poll();
    expect(h.sim.link.value).toBe("lost");
  });
});

describe("RemoteSim: orders and previews", () => {
  const running = (onCommand: (b: unknown) => Reply, state: MatchInfo["state"] = "running") =>
    harness((path, body) => {
      if (path === "/match/join") return { body: { ok: true, token: "t-grace", seat: 2, host: false } };
      const req = body!.request as { op: string; command?: unknown };
      if (req.op === "frame") return { body: { ok: true, frame: frame(5, [], 0), info: info({ state }) } };
      return onCommand(req);
    }, { seated: GRACE });

  it("sends an order at once and answers 'sent'; a refusal arrives as a message", async () => {
    const h = running((req) => {
      expect(req).toEqual({ op: "command", command: { type: "survey", target: 4 } });
      return { status: 400, body: { ok: false, code: "already_in_flight", message: "An expedition is already on its way" } };
    });
    h.sim.start();
    await settle();
    await h.sim.poll();
    expect(h.sim.command({ type: "survey", target: 4 })).toEqual({ ok: true });
    await settle();
    expect(h.refusals).toEqual(["An expedition is already on its way"]);
  });

  it("refuses an order itself while the host has paused, naming the host, without asking the server", async () => {
    const h = running(() => {
      throw new Error("no command should be sent while paused");
    }, "paused");
    h.sim.start();
    await settle();
    await h.sim.poll();
    const res = h.sim.command({ type: "survey", target: 4 });
    expect(res.ok).toBe(false);
    expect(!res.ok && res.message).toBe("Paused by Ada. Orders go when the clock runs again.");
    expect(h.calls.some((c) => (c.body?.request as { op?: string } | undefined)?.op === "command")).toBe(false);
  });

  it("answers a preview 'pending', fetches it, then serves it; a newer frame refetches behind the last answer", async () => {
    let n = 0;
    let tick = 5;
    const h = harness((path, body) => {
      if (path === "/match/join") return { body: { ok: true, token: "t-grace", seat: 2, host: false } };
      const req = body!.request as { op: string };
      if (req.op === "frame") return { body: { ok: true, frame: frame(tick, [], 0), info: info() } };
      n++;
      return { body: { ok: true, preview: { cost: { common: 30, volatiles: 5, rare: 0 }, enabled: true, reason: null, ticks: 100 + n, forecast: null } } };
    }, { seated: GRACE });
    h.sim.start();
    await settle();
    await h.sim.poll();
    const cmd = { type: "survey" as const, target: 4 };
    expect(h.sim.preview(cmd)).toMatchObject({ ok: false, code: "pending" });
    await settle();
    expect(h.changes).toContain("preview");
    expect(h.sim.preview(cmd)).toMatchObject({ ok: true, preview: { ticks: 101 } });
    expect(n).toBe(1);
    // same frame: no new request
    h.sim.preview(cmd);
    expect(n).toBe(1);
    tick = 6;
    await h.sim.poll();
    // a newer frame: the last answer stands while the new one is fetched
    expect(h.sim.preview(cmd)).toMatchObject({ ok: true, preview: { ticks: 101 } });
    await settle();
    expect(h.sim.preview(cmd)).toMatchObject({ ok: true, preview: { ticks: 102 } });
  });

  it("passes a preview refusal through in the wasm envelope's shape", async () => {
    const h = running(() => ({ status: 400, body: { ok: false, code: "bad_request", message: "missing field `target`" } }));
    h.sim.start();
    await settle();
    await h.sim.poll();
    h.sim.preview({ type: "survey", target: 4 });
    await settle();
    expect(h.sim.preview({ type: "survey", target: 4 })).toEqual({ ok: false, code: "bad_request", message: "missing field `target`" });
  });

  it("has no save, load, step or new game", () => {
    const h = harness(() => ({ body: info() }));
    expect(() => h.sim.save()).toThrow();
    expect(() => h.sim.step()).toThrow();
    expect(h.sim.capabilities).toEqual({ ownsClock: false, canSave: false, canStart: false });
  });
});

describe("RemoteSim: the host's controls", () => {
  it("refuses another seat's control locally, naming the host", async () => {
    const h = harness((path) => (path === "/match/join" ? { body: { ok: true, token: "t-grace", seat: 2, host: false } } : { body: { ok: true, frame: frame(1, [], 0), info: info() } }), { seated: GRACE });
    h.sim.start();
    await settle();
    await h.sim.poll();
    const res = await h.sim.control("pause");
    expect(res).toEqual({ ok: false, code: "not_host", message: "Ada sets the clock." });
  });

  it("sends the host's pause and takes the info it answers with", async () => {
    const h = harness((path, body) => {
      if (path === "/match/join") return { body: { ok: true, token: "t-ada", seat: 1, host: true } };
      if (path === "/match/control") {
        expect(body).toEqual({ token: "t-ada", action: "pause" });
        return { body: { ok: true, info: info({ state: "paused" }) } };
      }
      return { body: { ok: true, frame: frame(1, [], 0), info: info() } };
    }, { seated: ADA });
    h.sim.start();
    await settle();
    expect(await h.sim.control("pause")).toEqual({ ok: true });
    expect(h.sim.info.value?.state).toBe("paused");
    expect(stoppedReason(h.sim.info.value)).toMatch(/^Paused by Ada/);
  });
});

describe("hosted addresses and the probe", () => {
  it("reads an address the way people type it", () => {
    expect(hostOrigin("127.0.0.1:7777")).toBe("http://127.0.0.1:7777");
    expect(hostOrigin(" http://192.168.1.20:7777/match ")).toBe("http://192.168.1.20:7777");
    expect(hostOrigin("localhost:7778/")).toBe("http://localhost:7778");
    expect(hostOrigin("ftp://x")).toBeNull();
    expect(hostOrigin("")).toBeNull();
  });

  it("says no quietly to a page that is not a match server (the dev server's index.html, a 404, nothing)", async () => {
    const html: Fetch = async () => new Response("<!doctype html>", { status: 200, headers: { "Content-Type": "text/html" } });
    const missing: Fetch = async () => new Response("not found", { status: 404 });
    const dead: Fetch = async () => {
      throw new TypeError("Failed to fetch");
    };
    const other: Fetch = async () => new Response(JSON.stringify({ protocol: 2, state: "lobby", seats: [], seed: 1 }));
    for (const f of [html, missing, dead, other]) expect(await probeHost(ORIGIN, f)).toBeNull();
    const yes: Fetch = async () => new Response(JSON.stringify(info({ state: "lobby" })));
    expect((await probeHost(ORIGIN, yes))?.state).toBe("lobby");
  });

  it("backoff doubles to a ceiling", () => {
    expect([1, 2, 3, 4, 5, 9].map(backoff)).toEqual([500, 1000, 2000, 4000, 5000, 5000]);
  });
});
