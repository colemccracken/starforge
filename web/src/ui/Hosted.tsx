/**
 * A hosted match inside the HUD: the clock as each seat sees it (the host's
 * controls, or the host's speed and who paused it), the link to the host
 * when it drops and when it comes back, and who has gone quiet at the
 * table. Nothing here exists in local play.
 */
import { useEffect, useState } from "preact/hooks";
import type { Game, Speed } from "../game/game";
import { hostName } from "../sim/remote/remote";
import { Glyph } from "./Glyph";

const SPEEDS: Speed[] = [1, 2, 4];

/** Player ids of humans who have stopped calling the host (six seconds without a word). */
export function awayIds(game: Game): ReadonlySet<number> {
  const info = game.hosted?.info.value;
  if (!info) return EMPTY;
  return new Set(info.seats.filter((s) => s.kind === "human" && s.claimed && !s.connected).map((s) => s.seat));
}
const EMPTY: ReadonlySet<number> = new Set();

export const AWAY_TIP = "Away: their browser has not called the host for a few seconds. Their orders and economy carry on.";

/**
 * The speed control in a hosted match. The host gets the ordinary buttons,
 * which act for everyone; every other seat sees the host's speed, or that
 * the host paused, by name.
 */
export function HostedSpeed({ game }: { game: Game }) {
  const h = game.hosted;
  const info = h?.info.value;
  if (!h || !info) return null;
  const host = hostName(info) ?? "The host";
  const speed = game.speed.value;
  if (h.seat.value?.host) {
    return (
      <div class="speed speed--host" role="group" aria-label="Speed, for everyone">
        <button
          class={`speed__btn${speed === 0 ? " is-on" : ""}`}
          aria-pressed={speed === 0}
          onClick={() => game.togglePause()}
          data-tip={speed === 0 ? "Resume for everyone (Space)" : "Pause for everyone (Space)"}
          aria-label={speed === 0 ? "Resume for everyone" : "Pause for everyone"}
        >
          <Glyph name={speed === 0 ? "play" : "pause"} size={13} />
        </button>
        {SPEEDS.map((s) => (
          <button
            key={s}
            class={`speed__btn num${speed === s ? " is-on" : ""}`}
            aria-pressed={speed === s}
            onClick={() => game.setSpeed(s)}
            data-tip={`${s}× for everyone (${s})`}
            aria-label={`${s}× for everyone`}
          >
            {s}&times;
          </button>
        ))}
        <span class="speed__host-tag" aria-hidden="true">
          host
        </span>
      </div>
    );
  }
  if (info.state === "paused") {
    const tip = `${host} paused the match for everyone. Orders wait until the clock runs again.`;
    return (
      <span class="hostclock hostclock--paused" role="status" data-tip={tip} aria-label={tip}>
        <Glyph name="pause" size={12} />
        Paused<span class="hostclock__who"> by {host}</span>
      </span>
    );
  }
  const tip = `${host} hosts this match and sets the speed and the pause for everyone.`;
  return (
    <span class="hostclock" data-tip={tip} aria-label={`${info.speed}× speed, set by ${host}`}>
      <Glyph name="play" size={11} />
      <span class="num">{info.speed}&times;</span>
      <span class="hostclock__who">· {host}</span>
    </span>
  );
}

/**
 * Out of the match while the others play on: in the speed's place, a quiet
 * chip that says so and reopens the result.
 */
export function Watching({ game }: { game: Game }) {
  const tip = "You are out of the match. The others play on; you watch through what your sensors still see. The result is final when the table has a winner.";
  return (
    <button class="watching" onClick={() => game.showResult()} data-tip={tip} aria-label={tip}>
      <Glyph name="eye" size={13} />
      Out · watching
    </button>
  );
}

/**
 * The link to the host. Lost: a banner under the top bar that says the seat
 * is kept and when the next try is; it retries by itself. Back: a short
 * confirmation, then nothing.
 */
export function LinkBanner({ game }: { game: Game }) {
  const h = game.hosted;
  const link = h?.link.value ?? "online";
  const [back, setBack] = useState(false);
  const [, tick] = useState(0);
  const [wasLost, setWasLost] = useState(false);
  useEffect(() => {
    if (link === "lost") {
      setWasLost(true);
      setBack(false);
      const t = setInterval(() => tick((n) => n + 1), 500);
      return () => clearInterval(t);
    }
    if (link === "online" && wasLost) {
      setWasLost(false);
      setBack(true);
      const t = setTimeout(() => setBack(false), 2600);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [link]);
  if (!h) return null;
  if (link === "lost") {
    const retry = h.retryAt.value;
    const secs = retry !== null ? Math.max(0, Math.ceil((retry - performance.now()) / 1000)) : null;
    return (
      <div class="linkbanner" role="alert">
        <Glyph name="alert" size={14} />
        <span>
          <span class="linkbanner__title">Connection to the host lost.</span> Your seat is kept, and the match goes on at the host.
        </span>
        <span class="linkbanner__retry">{secs ? `Retrying in ${secs} s` : "Retrying…"}</span>
      </div>
    );
  }
  if (back) {
    return (
      <div class="linkbanner linkbanner--back" role="status">
        <Glyph name="check" size={14} />
        <span>Back with the host. Your seat was kept.</span>
      </div>
    );
  }
  return null;
}
