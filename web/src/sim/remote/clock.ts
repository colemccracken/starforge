/**
 * The page's clock for a hosted match. The server advances the session in
 * real time and the page sees it four times a second at best, so drawing the
 * frame's tick would make fleets and countdowns step at 4 Hz (and at 1 Hz in
 * a hidden tab). Instead the clock runs on from the tick the last new frame
 * brought, at the rate the server reported (`info.speed` while running, 0
 * otherwise), starting from the moment that tick was first seen.
 *
 * It never runs more than LEAD ticks past the newest tick it has seen (a late
 * frame holds it rather than letting it guess), never goes backwards while
 * the match runs (a frame that arrives a little behind what is shown holds it
 * until it catches up), and freezes where it is when the server stops the
 * clock. A frame far behind what is shown (a new session on the same address)
 * resets it. Pure: the caller passes wall time in milliseconds.
 */

/** How far past the newest seen tick the clock may run before it waits for a frame. */
export const LEAD = 1.25;
/** A frame this far behind what is shown is a different session, not lateness. */
const RESET = 4;

export class RemoteClock {
  private base = 0;
  private at = 0;
  private rate = 0;
  private shown = 0;
  private seen = false;

  /** A frame arrived at `now` (ms) carrying `tick`, while the server runs `rate` ticks a second (0 when stopped). */
  observe(tick: number, rate: number, now: number): void {
    if (!this.seen || tick < this.shown - RESET) {
      this.seen = true;
      this.base = tick;
      this.at = now;
      this.rate = rate;
      this.shown = tick;
      return;
    }
    // the tick began about when it was first seen: keep that moment while the same tick repeats at the same rate
    if (tick !== this.base) {
      this.base = tick;
      this.at = now;
    } else if (rate !== this.rate) {
      // a speed change mid-tick: carry on from where the clock is, at the new rate
      this.base = tick;
      this.at = now - (rate > 0 ? ((Math.max(this.shown, tick) - tick) * 1000) / rate : 0);
    }
    this.rate = rate;
  }

  /** The fractional tick to draw at `now` (ms). */
  read(now: number): number {
    if (!this.seen) return 0;
    if (this.rate <= 0) {
      // stopped: hold what is shown, inside the tick the server stopped on
      this.shown = Math.min(Math.max(this.shown, this.base), this.base + LEAD);
      return this.shown;
    }
    const ahead = Math.min(LEAD, Math.max(0, ((now - this.at) / 1000) * this.rate));
    this.shown = Math.max(this.shown, this.base + ahead);
    return this.shown;
  }

  /** The newest tick a frame has brought. */
  get tick(): number {
    return this.base;
  }
}
