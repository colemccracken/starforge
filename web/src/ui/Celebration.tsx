/**
 * The payoff. A full-screen beat when the model advances a tier, then (for
 * the opening) a card with the run's numbers and a choice to keep playing,
 * or (for a decided skirmish) the result card.
 */
import { useEffect } from "preact/hooks";
import type { Celebration as C, Game } from "../game/game";
import { randomSeed } from "../sim/client";
import { countWord, fmtClock, fmtInt } from "../lib/format";
import { TIER_LINE } from "../lib/text";
import { resultCopy } from "../lib/outcome";
import { Glyph } from "./Glyph";

export function Celebration({ game }: { game: Game }) {
  const c = game.celebration.value;
  if (!c) return null;
  if (c.stage === "beat") return <TierBeat c={c} onDone={() => game.finishBeat()} />;
  return c.outcome ? <ResultCard game={game} c={c} /> : <EndCard game={game} c={c} />;
}

function TierBeat({ c, onDone }: { c: C; onDone: () => void }) {
  useEffect(() => {
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const id = setTimeout(onDone, reduced ? 2600 : 5200);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter") onDone();
    };
    addEventListener("keydown", key);
    return () => {
      clearTimeout(id);
      removeEventListener("keydown", key);
    };
  }, []);
  const R = 150;
  const circ = 2 * Math.PI * R;
  return (
    <div class="beat" role="dialog" aria-modal="true" aria-label={`Model advanced to ${c.tierName}`} onClick={onDone}>
      <div class="beat__veil" />
      <div class="beat__stage">
        <svg class="beat__rings" viewBox="-200 -200 400 400" aria-hidden="true">
          <circle class="beat__track" r={R} />
          <circle class="beat__ticks" r={R + 9} style={{ strokeDasharray: `1 ${(2 * Math.PI * (R + 9)) / 72 - 1}` }} />
          <circle class="beat__fill" r={R} style={{ strokeDasharray: `${circ} ${circ}`, strokeDashoffset: `${circ}` }} transform="rotate(-90)" />
          <circle class="beat__ripple beat__ripple--1" r={R} />
          <circle class="beat__ripple beat__ripple--2" r={R} />
          <circle class="beat__ripple beat__ripple--3" r={R} />
        </svg>
        <div class="beat__text">
          <div class="beat__kicker">Model tier {c.tier}</div>
          <div class="beat__name">{c.tierName}</div>
          <div class="beat__line">{TIER_LINE[c.tier] ?? ""}</div>
        </div>
      </div>
      <div class="beat__skip">click to continue</div>
    </div>
  );
}

function EndCard({ game, c }: { game: Game; c: C }) {
  const f = game.frame.value;
  const stats = game.stats.value;
  if (!f) return null;
  const worlds = f.bodies.filter((b) => b.intel === "owned").length;
  const surveyed = f.bodies.filter((b) => b.intel !== "obscured" && !b.is_home).length;
  const dark = f.bodies.filter((b) => b.intel === "obscured").length;
  return (
    <div class="endcard-wrap" role="dialog" aria-modal="true" aria-labelledby="end-title">
      <div class="endcard">
        <div class="endcard__mark" aria-hidden="true">
          <Glyph name="mark" size={22} />
        </div>
        <div class="label endcard__kicker">The opening is complete</div>
        <h2 id="end-title" class="endcard__title">
          The model is {c.tierName}.
        </h2>
        <p class="endcard__line">
          It thinks further than it did, and needs more to do it.{" "}
          {dark > 0 ? `${capital(countWord(dark))} ${dark === 1 ? "world is" : "worlds are"} still dark.` : ""}
        </p>
        <dl class="endcard__stats">
          <div>
            <dt>Elapsed</dt>
            <dd class="num">{fmtClock(f.tick)}</dd>
          </div>
          <div>
            <dt>Worlds held</dt>
            <dd class="num">{fmtInt(worlds)}</dd>
          </div>
          <div>
            <dt>Surveyed</dt>
            <dd class="num">{fmtInt(surveyed)}</dd>
          </div>
          <div>
            <dt>Throughput</dt>
            <dd class="num t-throughput">{fmtInt(Math.max(stats.peakThroughput, f.compute.throughput))}</dd>
          </div>
        </dl>
        <div class="endcard__actions">
          <button class="btn btn--primary btn--large" onClick={() => game.keepPlaying()} autoFocus>
            Keep playing
          </button>
          <button class="btn btn--quiet btn--large" onClick={() => game.newGame(randomSeed())}>
            New system
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * The end of a skirmish: who won and how, the honest numbers, and a way to
 * start another. Losing gets the same card, quieter, and no consolation.
 */
function ResultCard({ game, c }: { game: Game; c: C }) {
  const f = game.frame.value;
  const stats = game.stats.value;
  if (!f || !c.outcome) return null;
  const copy = resultCopy(c.outcome, f);
  const mine = f.bodies.filter((b) => b.intel === "owned").length;
  const rival = f.rival;
  const tone = copy.won ? (c.outcome.path === "conquest" ? "conquest" : "model") : "lost";
  return (
    <div class={`endcard-wrap endcard-wrap--${tone}`} role="dialog" aria-modal="true" aria-labelledby="end-title">
      <div class={`endcard endcard--result endcard--${tone}`}>
        <div class="endcard__mark" aria-hidden="true">
          <Glyph name={copy.won ? "mark" : "rival"} size={22} />
        </div>
        <div class="label endcard__kicker">{copy.kicker}</div>
        <h2 id="end-title" class="endcard__title">
          {copy.title}
        </h2>
        <p class="endcard__line">{copy.line}</p>
        <dl class="endcard__stats endcard__stats--vs">
          <div>
            <dt>Time</dt>
            <dd class="num">{fmtClock(c.outcome.tick)}</dd>
          </div>
          <div>
            <dt>Worlds</dt>
            <dd class="num">
              <span class="t-empire">{fmtInt(mine)}</span>
              {rival ? (
                <>
                  <span class="endcard__vs">·</span>
                  <span class="t-rival">{fmtInt(rival.worlds)}</span>
                </>
              ) : null}
            </dd>
          </div>
          <div>
            <dt>Tiers</dt>
            <dd class="endcard__tiers">
              <span class="t-empire">{f.model.tier_name}</span>
              {rival ? <span class="t-rival">{rival.model.tier_name}</span> : null}
            </dd>
          </div>
          <div>
            <dt>Peak throughput</dt>
            <dd class="num t-throughput">{fmtInt(Math.max(stats.peakThroughput, f.compute.throughput))}</dd>
          </div>
        </dl>
        <div class="endcard__actions">
          <button class="btn btn--primary btn--large" onClick={() => game.newGame(randomSeed(), "skirmish")} autoFocus>
            New skirmish
          </button>
          <button class="btn btn--quiet btn--large" onClick={() => game.keepPlaying()}>
            Look at the system
          </button>
          <button class="btn btn--quiet btn--large" onClick={() => game.toMenu()}>
            Title
          </button>
        </div>
      </div>
    </div>
  );
}

function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
