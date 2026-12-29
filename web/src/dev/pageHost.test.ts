/**
 * The in-page host on the engine's real match table: protocol v1 as the
 * table answers it, the clock that drives it, the dev operations, and every
 * hosted fixture played by a RemoteSim through it. The table's own rules
 * (seats, codes, names, the clock's slots) are the engine's and tested there;
 * these tests check the page passes them through untouched.
 */
import { describe, expect, it } from "vitest";
import type { Frame } from "../sim/contract";
import type { MatchInfo } from "../sim/remote/protocol";
import { PAGE_HOST_ORIGIN, type RemoteDeps } from "../sim/remote/remote";
import { engine } from "../test/engine";
import { fixtureFetch, tableFixture } from "../test/fixtures";
import { FixtureMissing } from "./fixtures";
import { loadHosted } from "./hosted";
import { PageHost } from "./pageHost";

/** A PageHost on a fresh engine and a hand-turned clock. */
function rig() {
  const clock = { t: 0, timers: [] as { ms: number; on: boolean }[] };
  const host = new PageHost(engine(), {
    now: () => clock.t,
    setTimer: (_fn, ms) => {
      const h = { ms, on: true };
      clock.timers.push(h);
      return h;
    },
    clearTimer: (h) => void ((h as { on: boolean }).on = false),
  });
  const send = async (path: string, body?: unknown, method = body === undefined ? "GET" : "POST") => {
    const res = await host.fetch(`${PAGE_HOST_ORIGIN}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  /** Let `ms` pass on the clock, waking every 25 ms as the page's timer does. */
  const pass = (ms: number) => {
    for (let left = ms; left > 0; left -= 25) {
      clock.t += Math.min(25, left);
      host.wake();
    }
  };
  return { host, clock, send, pass, info: () => host.info()! };
}

/** A two-human skirmish table with a bot, Ada and Grace seated. */
async function seatedTable() {
  const r = rig();
  r.host.create("skirmish", 7, ["human", "human", "easy"]);
  const ada = (await r.send("/match/join", { name: "Ada" })).body.token as string;
  const grace = (await r.send("/match/join", { name: "Grace" })).body.token as string;
  return { ...r, ada, grace };
}

describe("PageHost: protocol v1, answered by the engine's match table", () => {
  it("keeps a named system visible after the lobby closes and the host reloads", async () => {
    const r = rig();
    r.host.create("full", "Vaelora", ["human", "human"]);
    const identity = { name: "Vaelora", seed: "482913", spectral_class: "F2" };
    expect(r.info()).toMatchObject({ system: identity, parity: { star: { kind: "yellow_white" } } });
    const ada = await r.send("/match/join", { name: "Ada" });
    await r.send("/match/control", { token: ada.body.token, action: "start" });
    r.host.load(r.host.save());
    expect(r.info()).toMatchObject({ state: "running", seed: 482913, system: identity, star_kind: "yellow_white" });
  });

  it("info, join and control answer with the table's own status and body", async () => {
    const r = rig();
    r.host.create("skirmish", 7, ["human", "human", "easy"]);
    const info = await r.send("/match/info");
    expect(info.status).toBe(200);
    expect(info.body).toMatchObject({ protocol: 1, mode: "skirmish", seed: 7, state: "lobby", speed: 1, tick: 0, code_required: false });
    const ada = await r.send("/match/join", { name: "Ada" });
    expect(ada).toEqual({ status: 200, body: { ok: true, token: expect.any(String), seat: 1, host: true } });
    const grace = await r.send("/match/join", { name: "Grace" });
    expect(grace.body).toMatchObject({ ok: true, seat: 2, host: false });
    expect(await r.send("/match/join", { name: "Lin" })).toEqual({ status: 409, body: { ok: false, code: "full", message: expect.any(String) } });
    // a guest cannot pause: the table says so, with HTTP's status
    expect(await r.send("/match/control", { token: grace.body.token, action: "pause" })).toEqual({ status: 403, body: { ok: false, code: "not_host", message: expect.any(String) } });
    const start = await r.send("/match/control", { token: ada.body.token, action: "start" });
    expect(start.status).toBe(200);
    expect((start.body.info as MatchInfo).state).toBe("running");
    const call = await r.send("/match/call", { token: grace.body.token, request: { op: "frame", events_from: 0 } });
    expect(call.status).toBe(200);
    expect((call.body.frame as Frame).you).toBe(2);
  });

  it("a wrong path or method gets the match server's own refusal; a body that is not JSON is the table's bad request", async () => {
    const r = await seatedTable();
    expect(await r.send("/match/nope")).toEqual({ status: 404, body: { ok: false, code: "unsupported", message: expect.any(String) } });
    expect((await r.send("/match/call", undefined, "GET")).status).toBe(405);
    expect((await r.send("/match/info", {}, "POST")).status).toBe(405);
    expect(await r.send("/match/join", "{not json")).toEqual({ status: 400, body: { ok: false, code: "bad_request", message: expect.any(String) } });
  });

  it("the clock: one timer every 25 ms; each wake passes the whole ms since the last, and the table takes at most three ticks a wake", async () => {
    const r = await seatedTable();
    await r.send("/match/control", { token: r.ada, action: "start" });
    r.host.start();
    r.host.start();
    expect(r.clock.timers.map((h) => h.ms)).toEqual([25]);
    r.pass(3000);
    expect(r.info().tick).toBe(3);
    // a tab that slept: one late wake
    r.clock.t += 60_000;
    r.host.wake();
    expect(r.info().tick).toBe(6);
    r.host.stop();
    expect(r.clock.timers[0]!.on).toBe(false);
  });

  it("a load starts the clock's baseline again", async () => {
    const r = rig();
    r.host.start();
    r.clock.t = 50_000;
    r.host.load(tableFixture("hs-disconnected").snapshot);
    const at = r.info().tick;
    r.pass(1000);
    expect(r.info().tick).toBe(at + 1);
  });

  it("a link that is down is a fetch that fails, as in a browser, until the outage ends", async () => {
    const r = await seatedTable();
    r.host.outage(2000, 500);
    expect((await r.send("/match/info")).status).toBe(200);
    r.pass(600);
    await expect(r.host.fetch(`${PAGE_HOST_ORIGIN}/match/info`)).rejects.toThrow(new TypeError("Failed to fetch"));
    expect(r.host.info()).toBeNull();
    r.pass(2000);
    expect((await r.send("/match/info")).status).toBe(200);
  });

  it("the dev knobs: a seat held disconnected or connected, then left to its own calls", async () => {
    const r = await seatedTable();
    const connected = () => r.info().seats.find((s) => s.seat === 2)!.connected;
    expect(connected()).toBe(true);
    r.host.setConnected(2, false);
    await r.send("/match/call", { token: r.grace, request: { op: "frame", events_from: 0 } });
    expect(connected()).toBe(false);
    r.host.setConnected(2, true);
    r.pass(60_000);
    expect(connected()).toBe(true);
    r.host.setConnected(2, null);
    expect(connected()).toBe(false);
    expect(() => r.host.setConnected(9, true)).toThrow(/refused table_dev_set_connected/);
  });
});

/** A hosted fixture loaded as `?state=` loads it, on hand-turned clocks; the RemoteSim polls when told. */
async function hosted(name: string) {
  const clock = { t: 0 };
  const deps = {
    get: fixtureFetch,
    host: (e: ReturnType<typeof engine>) => new PageHost(e, { now: () => clock.t, setTimer: () => 0, clearTimer: () => {} }),
    remote: (stores: RemoteDeps["stores"], fetchFn: RemoteDeps["fetch"]): RemoteDeps => ({ fetch: fetchFn, now: () => clock.t, setTimer: () => 0, clearTimer: () => {}, hidden: () => false, stores }),
  };
  const h = await loadHosted(name, engine(), deps);
  if (h instanceof FixtureMissing) throw new Error(h.message);
  const { sim, host } = h;
  sim.start();
  await settle();
  await sim.poll();
  const pass = (ms: number) => {
    for (let left = ms; left > 0; left -= 25) {
      clock.t += Math.min(25, left);
      host.wake();
    }
  };
  const seats = () => sim.info.value!.seats.map((s) => `${s.seat}:${s.kind === "bot" ? `bot ${s.personality}` : (s.name ?? "open")}${s.host ? " host" : ""}${s.kind === "human" && s.claimed ? (s.connected ? " on" : " off") : ""}`);
  return { sim, host, pass, seats, note: h.note, frame: () => sim.frame(0) };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("hosted fixtures: a RemoteSim plays each through the in-page host", () => {
  it("a game fixture is refused as a hosted one, by name", async () => {
    const h = await loadHosted("sk-window", engine(), { get: fixtureFetch, host: (e) => new PageHost(e), remote: () => ({}) as RemoteDeps });
    expect(h).toBeInstanceOf(FixtureMissing);
    expect((h as FixtureMissing).message).toMatch(/saved game, not a hosted match table/);
  });

  it("hs-lobby-host: Ada hosts; Grace is in; seat 3 open; seat 4 a Standard bot; Ada starts the match", async () => {
    const h = await hosted("hs-lobby-host");
    expect(h.note).toMatch(/^Hosted fixture “hs-lobby-host”: the engine's match table, run in this page\. Ada hosts/);
    expect(h.sim.seat.value).toMatchObject({ seat: 1, name: "Ada", host: true });
    expect(h.sim.info.value!.state).toBe("lobby");
    expect(h.seats()).toEqual(["1:Ada host on", "2:Grace on", "3:open", "4:bot standard"]);
    expect(h.frame().you).toBe(1);
    expect(await h.sim.control("start")).toEqual({ ok: true });
    h.pass(2000);
    await h.sim.poll();
    expect(h.sim.info.value!.state).toBe("running");
    expect(h.frame().tick).toBe(2);
  });

  it("hs-lobby-guest: Grace waits; the clock is Ada's", async () => {
    const h = await hosted("hs-lobby-guest");
    expect(h.sim.seat.value).toMatchObject({ seat: 2, name: "Grace", host: false });
    expect(h.seats()).toEqual(["1:Ada host on", "2:Grace on", "3:open", "4:bot standard"]);
    expect((await h.sim.control("start")).ok).toBe(false);
    expect(h.frame().you).toBe(2);
  });

  it("hs-code: not joined; the table needs its code, and the code seats you in the open seat", async () => {
    const h = await hosted("hs-code");
    expect(h.sim.seat.value).toBeNull();
    expect(h.sim.info.value!.code_required).toBe(true);
    expect(await h.sim.join("Lin")).toMatchObject({ ok: false, code: "bad_code" });
    expect(await h.sim.join("Lin", "wrong")).toMatchObject({ ok: false, code: "bad_code" });
    expect(await h.sim.join("Lin", "c0ffee42")).toMatchObject({ ok: true, host: false });
    await h.sim.poll();
    expect(h.sim.seat.value!.name).toBe("Lin");
    expect(h.frame().players.find((p) => p.you)!.name).toBe("Lin");
  });

  it("hs-full: running; both human seats taken; joining is refused", async () => {
    const h = await hosted("hs-full");
    expect(h.sim.seat.value).toBeNull();
    expect(h.sim.info.value!.state).toBe("running");
    expect(h.sim.info.value!.seats.filter((s) => s.kind === "human").every((s) => s.claimed)).toBe(true);
    expect(await h.sim.join("Lin")).toMatchObject({ ok: false, code: "full" });
  });

  it("hs-paused: Grace sees the match Ada paused at tick 210; time passes and the tick holds; orders wait", async () => {
    const h = await hosted("hs-paused");
    expect(h.sim.info.value!.state).toBe("paused");
    expect(h.frame().tick).toBe(210);
    h.pass(5000);
    await h.sim.poll();
    expect(h.frame().tick).toBe(210);
    expect(h.sim.command({ type: "survey", target: 1 })).toMatchObject({ ok: false, code: "not_running", message: "Paused by Ada. Orders go when the clock runs again." });
  });

  it("hs-disconnected: Ada hosts a running match; Grace stays disconnected; the knob brings her back", async () => {
    const h = await hosted("hs-disconnected");
    expect(h.sim.info.value!.state).toBe("running");
    expect(h.seats()).toEqual(["1:Ada host on", "2:Grace off", "3:bot standard"]);
    h.pass(10_000);
    await h.sim.poll();
    expect(h.seats()[1]).toBe("2:Grace off");
    h.host.setConnected(2, true);
    await h.sim.poll();
    expect(h.seats()[1]).toBe("2:Grace on");
  });

  it("hs-lost: online; the link drops 1.5 s after load (lost after two misses), and returns 8 s later", async () => {
    const h = await hosted("hs-lost");
    expect(h.sim.link.value).toBe("online");
    h.pass(1600);
    await h.sim.poll();
    await h.sim.poll();
    expect(h.sim.link.value).toBe("lost");
    expect(h.sim.seat.value).toMatchObject({ seat: 1, name: "Ada" });
    h.pass(8000);
    await h.sim.poll();
    expect(h.sim.link.value).toBe("online");
  });

  it("hs-defeated: Grace is out at tick 720; the match runs on for the others", async () => {
    const h = await hosted("hs-defeated");
    const f = h.frame();
    expect(f.tick).toBe(720);
    expect(f.players.find((p) => p.you)).toMatchObject({ name: "Grace", defeated: true });
    expect(f.players.filter((p) => !p.defeated).length).toBeGreaterThanOrEqual(2);
    expect(h.sim.info.value!.state).toBe("running");
    h.pass(3000);
    await h.sim.poll();
    expect(h.frame().tick).toBe(723);
  });

  it("hs-result: finished at tick 739; Ada won by her model; Grace sees it", async () => {
    const h = await hosted("hs-result");
    const f = h.frame();
    expect(h.sim.info.value!.state).toBe("finished");
    expect(f.you).toBe(2);
    expect(f.match.outcome).toMatchObject({ path: "model", tick: 739, winner: "rival", winner_id: 1 });
    expect(f.players.find((p) => p.id === 1)!.name).toBe("Ada");
    expect(await h.sim.join("Lin")).toMatchObject({ ok: false, code: "finished" });
  });
});
