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
import { Sigil } from "./Sigil";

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
  // the last beat of a full match: the ascension completed
  const ascended = !!c.outcome && c.outcome.winner === "you" && c.outcome.path === "model" && c.tier >= 5;
  return (
    <div
      class={`beat${ascended ? " beat--ascended" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={ascended ? `The ascension is complete: ${c.tierName}` : `Model advanced to ${c.tierName}`}
      onClick={onDone}
    >
      <div class="beat__veil" />
      <div class="beat__stage">
        <svg class="beat__rings" viewBox="-200 -200 400 400" aria-hidden="true">
          <circle class="beat__track" r={R} />
          <circle class="beat__ticks" r={R + 9} style={{ strokeDasharray: `1 ${(2 * Math.PI * (R + 9)) / 72 - 1}` }} />
          <circle class="beat__fill" r={R} style={{ strokeDasharray: `${circ} ${circ}`, strokeDashoffset: `${circ}` }} transform="rotate(-90)" />
          <circle class="beat__ripple beat__ripple--1" r={R} />
          <circle class="beat__ripple beat__ripple--2" r={R} />
          <circle class="beat__ripple beat__ripple--3" r={R} />
          {ascended ? (
            <>
              <circle class="beat__ripple beat__ripple--4" r={R} />
              <circle class="beat__ripple beat__ripple--5" r={R} />
              <circle class="beat__halo" r={R + 26} />
            </>
          ) : null}
        </svg>
        <div class="beat__text">
          <Sigil tier={c.tier} size={ascended ? 72 : 56} draw class="beat__sigil" />
          <div class="beat__kicker">{ascended ? "The ascension is complete" : `Model tier ${c.tier}`}</div>
          <div class={`beat__name${c.tierName.length > 12 ? " beat__name--long" : ""}`}>{c.tierName}</div>
          {ascended ? (
            <div class="beat__line">Nothing in the system thinks further.</div>
          ) : c.added.length ? (
            <ul class="beat__adds" aria-label="Now possible">
              {c.added.map((line, i) => (
                <li key={i} style={{ "--i": i }}>
                  {line}
                </li>
              ))}
            </ul>
          ) : (
            <div class="beat__line">{TIER_LINE[c.tier] ?? ""}</div>
          )}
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
  const copy = resultCopy(c.outcome, f, game.log.value);
  const mine = f.bodies.filter((b) => b.intel === "owned").length;
  const rival = f.rival;
  const tone = copy.won ? (c.outcome.path === "conquest" ? "conquest" : f.match.mode === "full" ? "ascension" : "model") : "lost";
  const again = f.match.mode === "full" ? "New full match" : "New skirmish";
  return (
    <div class={`endcard-wrap endcard-wrap--${tone}`} role="dialog" aria-modal="true" aria-labelledby="end-title">
      <div class={`endcard endcard--result endcard--${tone}`}>
        <div class="endcard__mark" aria-hidden="true">
          {c.outcome.path === "model" ? (
            <Sigil
              tier={copy.won ? f.model.tier : rival?.model.tier ?? f.match.winning_tier}
              side={copy.won ? "you" : "rival"}
              size={copy.won ? 40 : 30}
              draw={copy.won}
            />
          ) : (
            <Glyph name={copy.won ? "mark" : "rival"} size={22} />
          )}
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
              <span class="t-empire endcard__tier">
                <Sigil tier={f.model.tier} size={14} />
                {f.model.tier_name}
              </span>
              {rival ? (
                <span class="t-rival endcard__tier">
                  <Sigil tier={rival.model.tier} side="rival" size={14} />
                  {rival.model.tier_name}
                </span>
              ) : null}
            </dd>
          </div>
          <div>
            <dt>Peak throughput</dt>
            <dd class="num t-throughput">{fmtInt(Math.max(stats.peakThroughput, f.compute.throughput))}</dd>
          </div>
        </dl>
        <div class="endcard__actions">
          <button class="btn btn--primary btn--large" onClick={() => game.newGame(randomSeed(), f.match.mode)} autoFocus>
            {again}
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
