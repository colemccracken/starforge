/**
 * A fake match server for review and tests: protocol v1 at fetch level,
 * answered from a MockSim in the page. It mirrors `starforge-cli host`
 * (crates/starforge-api/src/host.rs, host/http.rs): the same endpoints,
 * statuses, refusal codes and sentences, the same seat and host rules.
 *
 * What differs, because it is a mock:
 * - One MockSim plays the page's seat (the viewer). The other human seats are
 *   names on the info and in the frames; the MockSim's bots play them
 *   underneath. Another seat's token is answered with the page seat's frame,
 *   and its commands are refused.
 * - The clock advances lazily, when a request arrives (at most MAX_TICKS per
 *   request, then it drops the debt as the server does after a slow tick).
 *   The server ticks on its own every 25 ms.
 * - The match finishes when the table has a winner, or when the viewer is
 *   out and every other human seat is out too (the server runs on with bots).
 * - Knobs script what a real server cannot be asked to do: seats claimed by
 *   name, connection states, an outage, the viewer's defeat, a finish.
 */
import type { Command, Frame, Outcome } from "../contract";
import { MockSim } from "../mock/mock";
import type { Fetch } from "./api";
import type { MatchInfo, SeatInfo } from "./protocol";
import type { SeatRecord } from "./seat";

export type BotPersonality = "easy" | "standard" | "aggressor";
/** One seat: played by a person, or a bot of this personality. */
export type SeatKind = "human" | BotPersonality;

export interface MockHostOptions {
  mode?: "skirmish" | "full";
  seed?: number;
  /** One entry per seat (two to four), people first as the server orders them. */
  seats: readonly SeatKind[];
  /** The join code the host was shown; null or absent when joining needs none. */
  code?: string | null;
  /** The seat the page plays. Absent: the first seat the page joins through `fetch` (else 1). */
  viewer?: number;
  /** Wall time in ms (default Date.now). */
  now?: () => number;
}

/** A human seat is connected while it has called within this long. */
export const CONNECTED_MS = 6000;
/** At most this many ticks per request; past that the clock drops its debt. */
export const MAX_TICKS = 8;
const BODY_LIMIT = 16 * 1024;

interface HostSeat {
  personality: BotPersonality | null;
  /** The name as joined (up to 32 characters); null while unclaimed. */
  name: string | null;
  token: string;
  lastSeen: number | null;
  /** Knob: a connection state that holds whatever the seat does; null follows its calls. */
  forced: boolean | null;
}

type Phase = MatchInfo["state"];
type Reply = { status: number; body: unknown };

class Refusal {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly message: string,
  ) {}
}

const bad = (message: string) => new Refusal(400, "bad_request", message);
const notRunning = (message: string) => new Refusal(409, "not_running", message);

/** The engine's name rule: control characters dropped, trimmed; one to 32 characters. */
function joinedName(raw: string): string | null {
  // eslint-disable-next-line no-control-regex
  const name = raw.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim();
  const n = [...name].length;
  return n === 0 || n > 32 ? null : name;
}

/** What frames show: the first 24 characters, trailing space trimmed. */
function displayName(name: string): string {
  return [...name].slice(0, 24).join("").trimEnd();
}

function newToken(): string {
  const bytes = new Uint8Array(32);
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** serde's refusal of a body that is not the struct (deny_unknown_fields), in its words where it matters. */
function fields(body: unknown, allowed: readonly string[], required: readonly string[]): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("invalid type: expected a JSON object");
  const o = body as Record<string, unknown>;
  for (const k of Object.keys(o)) {
    if (!allowed.includes(k)) throw bad(`unknown field \`${k}\`, expected one of ${allowed.map((a) => `\`${a}\``).join(", ")}`);
  }
  for (const k of required) if (!(k in o)) throw bad(`missing field \`${k}\``);
  return o;
}

function str(o: Record<string, unknown>, k: string, optional = false): string | undefined {
  const v = o[k];
  if (v === undefined || (optional && v === null)) return undefined;
  if (typeof v !== "string") throw bad(`invalid type for \`${k}\`: expected a string`);
  return v;
}

export class MockHost {
  readonly mode: "skirmish" | "full";
  readonly seed: number;
  private readonly seats: HostSeat[];
  private readonly code: string | null;
  private readonly now: () => number;
  private phase: Phase = "lobby";
  private speed = 1;
  private nextTick = 0;
  private pageSeat: number | null;
  private simulation: MockSim | null = null;
  private down: { from: number; until: number } | null = null;

  constructor(opts: MockHostOptions) {
    if (opts.seats.length < 2 || opts.seats.length > 4) throw new Error("A mock host has two to four seats.");
    if (!opts.seats.includes("human")) throw new Error("A mock host needs a human seat.");
    this.mode = opts.mode ?? "skirmish";
    this.seed = opts.seed ?? 482913;
    this.code = opts.code ?? null;
    this.now = opts.now ?? Date.now;
    this.pageSeat = opts.viewer ?? null;
    this.seats = opts.seats.map((k) => ({ personality: k === "human" ? null : k, name: null, token: newToken(), lastSeen: null, forced: null }));
  }

  // ---------------------------------------------------------------- the server

  /** The server, at fetch level: what HostApi talks to. Rejects like a browser while `offline`. */
  readonly fetch: Fetch = async (input, init) => {
    const now = this.now();
    if (this.down && now >= this.down.from && now < this.down.until) throw new TypeError("Failed to fetch");
    if (init?.signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
    const { status, body } = this.route(input, init, now);
    if (body === null) return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  };

  private route(input: string, init: RequestInit | undefined, now: number): Reply {
    try {
      const path = new URL(input, "http://mock.host").pathname;
      const method = (init?.method ?? "GET").toUpperCase();
      if (!["/match/info", "/match/join", "/match/control", "/match/call"].includes(path)) {
        throw new Refusal(404, "unsupported", "No such match endpoint or static file.");
      }
      if (method === "OPTIONS") return { status: 204, body: null };
      if (path === "/match/info" && method === "GET") {
        this.sync(now);
        return { status: 200, body: this.infoAt(now) };
      }
      if (method !== "POST" || path === "/match/info") throw new Refusal(405, "unsupported", "That HTTP method is unavailable here.");
      const type = new Headers(init?.headers).get("Content-Type") ?? "";
      if (type.split(";")[0]!.trim().toLowerCase() !== "application/json") throw new Refusal(415, "bad_request", "Send an application/json request.");
      const raw = typeof init?.body === "string" ? init.body : init?.body == null ? "" : String(init.body);
      if (raw.length > BODY_LIMIT) throw new Refusal(413, "bad_request", "The request body exceeds the 16 KiB limit or could not be read.");
      let body: unknown;
      try {
        body = JSON.parse(raw);
      } catch {
        throw bad("The request body is not JSON.");
      }
      this.sync(now);
      const reply = path === "/match/join" ? this.join(body, now) : path === "/match/control" ? this.control(body, now) : this.call(body, now);
      return { status: 200, body: reply };
    } catch (e) {
      if (e instanceof Refusal) return { status: e.status, body: { ok: false, code: e.code, message: e.message } };
      throw e;
    }
  }

  private authenticate(token: unknown, now: number): number {
    const i = typeof token === "string" ? this.seats.findIndex((s) => s.token === token && s.name !== null) : -1;
    if (i < 0) throw new Refusal(401, "unauthorized", "Join with a valid seat token.");
    this.seats[i]!.lastSeen = now;
    return i + 1;
  }

  private join(body: unknown, now: number): object {
    const o = fields(body, ["name", "code", "token"], ["name"]);
    const name = str(o, "name")!;
    const code = str(o, "code", true);
    const token = str(o, "token", true);
    const badCode = () => new Refusal(403, "bad_code", "The join code or reconnect token is incorrect.");
    let seat: number;
    if (token !== undefined) {
      try {
        seat = this.authenticate(token, now);
      } catch {
        throw badCode();
      }
    } else {
      if (this.code !== null && code !== this.code) throw badCode();
      seat = this.claimSeat(name, now);
      // the first seat a page takes is the one the MockSim plays
      if (this.pageSeat === null) this.bindPage(seat);
    }
    return { ok: true, token: this.seats[seat - 1]!.token, seat, host: seat === 1 };
  }

  /** The engine's claim: finished, then the name, then a free human seat. */
  private claimSeat(raw: string, now: number): number {
    if (this.phase === "finished") throw new Refusal(409, "finished", "This match has finished.");
    const name = joinedName(raw);
    if (name === null) throw new Refusal(400, "bad_name", "Choose a name between one and 32 characters.");
    const i = this.seats.findIndex((s) => s.personality === null && s.name === null);
    if (i < 0) throw new Refusal(409, "full", "All human seats are taken.");
    const s = this.seats[i]!;
    s.name = name;
    s.lastSeen = now;
    this.syncSeat(i + 1);
    return i + 1;
  }

  private control(body: unknown, now: number): object {
    const o = fields(body, ["token", "action", "speed"], ["token", "action"]);
    const token = str(o, "token")!;
    const action = str(o, "action")!;
    const speed = o.speed === undefined || o.speed === null ? undefined : o.speed;
    if (speed !== undefined && (typeof speed !== "number" || !Number.isInteger(speed) || speed < 0 || speed > 255)) throw bad("invalid value for `speed`: expected u8");
    if (this.authenticate(token, now) !== 1) throw new Refusal(403, "not_host", "Only the host seat can control the clock.");
    this.act(action, speed as number | undefined, now);
    return { ok: true, info: this.infoAt(now) };
  }

  /** start, pause, resume and speed, as the host; the clock restarts a slot from now. */
  private act(action: string, speed: number | undefined, now: number): void {
    const state = () => notRunning("That control is unavailable in the current match state.");
    switch (action) {
      case "start":
        if (this.phase !== "lobby") throw state();
        this.seats.forEach((s, i) => {
          if (s.personality === null && s.name === null) {
            s.personality = "standard";
            this.syncSeat(i + 1);
          }
        });
        this.phase = "running";
        break;
      case "pause":
        if (this.phase !== "running") throw state();
        this.phase = "paused";
        break;
      case "resume":
        if (this.phase !== "paused") throw state();
        this.phase = "running";
        break;
      case "speed":
        if (this.phase === "finished") throw state();
        if (speed !== 1 && speed !== 2 && speed !== 4) throw bad("Choose speed 1, 2 or 4.");
        this.speed = speed;
        break;
      default:
        throw new Refusal(400, "unsupported", "Unknown match control.");
    }
    this.nextTick = now + this.slot();
  }

  private call(body: unknown, now: number): object {
    const o = fields(body, ["token", "request"], ["token", "request"]);
    const seat = this.authenticate(o.token, now);
    const req = o.request as Record<string, unknown> | null;
    const op = req && typeof req === "object" ? req.op : undefined;
    if (typeof op !== "string") throw bad("Supply a match operation.");
    if (op !== "frame" && op !== "preview" && op !== "command") {
      throw new Refusal(400, "unsupported", "Hosted calls support frame, preview and command.");
    }
    const cmd = req!.command;
    if (cmd && typeof cmd === "object" && !Array.isArray(cmd) && ["seat", "player", "player_id", "you"].some((k) => k in cmd)) {
      throw bad("The token selects the issuing seat.");
    }
    // SeatCall: tagged by op, deny_unknown_fields
    fields(req, op === "frame" ? ["op", "events_from"] : ["op", "command"], op === "frame" ? ["events_from"] : ["command"]);
    if (op === "frame") {
      const from = req!.events_from;
      if (typeof from !== "number" || !Number.isInteger(from) || from < 0) throw bad("invalid value for `events_from`: expected usize");
      return { ok: true, frame: this.frameFor(from), info: this.infoAt(now) };
    }
    if (!cmd || typeof cmd !== "object" || Array.isArray(cmd)) throw bad("invalid type for `command`: expected a command object");
    if (op === "command" && this.phase !== "running") throw notRunning("Commands require a running match.");
    if (seat !== this.viewer) throw new Refusal(400, "not_available", "The mock host plays only the page's seat.");
    const sim = this.sim;
    if (op === "preview") {
      const r = sim.preview(cmd as Command);
      if (!r.ok) throw new Refusal(400, r.code, r.message);
      return { ok: true, preview: r.preview };
    }
    const r = sim.command(cmd as Command);
    if (!r.ok) throw new Refusal(400, r.code, r.message);
    this.checkFinished();
    return { ok: true };
  }

  // ------------------------------------------------------------- the clock

  private slot(): number {
    return 1000 / this.speed;
  }

  /** The server's clock, run lazily: the ticks due since the last request, at most MAX_TICKS, then drop the debt. */
  private sync(now: number): void {
    if (this.phase !== "running") return;
    for (let i = 0; i < MAX_TICKS; i++) {
      if (now < this.nextTick) return;
      this.sim.step(1);
      if (this.checkFinished()) return;
      this.nextTick += this.slot();
    }
    if (this.nextTick <= now) this.nextTick = now + this.slot();
  }

  /**
   * Finished when the table has a winner, or when the viewer is out and so
   * is every other human seat (the mock does not run a table of bots alone).
   */
  private checkFinished(): boolean {
    if (this.phase === "finished") return true;
    const sk = this.sim.debugState.sk;
    const o = sk?.outcome;
    if (!o) return false;
    const live = (sk!.bots ?? []).filter((b) => b.defeated_tick === null);
    const won = !(o.elimination && live.length >= 2);
    const humansOut = live.every((b) => this.seats[this.seatOf(b.id) - 1]!.personality !== null);
    if (!won && !humansOut) return false;
    this.phase = "finished";
    return true;
  }

  // ------------------------------------------------------- the sim and seats

  /** The seat the MockSim plays. */
  get viewer(): number {
    return this.pageSeat ?? 1;
  }

  /** The MockSim's player id for a seat: the page's seat is its player 1, so seat 1 and the page's seat swap. */
  mockOf(seat: number): number {
    const v = this.viewer;
    return seat === v ? 1 : seat === 1 ? v : seat;
  }

  seatOf(mockId: number): number {
    return this.mockOf(mockId);
  }

  /** The MockSim playing the page's seat (made on first use). */
  get sim(): MockSim {
    if (!this.simulation) this.build();
    return this.simulation!;
  }

  private build(): void {
    const rivals = this.seats.slice(1).map((_, i) => this.seats[this.seatOf(i + 2) - 1]!.personality ?? "standard");
    this.simulation = new MockSim(this.seed, this.mode, rivals);
    for (let s = 1; s <= this.seats.length; s++) this.syncSeat(s);
  }

  /** A seat's name and kind into the MockSim's frames. */
  private syncSeat(seat: number): void {
    if (!this.simulation) return;
    const s = this.seats[seat - 1]!;
    const id = this.mockOf(seat);
    this.simulation.setPlayerName(id, s.name !== null ? displayName(s.name) : `Sovereign ${seat}`);
    if (id !== 1) this.simulation.setHuman(id, s.personality === null);
  }

  /** The page plays `seat` from now; in the lobby (nothing has happened) the MockSim is made again around it. */
  private bindPage(seat: number): void {
    if (this.pageSeat === seat) return;
    if (this.simulation && this.phase !== "lobby") return;
    this.pageSeat = seat;
    if (this.simulation) this.build();
  }

  /** The page seat's frame, relabelled from the MockSim's ids to seat numbers. */
  private frameFor(eventsFrom: number): Frame {
    const f = this.sim.frame(eventsFrom);
    return this.viewer === 1 ? f : relabel(f, (id) => this.seatOf(id));
  }

  private infoAt(now: number): MatchInfo {
    const seats: SeatInfo[] = this.seats.map((s, i) => ({
      seat: i + 1,
      kind: s.personality === null ? "human" : "bot",
      personality: s.personality,
      name: s.name,
      claimed: s.name !== null || s.personality !== null,
      connected: s.forced ?? (s.lastSeen !== null && now - s.lastSeen < CONNECTED_MS),
      host: i === 0 && s.name !== null,
    }));
    return {
      protocol: 1,
      mode: this.mode,
      seed: this.seed,
      state: this.phase,
      speed: this.speed,
      tick: this.simulation?.debugState.tick ?? 0,
      code_required: this.code !== null,
      seats,
    };
  }

  // ------------------------------------------------------------------ knobs

  /** The match info as GET /match/info would answer now (advancing the clock as a request does). */
  info(): MatchInfo {
    const now = this.now();
    this.sync(now);
    return this.infoAt(now);
  }

  get state(): Phase {
    return this.phase;
  }

  /**
   * Claim the next free human seat by name, as a join would. `page`: this is
   * the page's seat (the one the MockSim plays; its connection follows its
   * calls). Otherwise a scripted seat, `connected` (default true) until set.
   */
  claim(name: string, opts: { page?: boolean; connected?: boolean } = {}): SeatRecord {
    const now = this.now();
    const seat = this.claimSeat(name, now);
    const s = this.seats[seat - 1]!;
    if (opts.page) {
      this.bindPage(seat);
      if (opts.connected !== undefined) s.forced = opts.connected;
    } else s.forced = opts.connected ?? true;
    return { token: s.token, seat, name: s.name!, host: seat === 1 };
  }

  /** Hold a seat connected or disconnected whatever it does; null lets it follow its calls again. */
  setConnected(seat: number, connected: boolean | null): void {
    const s = this.seats[seat - 1];
    if (s) s.forced = connected;
  }

  /** Every fetch rejects like a dropped network ("Failed to fetch") for `ms`, starting `after` ms from now. */
  offline(ms: number, after = 0): void {
    const from = this.now() + after;
    this.down = { from, until: from + ms };
  }

  start(): void {
    this.knob("start");
  }
  pause(): void {
    this.knob("pause");
  }
  resume(): void {
    this.knob("resume");
  }
  setSpeed(speed: 1 | 2 | 4): void {
    this.knob("speed", speed);
  }

  private knob(action: string, speed?: number): void {
    const now = this.now();
    this.sync(now);
    try {
      this.act(action, speed, now);
    } catch (e) {
      if (e instanceof Refusal) throw new Error(`${e.code}: ${e.message}`);
      throw e;
    }
  }

  /** Time already played: `ticks` straight away (a preset's history); the clock carries on from now. */
  advance(ticks: number): void {
    if (this.phase === "lobby" || this.phase === "finished") throw new Error("Advance a started match.");
    for (let i = 0; i < ticks; i++) {
      this.sim.step(1);
      if (this.checkFinished()) break;
    }
    this.nextTick = this.now() + this.slot();
  }

  /**
   * The page's seat is out (stage 10: the moment it holds no worlds): its
   * other worlds went to `captor` (by default the first other human seat)
   * long ago, and its homeworld, its last, falls to it now. With two or more
   * others left they play on and the match stays running.
   */
  defeatViewer(captor?: number): void {
    if (this.phase === "lobby" || this.phase === "finished") throw new Error("Defeat the viewer in a started match.");
    const sim = this.sim;
    const by = captor ?? this.seats.findIndex((s, i) => i + 1 !== this.viewer && s.personality === null) + 1;
    const taker = this.mockOf(by > 0 ? by : this.viewer === 1 ? 2 : 1);
    const home = sim.debugState.bodies.find((b) => b.home_of === 1)!;
    sim.debugStrip(1, home.id, taker);
    sim.debugForces(home.id, { ships: 0, troops: 0 });
    sim.debugContest(home.id, taker, "hold", { ships: 3, troops: 4 }, 1);
    sim.step(2);
    this.checkFinished();
    this.nextTick = this.now() + this.slot();
  }

  /** The table is decided: `winner` (a seat) wins by `path`. */
  finishTable(winner: number, path: Outcome["path"] = "model"): void {
    if (this.phase === "lobby") throw new Error("Finish a started match.");
    this.sim.debugOutcome(this.mockOf(winner), path);
    this.checkFinished();
  }
}

/** A frame with every player id read through `seat` (the MockSim's ids to the table's seats). */
export function relabel(f: Frame, seat: (id: number) => number): Frame {
  const id = (x: number | null): number | null => (x === null ? null : seat(x));
  const players = f.players.map((p) => ({ ...p, id: seat(p.id) })).sort((a, b) => a.id - b.id);
  let colour = 1;
  for (const p of players) p.colour = p.you ? 0 : colour++;
  const o = f.match.outcome;
  return {
    ...f,
    you: seat(f.you),
    players,
    rival: f.rival ? { ...f.rival, id: seat(f.rival.id) } : null,
    match: {
      ...f.match,
      outcome: o ? { ...o, winner_id: seat(o.winner_id), worlds: o.worlds.map((w) => ({ ...w, id: seat(w.id) })).sort((a, b) => a.id - b.id) } : null,
    },
    bodies: f.bodies.map((b) => ({
      ...b,
      owner_id: id(b.owner_id),
      contest: b.contest
        ? {
            ...b.contest,
            attacker_id: seat(b.contest.attacker_id),
            engagement: b.contest.engagement
              ? {
                  ...b.contest.engagement,
                  attacker: { ...b.contest.engagement.attacker, id: seat(b.contest.engagement.attacker.id) },
                  defender: { ...b.contest.engagement.defender, id: seat(b.contest.engagement.defender.id) },
                }
              : null,
          }
        : null,
      last_salvo: b.last_salvo ? { ...b.last_salvo, by_id: seat(b.last_salvo.by_id) } : null,
    })),
    transits: f.transits.map((t) => ({ ...t, owner_id: seat(t.owner_id) })),
    events: f.events.map((e) => ({ ...e, actor_id: id(e.actor_id), target_id: id(e.target_id) })),
  };
}
