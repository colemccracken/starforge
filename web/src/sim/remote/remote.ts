/**
 * RemoteSim: the third SimClient, for a match hosted by another process.
 *
 * The page does not own this session. The server advances it in real time,
 * owns the speed and the pause, and keeps no save for the page. The client
 * polls for its seat's frame and sends orders. The UI still reads frames
 * synchronously, so this client keeps the newest frame and the events not yet
 * read, and tells its listener when something new arrived.
 *
 * - Frames. About four polls a second while the tab is visible and the match
 *   is on (`events_from` is the client's own cursor), one a second in the
 *   lobby or a hidden tab. Failures back off from half a second to five, and
 *   the link is "lost" from the second failure in a row until a poll
 *   succeeds. The seat is never given up for a failure: only the server
 *   saying it no longer knows the token (401, a restart) unseats it.
 * - Orders go at once. `command` answers "sent" straight away, because the
 *   UI is synchronous. A refusal comes back through `refusal` (a toast),
 *   and the next poll comes sooner. An order the server would refuse for a
 *   stopped clock is refused here first, with the reason.
 * - Previews are served stale-while-revalidate. The first ask for an order
 *   answers "pending" and fetches. Later asks get the last answer while a
 *   newer frame's answer is fetched, so panels do not flicker on every poll.
 * - The seat token is kept per server origin (see seat.ts). A reload
 *   re-attaches by joining with it.
 * - The clock interpolates (see clock.ts).
 */
import { signal } from "@preact/signals";
import type { Command, Frame, GameEvent } from "../contract";
import { SimError, type CommandResult, type PreviewResult, type SimCapabilities, type SimClient } from "../client";
import { normalizePreview } from "../normalize";
import { HostApi, HostUnreachable, type Fetch } from "./api";
import { RemoteClock } from "./clock";
import type { ControlRequest, JoinResponse, MatchInfo } from "./protocol";
import { forgetSeat, readName, readPeak, readSeat, writeName, writePeak, writeSeat, type SeatRecord, type SeatStores } from "./seat";

/** The in-page host's pretend address (dev, `?state=hs-…`): the dev panel stays for it. */
export const PAGE_HOST_ORIGIN = "http://page.host";

/** A hosted client: the host owns the clock, the save and the start. */
export const HOSTED: SimCapabilities = { ownsClock: false, canSave: false, canStart: false };

export const POLL_PLAY_MS = 250;
export const POLL_SLOW_MS = 1000;
export const BACKOFF_MAX_MS = 5000;

/** The wait before the next try after `failures` failures in a row: 0.5, 1, 2, 4, then 5 s. */
export function backoff(failures: number): number {
  return Math.min(BACKOFF_MAX_MS, 500 * 2 ** Math.max(0, failures - 1));
}

/**
 * The link to the host:
 * - "connecting" before the first answer.
 * - "online" while polls succeed.
 * - "lost" from the second failure in a row; it keeps retrying and the seat is kept.
 */
export type Link = "connecting" | "online" | "lost";

export type Change = "frame" | "preview" | "info" | "seat" | "link";

export interface RemoteDeps {
  fetch: Fetch;
  /** Wall time in ms; the same clock the page reads the interpolated tick with. */
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  /** The tab is hidden (poll slower). */
  hidden(): boolean;
  stores: SeatStores;
}

export function browserDeps(stores: SeatStores, fetchFn: Fetch = (i, init) => fetch(i, init)): RemoteDeps {
  return {
    fetch: fetchFn,
    now: () => performance.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    hidden: () => typeof document !== "undefined" && document.visibilityState === "hidden",
    stores,
  };
}

export type JoinResult = JoinResponse | { ok: false; code: "unreachable"; message: string };
export type ControlResult = { ok: true } | { ok: false; code: string; message: string };

const PENDING: PreviewResult = { ok: false, code: "pending", message: "Asking the host…" };
const PREVIEW_LIMIT = 240;

interface PreviewEntry {
  res: PreviewResult | null;
  /** The frame the answer was for. */
  seq: number;
  inflight: boolean;
}

type FrameAnswer = { frame: Frame; info: MatchInfo };

/** The host's name as the table knows it, for "paused by". */
export function hostName(info: MatchInfo | null): string | null {
  return info?.seats.find((s) => s.host)?.name ?? null;
}

/** Ticks a second the server runs now: its speed while running, 0 otherwise. */
export function rateOf(info: MatchInfo | null): number {
  return info?.state === "running" ? info.speed : 0;
}

/** Why an order cannot go now, from the match state; null while it runs. */
export function stoppedReason(info: MatchInfo | null): string | null {
  if (!info || info.state === "running") return null;
  if (info.state === "paused") return `Paused by ${hostName(info) ?? "the host"}. Orders go when the clock runs again.`;
  if (info.state === "lobby") return "The match has not started.";
  return "The match has ended.";
}

export class RemoteSim implements SimClient {
  readonly kind = "remote" as const;
  readonly capabilities = HOSTED;
  readonly api: HostApi;
  /** The newest MatchInfo (from a frame answer, a control answer, or the lobby's own poll). */
  readonly info = signal<MatchInfo | null>(null);
  get system() {
    return this.info.value?.system;
  }
  readonly link = signal<Link>("connecting");
  /** This tab's seat, once joined (or re-attached). */
  readonly seat = signal<SeatRecord | null>(null);
  /** Seats this browser took on this origin before, newest first, not this tab's: offered as "Rejoin". */
  readonly remembered = signal<SeatRecord[]>([]);
  /** When the link went down (wall ms, `deps.now`), and when the next try is. */
  readonly downSince = signal<number | null>(null);
  readonly retryAt = signal<number | null>(null);
  /** Why the seat went (a restart), for the lobby to say once. */
  readonly notice = signal<string | null>(null);
  /** Re-attaching with the stored token on load: the lobby says so rather than offering a form. */
  readonly attaching = signal(false);
  readonly clock = new RemoteClock();
  /** A refusal of an order that was answered "sent": the page shows it. */
  refusal: ((message: string) => void) | null = null;

  private raw: Frame | null = null;
  private rawKey = "";
  private seq = 0;
  private buffer: GameEvent[] = [];
  private cursor = 0;
  private failures = 0;
  private timer: unknown = null;
  private running = false;
  private polling = false;
  private listeners = new Set<(c: Change) => void>();
  private previews = new Map<string, PreviewEntry>();
  /** This tab's stored seat, re-attached on start. */
  private pendingAttach: SeatRecord | null = null;

  constructor(
    readonly origin: string,
    private readonly deps: RemoteDeps,
  ) {
    this.api = new HostApi(origin, deps.fetch);
    const { here, remembered } = readSeat(deps.stores, origin);
    this.attaching.value = !!here;
    this.remembered.value = here ? [] : remembered;
    this.pendingAttach = here;
  }

  // ------------------------------------------------------------ lifecycle

  /** Begin: re-attach with this tab's token if there is one, then poll. */
  start(): void {
    if (this.running) return;
    this.running = true;
    const rec = this.pendingAttach;
    this.pendingAttach = null;
    if (rec) {
      void this.attach(rec, true).then(() => this.schedule(0));
    } else {
      this.schedule(0);
    }
  }

  stop(): void {
    this.running = false;
    if (this.timer !== null) this.deps.clearTimer(this.timer);
    this.timer = null;
  }

  subscribe(fn: (c: Change) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** A frame for this seat has arrived (the page can draw the match). */
  get hasFrame(): boolean {
    return this.raw !== null;
  }

  /** The name this browser last joined with, anywhere. */
  get rememberedName(): string {
    return readName(this.deps.stores);
  }

  /** The highest throughput this seat reached that this browser saw (kept across a reload or a rejoin). */
  get peak(): number {
    const token = this.seat.peek()?.token;
    return token ? readPeak(this.deps.stores, token) : 0;
  }

  notePeak(n: number): void {
    const token = this.seat.peek()?.token;
    if (token) writePeak(this.deps.stores, token, n);
  }

  /** Ask again soon (after an order, or when the tab comes back). */
  pollSoon(): void {
    if (!this.running || this.polling) return;
    this.schedule(0);
  }

  // ------------------------------------------------------------- seating

  /** Take a seat: the first free human seat. The table decides the name (it trims it and may refuse it); the seat takes the table's name at the next answer. */
  async join(name: string, code?: string): Promise<JoinResult> {
    if (name.trim()) writeName(this.deps.stores, name);
    let res: JoinResponse;
    try {
      res = await this.api.join(code ? { name, code: code.trim() } : { name });
    } catch (err) {
      return { ok: false, code: "unreachable", message: err instanceof Error ? err.message : String(err) };
    }
    if (res.ok) this.seatWith({ token: res.token, seat: res.seat, host: res.host, name });
    return res;
  }

  /** Re-attach to a seat this browser holds a token for. */
  rejoin(rec: SeatRecord): Promise<JoinResult> {
    return this.attach(rec, false);
  }

  /** Stop offering the remembered seats (the player chose to join as someone new). */
  dismissRemembered(): void {
    this.remembered.value = [];
  }

  private async attach(rec: SeatRecord, quiet: boolean): Promise<JoinResult> {
    let res: JoinResponse;
    try {
      res = await this.api.join({ name: rec.name, token: rec.token });
    } catch (err) {
      // unreachable: keep the seat and let polling find the host again
      if (quiet) this.seatWith(rec);
      this.attaching.value = false;
      return { ok: false, code: "unreachable", message: err instanceof Error ? err.message : String(err) };
    }
    this.attaching.value = false;
    if (res.ok) {
      this.seatWith({ token: res.token, seat: res.seat, host: res.host, name: rec.name });
    } else {
      // the server does not know the token: a restart (every restart is a fresh lobby)
      forgetSeat(this.deps.stores, this.origin, rec.token);
      this.remembered.value = this.remembered.peek().filter((r) => r.token !== rec.token);
      this.notice.value = "Your earlier seat is gone: the match was restarted.";
      this.emit("seat");
    }
    return res;
  }

  private seatWith(rec: SeatRecord): void {
    writeSeat(this.deps.stores, this.origin, rec);
    const same = this.seat.peek()?.token === rec.token;
    if (!same) this.resetSession();
    this.seat.value = rec;
    this.remembered.value = [];
    this.notice.value = null;
    this.emit("seat");
    this.pollSoon();
  }

  private unseat(why: string): void {
    const rec = this.seat.peek();
    if (rec) forgetSeat(this.deps.stores, this.origin, rec.token);
    this.resetSession();
    this.seat.value = null;
    this.notice.value = why;
    this.emit("seat");
  }

  private resetSession(): void {
    this.raw = null;
    this.rawKey = "";
    this.buffer = [];
    this.cursor = 0;
    this.previews.clear();
  }

  // ------------------------------------------------------------- control

  /** The host's controls: start, pause, resume, speed. */
  async control(action: ControlRequest["action"], speed?: number): Promise<ControlResult> {
    const rec = this.seat.peek();
    if (!rec) return { ok: false, code: "unauthorized", message: "Join the match first." };
    if (!rec.host) return { ok: false, code: "not_host", message: `${hostName(this.info.peek()) ?? "The host"} sets the clock.` };
    try {
      const res = await this.api.control(speed === undefined ? { token: rec.token, action } : { token: rec.token, action, speed });
      if (!res.ok) {
        if (res.code === "unauthorized") this.unseat("The host no longer knows this seat: the match was restarted.");
        return res;
      }
      this.takeInfo(res.info);
      this.clock.observe(this.clock.tick, rateOf(res.info), this.deps.now());
      this.pollSoon();
      return { ok: true };
    } catch (err) {
      return { ok: false, code: "unreachable", message: err instanceof Error ? err.message : String(err) };
    }
  }

  // ------------------------------------------------------------- polling

  private schedule(ms: number): void {
    if (!this.running) return;
    if (this.timer !== null) this.deps.clearTimer(this.timer);
    this.timer = this.deps.setTimer(() => {
      this.timer = null;
      void this.poll();
    }, ms);
  }

  private nextDelay(): number {
    if (this.failures > 0) return backoff(this.failures);
    const info = this.info.peek();
    const playing = !!this.seat.peek() && (info?.state === "running" || info?.state === "paused");
    return playing && !this.deps.hidden() ? POLL_PLAY_MS : POLL_SLOW_MS;
  }

  /** One poll: the seat's frame (with info) when seated, the public info otherwise. Public for tests. */
  async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      const rec = this.seat.peek();
      if (rec) await this.pollFrame(rec);
      else this.takeInfo(await this.api.info());
      this.succeeded();
    } catch (err) {
      if (!(err instanceof HostUnreachable)) console.warn("[starforge] hosted poll failed:", err);
      this.failed();
    } finally {
      this.polling = false;
    }
    this.schedule(this.nextDelay());
  }

  private async pollFrame(rec: SeatRecord): Promise<void> {
    const res = await this.api.call<FrameAnswer>(rec.token, { op: "frame", events_from: this.cursor });
    if (this.seat.peek()?.token !== rec.token) return;
    if (!res.ok) {
      if (res.code === "unauthorized") {
        this.unseat("The host no longer knows this seat: the match was restarted.");
        return;
      }
      throw new HostUnreachable(res.message);
    }
    this.takeInfo(res.info);
    this.takeFrame(res.frame);
  }

  private takeFrame(frame: Frame): void {
    const fresh = frame.events ?? [];
    for (const e of fresh) if (e.index >= this.cursor) this.buffer.push(e);
    const next = typeof frame.next_event_index === "number" ? frame.next_event_index : this.cursor + fresh.length;
    this.cursor = Math.max(this.cursor, next);
    this.clock.observe(frame.tick, rateOf(this.info.peek()), this.deps.now());
    // the same frame again (paused, or between ticks at 1x): nothing to redraw
    const key = fresh.length ? "" : JSON.stringify(frame);
    if (key && key === this.rawKey) return;
    this.raw = { ...frame, events: [] };
    this.rawKey = key;
    this.seq++;
    this.emit("frame");
  }

  private takeInfo(info: MatchInfo): void {
    const prev = this.info.peek();
    if (prev && JSON.stringify(prev) === JSON.stringify(info)) return;
    this.info.value = info;
    // the seat as the table keeps it: the controls (the server may have given them since) and the name it took
    const rec = this.seat.peek();
    const mine = rec ? info.seats.find((s) => s.seat === rec.seat) : null;
    if (rec && mine && (mine.host !== rec.host || (mine.name !== null && mine.name !== rec.name))) {
      const next = { ...rec, host: mine.host, name: mine.name ?? rec.name };
      writeSeat(this.deps.stores, this.origin, next);
      this.seat.value = next;
    }
    this.clock.observe(this.clock.tick, rateOf(info), this.deps.now());
    this.emit("info");
  }

  private succeeded(): void {
    this.failures = 0;
    if (this.link.peek() !== "online") {
      this.link.value = "online";
      this.downSince.value = null;
      this.retryAt.value = null;
      this.emit("link");
    }
  }

  private failed(): void {
    this.failures++;
    const now = this.deps.now();
    if (this.downSince.peek() === null) this.downSince.value = now;
    this.retryAt.value = now + backoff(this.failures);
    // one miss is noise; two in a row is a lost link (it still retries, and the seat is kept)
    if (this.failures >= 2 && this.link.peek() !== "lost") {
      this.link.value = "lost";
      this.emit("link");
    }
  }

  private emit(c: Change): void {
    for (const fn of this.listeners) fn(c);
  }

  // ------------------------------------------------------------ SimClient

  newGame(): void {
    throw new SimError("unsupported", "The host owns this match.");
  }

  load(): void {
    throw new SimError("unsupported", "A hosted match has no local save.");
  }

  save(): string {
    throw new SimError("unsupported", "A hosted match has no local save.");
  }

  step(): number {
    throw new SimError("unsupported", "The host owns the clock.");
  }

  /** The newest frame, with the events from `eventsFrom` the page has not read yet. */
  frame(eventsFrom: number): Frame {
    if (!this.raw) throw new SimError("no_frame", "No frame from the host yet.");
    const events = this.buffer.filter((e) => e.index >= eventsFrom);
    this.buffer = events;
    return { ...this.raw, events };
  }

  command(command: Command): CommandResult {
    const rec = this.seat.peek();
    if (!rec) return { ok: false, code: "unauthorized", message: "Join the match first." };
    const stopped = stoppedReason(this.info.peek());
    if (stopped) return { ok: false, code: "not_running", message: stopped };
    void this.api
      .call<object>(rec.token, { op: "command", command })
      .then((res) => {
        if (!res.ok) this.refusal?.(res.code === "not_running" ? stoppedReason(this.info.peek()) ?? res.message : res.message);
        this.pollSoon();
      })
      .catch(() => this.refusal?.("The order did not reach the host. Check the connection and send it again."));
    return { ok: true };
  }

  preview(command: Command): PreviewResult {
    const rec = this.seat.peek();
    if (!rec) return { ok: false, code: "unauthorized", message: "Join the match first." };
    const key = JSON.stringify(command);
    const hit = this.previews.get(key);
    if (hit && hit.res && hit.seq === this.seq) return hit.res;
    if (!hit?.inflight) void this.fetchPreview(rec, key, command, hit);
    return hit?.res ?? PENDING;
  }

  private async fetchPreview(rec: SeatRecord, key: string, command: Command, hit: PreviewEntry | undefined): Promise<void> {
    const seq = this.seq;
    const entry: PreviewEntry = { res: hit?.res ?? null, seq: hit?.seq ?? -1, inflight: true };
    this.previews.delete(key);
    this.previews.set(key, entry);
    if (this.previews.size > PREVIEW_LIMIT) this.previews.delete(this.previews.keys().next().value!);
    try {
      const res = await this.api.call<{ preview: Parameters<typeof normalizePreview>[0] }>(rec.token, { op: "preview", command });
      entry.res = res.ok ? { ok: true, preview: normalizePreview(res.preview) } : { ok: false, code: res.code, message: res.message };
      entry.seq = seq;
    } catch {
      // unreachable: keep the last answer; without one, say why
      if (!entry.res) entry.res = { ok: false, code: "unreachable", message: "The host cannot be reached." };
    } finally {
      entry.inflight = false;
    }
    this.emit("preview");
  }
}
