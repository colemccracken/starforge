import { describe, expect, it } from "vitest";
import type { Frame } from "../contract";
import { HostApi, HostUnreachable } from "./api";
import { CONNECTED_MS, MAX_TICKS, MockHost, type MockHostOptions } from "./mockHost";
import { HOSTED_CODE, HOSTED_PRESETS, hostedPreset } from "./presets";
import type { MatchInfo } from "./protocol";
import { RemoteSim, MOCK_HOST_ORIGIN, type RemoteDeps } from "./remote";
import { memoryStores } from "./seat";

const ORIGIN = "http://mock.host";
const JSON_TYPE = { "Content-Type": "application/json" };

/** A MockHost on a hand-turned clock. */
function rig(opts: Partial<MockHostOptions> = {}) {
  let t = 0;
  const host = new MockHost({ seats: ["human", "human", "easy"], seed: 482913, now: () => t, ...opts });
  const send = async (path: string, body?: unknown, init: RequestInit = {}) => {
    const res = await host.fetch(ORIGIN + path, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : JSON_TYPE,
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      ...init,
    });
    const text = await res.text();
    return { status: res.status, body: text ? (JSON.parse(text) as Record<string, any>) : null, res };
  };
  const join = (name: string, extra: Record<string, unknown> = {}) => send("/match/join", { name, ...extra });
  const control = (token: string, action: string, speed?: number) => send("/match/control", speed === undefined ? { token, action } : { token, action, speed });
  const call = (token: string, request: unknown) => send("/match/call", { token, request });
  const frame = async (token: string, from = 0) => {
    const r = await call(token, { op: "frame", events_from: from });
    expect(r.status).toBe(200);
    return r.body as { ok: true; frame: Frame; info: MatchInfo };
  };
  const info = async () => (await send("/match/info")).body as MatchInfo;
  return { host, send, join, control, call, frame, info, at: (ms: number) => (t = ms), get now() { return t; } };
}

const refusal = (status: number, code: string, message?: string) => ({ status, body: message === undefined ? { ok: false, code, message: expect.any(String) } : { ok: false, code, message } });
const pick = (r: { status: number; body: unknown }) => ({ status: r.status, body: r.body });

describe("MockHost: joining", () => {
  it("the first person is the host at seat 1, the next takes seat 2, and a full table refuses", async () => {
    const r = rig();
    const ada = await r.join("Ada");
    expect(ada.status).toBe(200);
    expect(ada.body).toEqual({ ok: true, token: expect.stringMatching(/^[0-9a-f]{64}$/), seat: 1, host: true });
    const grace = await r.join("Grace");
    expect(grace.body).toMatchObject({ ok: true, seat: 2, host: false });
    expect(grace.body!.token).not.toBe(ada.body!.token);
    expect(pick(await r.join("Lin"))).toEqual(refusal(409, "full", "All human seats are taken."));
    const info = await r.info();
    expect(info).toMatchObject({ protocol: 1, mode: "skirmish", seed: 482913, state: "lobby", speed: 1, tick: 0, code_required: false });
    expect(info.seats).toEqual([
      { seat: 1, kind: "human", personality: null, name: "Ada", claimed: true, connected: true, host: true },
      { seat: 2, kind: "human", personality: null, name: "Grace", claimed: true, connected: true, host: false },
      { seat: 3, kind: "bot", personality: "easy", name: null, claimed: true, connected: false, host: false },
    ]);
  });

  it("names: control characters dropped and trimmed, one to 32 characters; frames show the first 24", async () => {
    const r = rig();
    expect(pick(await r.join("   "))).toEqual(refusal(400, "bad_name", "Choose a name between one and 32 characters."));
    expect(pick(await r.join("x".repeat(33)))).toEqual(refusal(400, "bad_name"));
    const long = "Augusta Ada King Lovelace, Countess"; // 35: too long
    expect((await r.join(long)).status).toBe(400);
    const ada = await r.join("  \u0007Augusta Ada King, Countess of L ");
    expect(ada.status).toBe(200);
    expect((await r.info()).seats[0]!.name).toBe("Augusta Ada King, Countess of L");
    const f = (await r.frame(ada.body!.token)).frame;
    expect(f.players[0]!.name).toBe("Augusta Ada King, Counte");
  });

  it("a token re-attaches to its seat, also once running and full; an unknown token is a bad code", async () => {
    const r = rig();
    const ada = (await r.join("Ada")).body!;
    const grace = (await r.join("Grace")).body!;
    expect((await r.join("anything", { token: grace.token })).body).toEqual({ ok: true, token: grace.token, seat: 2, host: false });
    expect(pick(await r.join("Grace", { token: "nope" }))).toEqual(refusal(403, "bad_code", "The join code or reconnect token is incorrect."));
    await r.control(ada.token, "start");
    expect((await r.join("Ada", { token: ada.token })).body).toEqual({ ok: true, token: ada.token, seat: 1, host: true });
  });

  it("the join code: refused without it or wrong, taken when right; a token needs no code", async () => {
    const r = rig({ code: "c0ffee42" });
    expect((await r.info()).code_required).toBe(true);
    expect(pick(await r.join("Ada"))).toEqual(refusal(403, "bad_code"));
    expect(pick(await r.join("Ada", { code: "deadbeef" }))).toEqual(refusal(403, "bad_code"));
    const ada = await r.join("Ada", { code: "c0ffee42" });
    expect(ada.body).toMatchObject({ ok: true, seat: 1, host: true });
    expect((await r.join("Ada", { token: ada.body!.token })).body).toMatchObject({ ok: true, seat: 1 });
  });

  it("a finished match refuses to seat anyone (before looking at the name)", async () => {
    const r = rig();
    const ada = (await r.join("Ada")).body!;
    await r.control(ada.token, "start");
    r.host.finishTable(1);
    expect(pick(await r.join("Grace"))).toEqual(refusal(409, "finished", "This match has finished."));
    expect(pick(await r.join(""))).toEqual(refusal(409, "finished"));
    // its own token still re-attaches, to see the result
    expect((await r.join("Ada", { token: ada.token })).body).toMatchObject({ ok: true, seat: 1 });
  });
});

describe("MockHost: control", () => {
  it("only the host controls the clock; a bad token is unauthorized", async () => {
    const r = rig();
    await r.join("Ada");
    const grace = (await r.join("Grace")).body!;
    expect(pick(await r.control(grace.token, "start"))).toEqual(refusal(403, "not_host", "Only the host seat can control the clock."));
    expect(pick(await r.control("nope", "start"))).toEqual(refusal(401, "unauthorized", "Join with a valid seat token."));
  });

  it("start, pause, resume and speed, each in its states; unknown actions and speeds refused", async () => {
    const r = rig({ seats: ["human", "human", "human", "easy"] });
    const ada = (await r.join("Ada")).body!;
    const state = refusal(409, "not_running", "That control is unavailable in the current match state.");
    expect(pick(await r.control(ada.token, "pause"))).toEqual(state);
    expect(pick(await r.control(ada.token, "resume"))).toEqual(state);
    // speed is the host's in the lobby too (the engine allows it in every state but finished)
    expect((await r.control(ada.token, "speed", 2)).body).toMatchObject({ ok: true, info: { speed: 2, state: "lobby" } });
    expect(pick(await r.control(ada.token, "speed", 3))).toEqual(refusal(400, "bad_request", "Choose speed 1, 2 or 4."));
    expect(pick(await r.control(ada.token, "speed"))).toEqual(refusal(400, "bad_request", "Choose speed 1, 2 or 4."));
    expect(pick(await r.control(ada.token, "rewind"))).toEqual(refusal(400, "unsupported", "Unknown match control."));
    const started = await r.control(ada.token, "start");
    expect(started.status).toBe(200);
    // the open human seats went to standard bots
    expect(started.body!.info.state).toBe("running");
    expect(started.body!.info.seats.map((s: { kind: string; personality: string | null; claimed: boolean }) => [s.kind, s.personality, s.claimed])).toEqual([
      ["human", null, true],
      ["bot", "standard", true],
      ["bot", "standard", true],
      ["bot", "easy", true],
    ]);
    expect(pick(await r.join("Grace"))).toEqual(refusal(409, "full"));
    expect(pick(await r.control(ada.token, "start"))).toEqual(state);
    expect(pick(await r.control(ada.token, "resume"))).toEqual(state);
    expect((await r.control(ada.token, "pause")).body!.info.state).toBe("paused");
    expect((await r.control(ada.token, "resume")).body!.info.state).toBe("running");
    r.host.finishTable(1);
    expect(pick(await r.control(ada.token, "speed", 4))).toEqual(state);
  });
});

describe("MockHost: call", () => {
  it("frame, preview and command, with the engine's refusals", async () => {
    const r = rig();
    const ada = (await r.join("Ada")).body!;
    expect(pick(await r.call("nope", { op: "frame", events_from: 0 }))).toEqual(refusal(401, "unauthorized", "Join with a valid seat token."));
    expect(pick(await r.call(ada.token, {}))).toEqual(refusal(400, "bad_request", "Supply a match operation."));
    expect(pick(await r.call(ada.token, { op: "save" }))).toEqual(refusal(400, "unsupported", "Hosted calls support frame, preview and command."));
    expect(pick(await r.call(ada.token, { op: "command", command: { type: "start_training", seat: 2 } }))).toEqual(refusal(400, "bad_request", "The token selects the issuing seat."));
    expect(pick(await r.call(ada.token, { op: "frame", events_from: 0, extra: 1 }))).toEqual(refusal(400, "bad_request"));
    expect(pick(await r.call(ada.token, { op: "frame" }))).toEqual(refusal(400, "bad_request"));
    expect(pick(await r.call(ada.token, { op: "command", command: { type: "start_training" } }))).toEqual(refusal(409, "not_running", "Commands require a running match."));

    // a frame carries the info, as GET /match/info has it
    const f = await r.frame(ada.token);
    expect(f.ok).toBe(true);
    expect(f.info).toEqual(await r.info());

    await r.control(ada.token, "start");
    const target = f.frame.bodies.find((b) => b.owner_id === null && !b.is_home)!;
    const preview = await r.call(ada.token, { op: "preview", command: { type: "survey", target: target.id } });
    expect(preview.status).toBe(200);
    expect(preview.body).toEqual({ ok: true, preview: expect.any(Object) });
    expect((await r.call(ada.token, { op: "command", command: { type: "survey", target: target.id } })).body).toEqual({ ok: true });
    expect((await r.frame(ada.token)).frame.transits.some((t) => t.destination === target.id && t.owner_id === 1)).toBe(true);
    // the sim's own refusal, as a 400 with its code
    const no = await r.call(ada.token, { op: "command", command: { type: "upgrade", body: 99999, infra: "mining_site" } });
    expect(no.status).toBe(400);
    expect(no.body).toMatchObject({ ok: false, code: expect.any(String), message: expect.any(String) });
  });

  it("HTTP: paths, methods, content type and size, like the server", async () => {
    const r = rig();
    const ok = await r.send("/match/info");
    expect(ok.res.headers.get("Content-Type")).toBe("application/json");
    expect(ok.res.headers.get("Cache-Control")).toBe("no-store");
    expect(pick(await r.send("/match/nope"))).toEqual(refusal(404, "unsupported", "No such match endpoint or static file."));
    expect(pick(await r.send("/"))).toEqual(refusal(404, "unsupported"));
    expect((await r.send("/match/join", undefined, { method: "OPTIONS" })).status).toBe(204);
    expect(pick(await r.send("/match/join"))).toEqual(refusal(405, "unsupported", "That HTTP method is unavailable here."));
    expect(pick(await r.send("/match/info", {}))).toEqual(refusal(405, "unsupported"));
    expect(pick(await r.send("/match/join", { name: "Ada" }, { headers: { "Content-Type": "text/plain" } }))).toEqual(refusal(415, "bad_request", "Send an application/json request."));
    expect(pick(await r.send("/match/join", { name: "x".repeat(17 * 1024) }))).toEqual(refusal(413, "bad_request", "The request body exceeds the 16 KiB limit or could not be read."));
    expect(pick(await r.send("/match/join", "{not json"))).toEqual(refusal(400, "bad_request"));
    expect(pick(await r.send("/match/join", { name: "Ada", seat: 2 }))).toEqual(refusal(400, "bad_request"));
    expect(pick(await r.send("/match/join", {}))).toEqual(refusal(400, "bad_request"));
    // a charset parameter is still JSON
    expect((await r.send("/match/join", { name: "Ada" }, { headers: { "Content-Type": "application/json; charset=utf-8" } })).status).toBe(200);
  });

  it("HostApi reads its answers and refusals", async () => {
    const r = rig();
    const api = new HostApi(ORIGIN, r.host.fetch);
    expect((await api.info()).state).toBe("lobby");
    const ada = await api.join({ name: "Ada" });
    expect(ada).toMatchObject({ ok: true, seat: 1, host: true });
    if (!ada.ok) throw new Error("not seated");
    expect(await api.control({ token: ada.token, action: "speed", speed: 5 })).toMatchObject({ ok: false, code: "bad_request" });
    expect(await api.control({ token: ada.token, action: "start" })).toMatchObject({ ok: true, info: { state: "running" } });
    expect(await api.call(ada.token, { op: "frame", events_from: 0 })).toMatchObject({ ok: true, frame: { you: 1 }, info: { state: "running" } });
  });
});

describe("MockHost: the clock", () => {
  it("advances lazily from the injected wall clock, one tick a slot, at most MAX_TICKS a request", async () => {
    const r = rig();
    const ada = (await r.join("Ada")).body!;
    r.at(60_000);
    expect((await r.info()).tick).toBe(0); // the lobby does not run
    await r.control(ada.token, "start"); // the first tick is a slot from now
    r.at(60_999);
    expect((await r.info()).tick).toBe(0);
    r.at(61_000);
    expect((await r.info()).tick).toBe(1);
    r.at(63_500);
    expect((await r.frame(ada.token)).frame.tick).toBe(3);
    // a long gap: MAX_TICKS, then the clock drops the debt and restarts a slot from now
    r.at(123_500);
    expect((await r.info()).tick).toBe(3 + MAX_TICKS);
    r.at(124_000);
    expect((await r.info()).tick).toBe(3 + MAX_TICKS);
    r.at(124_500);
    expect((await r.info()).tick).toBe(4 + MAX_TICKS);
  });

  it("speed sets the slot; a pause holds the tick; resume restarts a slot from then", async () => {
    const r = rig();
    const ada = (await r.join("Ada")).body!;
    await r.control(ada.token, "start");
    await r.control(ada.token, "speed", 4);
    r.at(1000);
    const at4 = await r.info();
    expect([at4.tick, at4.speed]).toEqual([4, 4]);
    await r.control(ada.token, "pause");
    r.at(30_000);
    expect(await r.info()).toMatchObject({ tick: 4, state: "paused" });
    await r.control(ada.token, "resume");
    r.at(30_249);
    expect((await r.info()).tick).toBe(4);
    r.at(30_250);
    expect((await r.info()).tick).toBe(5);
    // the knobs do the same
    r.host.setSpeed(1);
    r.at(31_250);
    expect(r.host.info().tick).toBe(6);
  });

  it("a seat is connected while it has called within 6 s; scripted seats hold what they are set to", async () => {
    const r = rig();
    const ada = (await r.join("Ada")).body!;
    r.host.claim("Grace");
    r.at(CONNECTED_MS - 1);
    expect((await r.info()).seats.map((s) => s.connected)).toEqual([true, true, false]);
    r.at(CONNECTED_MS);
    expect((await r.info()).seats[0]!.connected).toBe(false);
    await r.frame(ada.token);
    expect((await r.info()).seats[0]!.connected).toBe(true);
    r.host.setConnected(2, false);
    r.at(CONNECTED_MS * 10);
    expect((await r.info()).seats.map((s) => s.connected)).toEqual([false, false, false]);
    r.host.setConnected(1, true);
    expect((await r.info()).seats[0]!.connected).toBe(true);
  });
});

describe("MockHost: frames", () => {
  it("the page's seat sees its own frame, by seat number, with the people's names", async () => {
    const r = rig({ seats: ["human", "human", "standard"] });
    r.host.claim("Ada");
    const grace = (await r.join("Grace")).body!;
    expect(grace).toMatchObject({ seat: 2, host: false });
    expect(r.host.viewer).toBe(2);
    r.host.start();
    r.at(5000);
    const f = (await r.frame(grace.token)).frame;
    expect(f.you).toBe(2);
    expect(f.players.map((p) => [p.id, p.name, p.personality, p.you, p.colour])).toEqual([
      [1, "Ada", null, false, 1],
      [2, "Grace", null, true, 0],
      [3, "Sovereign 3", "standard", false, 2],
    ]);
    expect(f.rival).toMatchObject({ id: 1, name: "Ada", personality: null });
    // every world's owner is a seat; Grace's home is hers
    const mine = f.players.find((p) => p.you)!;
    expect(f.bodies.find((b) => b.id === mine.home)!.owner_id).toBe(2);
    expect(f.bodies.every((b) => b.owner_id === null || [1, 2, 3].includes(b.owner_id))).toBe(true);
    // the info agrees on who is where
    expect((await r.info()).seats.map((s) => s.name)).toEqual(["Ada", "Grace", null]);
  });

  it("sentences name the people; a defeat names the captor by seat", async () => {
    const r = rig({ seats: ["human", "human", "standard"] });
    r.host.claim("Ada");
    const seat = r.host.claim("Grace", { page: true });
    r.host.start();
    r.host.advance(30);
    const from = (await r.frame(seat.token)).frame.next_event_index;
    r.host.defeatViewer(1);
    const f = (await r.frame(seat.token, from)).frame;
    const defeated = f.events.find((e) => e.kind === "player_defeated")!;
    expect([defeated.text, defeated.actor_id, defeated.target_id]).toEqual(["Grace was defeated.", 2, 1]);
    // Ada and the bot play on: no victory yet, and the match runs
    expect(f.events.some((e) => e.kind === "match_lost" || e.kind === "match_won")).toBe(false);
    expect(f.match.outcome).toMatchObject({ winner: "rival", path: "conquest" });
    expect(f.match.outcome!.worlds.find((w) => w.id === 2)!.worlds).toBe(0);
    expect(f.players.find((p) => p.id === 2)!.defeated).toBe(true);
    expect(r.host.state).toBe("running");
    const tick = f.tick;
    r.at(r.now + 3000);
    expect((await r.info()).tick).toBe(tick + 3);
  });

  it("the event cursor: a frame carries the events from events_from on", async () => {
    const r = rig({ seats: ["human", "human", "standard"] });
    const ada = r.host.claim("Ada", { page: true });
    r.host.claim("Grace");
    r.host.start();
    const target = r.host.sim.frame(0).bodies.find((b) => b.owner_id === null && !b.is_home)!;
    expect((await r.call(ada.token, { op: "command", command: { type: "survey", target: target.id } })).body).toEqual({ ok: true });
    r.host.advance(400);
    const all = (await r.frame(ada.token, 0)).frame;
    expect(all.events.length).toBeGreaterThan(2);
    expect(all.events.map((e) => e.index)).toEqual(all.events.map((_, i) => i));
    const next = all.next_event_index;
    const mid = Math.floor(next / 2);
    expect((await r.frame(ada.token, mid)).frame.events.map((e) => e.index)).toEqual(all.events.slice(mid).map((e) => e.index));
    expect((await r.frame(ada.token, next)).frame.events).toEqual([]);
    r.host.advance(120);
    const later = (await r.frame(ada.token, next)).frame;
    expect(later.events.every((e) => e.index >= next)).toBe(true);
  });

  it("finished: the table has a winner, or the viewer is out and so is every other person", async () => {
    // a winner
    const a = rig({ seats: ["human", "human", "standard"] });
    const ada = a.host.claim("Ada", { page: true });
    a.host.claim("Grace");
    a.host.start();
    a.host.finishTable(2, "model");
    const info = await a.info();
    expect(info.state).toBe("finished");
    const tick = info.tick;
    a.at(10_000);
    expect((await a.info()).tick).toBe(tick);
    expect(pick(await a.call(ada.token, { op: "command", command: { type: "start_training" } }))).toEqual(refusal(409, "not_running"));
    expect((await a.frame(ada.token)).frame.match.outcome).toMatchObject({ winner: "rival", winner_id: 2, path: "model" });

    // the people are out, two bots play on: the mock ends it there (the server would run on)
    const b = rig({ seats: ["human", "human", "standard", "standard"] });
    b.host.claim("Ada");
    b.host.claim("Grace", { page: true });
    b.host.start();
    b.host.defeatViewer(1);
    expect(b.host.state).toBe("running");
    b.host.sim.debugDefeat(b.host.mockOf(1));
    b.at(1000);
    expect((await b.info()).state).toBe("finished");
  });
});

describe("MockHost: offline", () => {
  it("fetch rejects like a dropped network for the window, then answers again", async () => {
    const r = rig();
    r.host.offline(8000, 1500);
    const api = new HostApi(ORIGIN, r.host.fetch);
    r.at(1499);
    expect((await api.info()).state).toBe("lobby");
    r.at(1500);
    await expect(r.host.fetch(ORIGIN + "/match/info")).rejects.toThrow(new TypeError("Failed to fetch"));
    r.at(9499);
    await expect(api.info()).rejects.toBeInstanceOf(HostUnreachable);
    r.at(9500);
    expect((await api.info()).state).toBe("lobby");
  });
});

describe("hosted presets", () => {
  const T0 = 1_000_000;
  const at = () => {
    let t = T0;
    return { now: () => t, set: (ms: number) => (t = ms) };
  };
  const seats = (i: MatchInfo) => i.seats.map((s) => [s.seat, s.kind, s.name, s.connected, s.host]);
  const frameOf = async (p: ReturnType<typeof hostedPreset>) => {
    const res = await p.host.fetch(ORIGIN + "/match/call", { method: "POST", headers: JSON_TYPE, body: JSON.stringify({ token: p.seat!.token, request: { op: "frame", events_from: 0 } }) });
    expect(res.status).toBe(200);
    return ((await res.json()) as { frame: Frame }).frame;
  };

  it("lists nine, each builds, and the origin is the mock's", () => {
    expect(HOSTED_PRESETS.map((p) => p.name)).toEqual(["hs-lobby-host", "hs-lobby-guest", "hs-code", "hs-full", "hs-paused", "hs-disconnected", "hs-lost", "hs-defeated", "hs-result"]);
    for (const p of HOSTED_PRESETS) {
      const h = hostedPreset(p.name, at().now);
      expect(h.origin).toBe(MOCK_HOST_ORIGIN);
      expect(h.host.mode).toBe("skirmish");
      expect([3, 4]).toContain(h.host.info().seats.length);
      expect(p.label && p.note).toBeTruthy();
    }
    expect(() => hostedPreset("hs-nope")).toThrow(/hs-nope/);
  });

  it("hs-lobby-host: Ada hosts; Grace is in; seat 3 open; seat 4 a standard bot", async () => {
    const p = hostedPreset("hs-lobby-host", at().now);
    expect(p.seat).toMatchObject({ seat: 1, name: "Ada", host: true });
    const i = p.host.info();
    expect(i.state).toBe("lobby");
    expect(seats(i)).toEqual([
      [1, "human", "Ada", true, true],
      [2, "human", "Grace", true, false],
      [3, "human", null, false, false],
      [4, "bot", null, false, false],
    ]);
    expect(i.seats[3]!.personality).toBe("standard");
    expect((await frameOf(p)).you).toBe(1);
  });

  it("hs-lobby-guest: Grace at seat 2; Ada hosts, connected", async () => {
    const p = hostedPreset("hs-lobby-guest", at().now);
    expect(p.seat).toMatchObject({ seat: 2, name: "Grace", host: false });
    const i = p.host.info();
    expect(i.state).toBe("lobby");
    expect(seats(i).slice(0, 2)).toEqual([
      [1, "human", "Ada", true, true],
      [2, "human", "Grace", true, false],
    ]);
    const f = await frameOf(p);
    expect([f.you, f.players.find((x) => x.id === 1)!.name]).toEqual([2, "Ada"]);
  });

  it("hs-code: not joined; a code is required; Ada is in; the code seats you", async () => {
    const p = hostedPreset("hs-code", at().now);
    expect(p.seat).toBeNull();
    const i = p.host.info();
    expect([i.state, i.code_required]).toEqual(["lobby", true]);
    expect(seats(i)[0]).toEqual([1, "human", "Ada", true, true]);
    const api = new HostApi(ORIGIN, p.host.fetch);
    expect(await api.join({ name: "Grace" })).toMatchObject({ ok: false, code: "bad_code" });
    expect(await api.join({ name: "Grace", code: HOSTED_CODE })).toMatchObject({ ok: true, seat: 2, host: false });
    expect(p.host.viewer).toBe(2);
  });

  it("hs-full: running, every human seat taken, not joined", async () => {
    const p = hostedPreset("hs-full", at().now);
    expect(p.seat).toBeNull();
    const i = p.host.info();
    expect(i.state).toBe("running");
    expect(i.seats.filter((s) => s.kind === "human").every((s) => s.claimed && s.name)).toBe(true);
    expect(await new HostApi(ORIGIN, p.host.fetch).join({ name: "Lin" })).toMatchObject({ ok: false, code: "full" });
  });

  it("hs-paused: Grace, a guest, three to four minutes in, paused by Ada", async () => {
    const clock = at();
    const p = hostedPreset("hs-paused", clock.now);
    expect(p.seat).toMatchObject({ seat: 2, name: "Grace", host: false });
    const i = p.host.info();
    expect(i.state).toBe("paused");
    expect(i.tick).toBeGreaterThanOrEqual(180);
    expect(i.tick).toBeLessThanOrEqual(240);
    expect(i.seats.find((s) => s.host)!.name).toBe("Ada");
    clock.set(T0 + 60_000);
    expect(p.host.info().tick).toBe(i.tick);
    expect((await frameOf(p)).you).toBe(2);
  });

  it("hs-disconnected: Ada hosts, running; Grace stays disconnected", async () => {
    const clock = at();
    const p = hostedPreset("hs-disconnected", clock.now);
    expect(p.seat).toMatchObject({ seat: 1, name: "Ada", host: true });
    expect(p.host.info().state).toBe("running");
    expect(seats(p.host.info()).slice(0, 2)).toEqual([
      [1, "human", "Ada", true, true],
      [2, "human", "Grace", false, false],
    ]);
    clock.set(T0 + 20_000);
    await frameOf(p);
    expect(seats(p.host.info()).slice(0, 2)).toEqual([
      [1, "human", "Ada", true, true],
      [2, "human", "Grace", false, false],
    ]);
  });

  it("hs-lost: running; the host stops answering 1.5 s after load, for 8 s", async () => {
    const clock = at();
    const p = hostedPreset("hs-lost", clock.now);
    expect(p.seat).toMatchObject({ seat: 1, name: "Ada" });
    expect(p.host.info().state).toBe("running");
    clock.set(T0 + 1000);
    expect((await frameOf(p)).you).toBe(1);
    clock.set(T0 + 1500);
    await expect(p.host.fetch(ORIGIN + "/match/info")).rejects.toBeInstanceOf(TypeError);
    clock.set(T0 + 9499);
    await expect(p.host.fetch(ORIGIN + "/match/info")).rejects.toBeInstanceOf(TypeError);
    clock.set(T0 + 9500);
    expect((await p.host.fetch(ORIGIN + "/match/info")).status).toBe(200);
  });

  it("hs-defeated: Grace is out; Ada and a bot play on; running", async () => {
    const clock = at();
    const p = hostedPreset("hs-defeated", clock.now);
    expect(p.seat).toMatchObject({ seat: 2, name: "Grace", host: false });
    const f = await frameOf(p);
    expect(f.match.outcome).not.toBeNull();
    expect(f.players.map((x) => [x.id, x.name, x.defeated])).toEqual([
      [1, "Ada", false],
      [2, "Grace", true],
      [3, "Sovereign 3", false],
    ]);
    expect(f.events.find((e) => e.kind === "player_defeated")).toMatchObject({ actor_id: 2, target_id: 1 });
    const i = p.host.info();
    expect(i.state).toBe("running");
    clock.set(T0 + 4000);
    expect(p.host.info().tick).toBe(i.tick + 4);
  });

  it("hs-result: finished; Ada won against Grace and a bot; you are Grace", async () => {
    const p = hostedPreset("hs-result", at().now);
    expect(p.seat).toMatchObject({ seat: 2, name: "Grace", host: false });
    const i = p.host.info();
    expect(i.state).toBe("finished");
    expect(i.seats.map((s) => [s.kind, s.name])).toEqual([
      ["human", "Ada"],
      ["human", "Grace"],
      ["bot", null],
    ]);
    const f = await frameOf(p);
    expect(f.match.outcome).toMatchObject({ winner: "rival", winner_id: 1 });
    expect(f.players.find((x) => x.id === f.match.outcome!.winner_id)!.name).toBe("Ada");
  });

  it("a RemoteSim plays a preset through the mock's fetch", async () => {
    const p = hostedPreset("hs-lobby-guest", at().now);
    const timers: (() => void)[] = [];
    const deps: RemoteDeps = {
      fetch: p.host.fetch,
      now: () => 0,
      setTimer: (fn) => timers.push(fn),
      clearTimer: () => {},
      hidden: () => false,
      stores: memoryStores(p.origin, p.seat),
    };
    const sim = new RemoteSim(p.origin, deps);
    sim.start();
    await new Promise((res) => setTimeout(res, 0));
    await sim.poll();
    expect(sim.seat.value).toMatchObject({ seat: 2, name: "Grace", host: false });
    expect(sim.info.value?.state).toBe("lobby");
    expect(sim.hasFrame).toBe(true);
    expect(sim.frame(0).you).toBe(2);
    sim.stop();
  });
});
