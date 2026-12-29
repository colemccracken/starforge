/**
 * The payoff. A full-screen beat when the model advances a tier, then the
 * result card once the game is decided (or, for a save kept under the
 * opening's earlier rules, its end card).
 */
import { useEffect } from "preact/hooks";
import type { Celebration as C, Game } from "../game/game";
import { randomSeed } from "../sim/client";
import { hostName } from "../sim/remote/remote";
import { countWord, fmtClock, fmtInt } from "../lib/format";
import { TIER_LINE } from "../lib/text";
import { resultCopy, soloResultCopy, tableResultCopy } from "../lib/outcome";
import { asSlot, isSolo, isTable } from "../lib/players";
import { Glyph } from "./Glyph";
import { Mark } from "./Mark";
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
        <div class="label endcard__kicker">{game.sim.system?.name ?? "Earlier rules"}</div>
        <h2 id="end-title" class="endcard__title">
          The model is {c.tierName}.
        </h2>
        <p class="endcard__line">
          It thinks further than it did, and needs more to do it.{" "}
          {dark > 0 ? `${upFirst(countWord(dark))} ${dark === 1 ? "world is" : "worlds are"} still dark.` : ""}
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
            New game
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * The end of a game: who won and how, the honest numbers, and a way to
 * start another. Losing gets the same card, quieter, and no consolation.
 */
function ResultCard({ game, c }: { game: Game; c: C }) {
  const f = game.frame.value;
  const stats = game.stats.value;
  if (!f || !c.outcome) return null;
  if (isTable(f)) return <TableResultCard game={game} c={c} />;
  // alone: the time it took and what it stood on, never a race
  const copy = isSolo(f) ? soloResultCopy(c.outcome, f) : resultCopy(c.outcome, f, game.log.value);
  const rival = f.rival;
  // the outcome's counts where it has them (a defeated side's is 0 by definition, shown as a dash)
  const counted = (id: number | undefined) => (id === undefined ? undefined : c.outcome!.worlds.find((w) => w.id === id)?.worlds);
  const mine = counted(f.you) ?? f.bodies.filter((b) => b.intel === "owned").length;
  const theirs = counted(rival?.id) ?? rival?.worlds ?? 0;
  const conquered = c.outcome.path === "conquest" ? (copy.won ? "rival" : "you") : null;
  const tone = copy.won ? (c.outcome.path === "conquest" ? "conquest" : f.match.mode === "full" ? "ascension" : "model") : "lost";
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
        <div class="label endcard__kicker">{copy.kicker}{game.sim.system && ` · ${game.sim.system.name}`}</div>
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
              <span class="t-empire">{conquered === "you" ? "—" : fmtInt(mine)}</span>
              {rival ? (
                <>
                  <span class="endcard__vs">·</span>
                  <span class="t-rival">{conquered === "rival" ? "—" : fmtInt(theirs)}</span>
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
        {game.hosted ? (
          <HostedActions game={game} />
        ) : (
          <div class="endcard__actions">
            <button class="btn btn--primary btn--large" onClick={() => game.newGame(randomSeed())} autoFocus>
              New game
            </button>
            <button class="btn btn--quiet btn--large" onClick={() => game.keepPlaying()}>
              Look at the system
            </button>
            <button class="btn btn--quiet btn--large" onClick={() => game.toMenu()}>
              Title
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The end at a table: who won and how, the story in a sentence or two, and
 * the standings (every player, winner first, with the worlds the outcome
 * recorded and the tier each reached). Your own defeat gets the same card:
 * the match goes on without you, and it says who is closest to winning.
 */
function TableResultCard({ game, c }: { game: Game; c: C }) {
  const f = game.frame.value;
  const stats = game.stats.value;
  if (!f || !c.outcome) return null;
  const o = c.outcome;
  // a hosted table is decided when its server says so; a local one, by the frame
  const state = game.hosted?.info.value?.state;
  const copy = tableResultCopy(o, f, game.log.value, state === undefined ? undefined : state === "finished");
  const winner = f.players.find((p) => p.id === o.winner_id) ?? null;
  const wslot = winner ? (winner.you ? 0 : asSlot(winner.colour)) : 1;
  const tone = copy.won ? (o.path === "conquest" ? "conquest" : f.match.mode === "full" ? "ascension" : "model") : "lost";
  return (
    <div class={`endcard-wrap endcard-wrap--${tone}`} role="dialog" aria-modal="true" aria-labelledby="end-title">
      <div class={`endcard endcard--result endcard--table endcard--${tone}`}>
        <div class={`endcard__mark pl-${wslot}`} aria-hidden="true">
          {copy.out ? (
            <Glyph name="defeated" size={24} />
          ) : o.path === "model" ? (
            <Sigil tier={winner?.model.tier ?? f.match.winning_tier} side={copy.won ? "you" : "rival"} size={copy.won ? 40 : 30} draw={copy.won} />
          ) : (
            <Mark slot={wslot} size={22} />
          )}
        </div>
        <div class="label endcard__kicker">{copy.kicker}{game.sim.system && ` · ${game.sim.system.name}`}</div>
        <h2 id="end-title" class="endcard__title">
          {copy.title}
        </h2>
        <p class="endcard__line">{copy.line}</p>
        <ol class="standings" aria-label="Standings">
          <li class="standings__row standings__row--head" aria-hidden="true">
            <span />
            <span class="label">Player</span>
            <span class="label">Tier</span>
            <span class="label standings__n">Worlds</span>
          </li>
          {copy.standings.map((r) => {
            const slot = r.player.you ? 0 : asSlot(r.player.colour);
            const lead = copy.out && r.winner;
            return (
              <li
                key={r.player.id}
                class={`standings__row pl-${slot}${r.winner ? " is-winner" : ""}${r.player.defeated ? " is-out" : ""}${r.player.you ? " is-you" : ""}`}
              >
                <Mark slot={slot} size={10} defeated={r.player.defeated} />
                <span class="standings__who">
                  <span class="standings__name">{r.player.you ? "You" : r.player.name}</span>
                  {r.winner ? (
                    <span class="standings__tag label" data-tip={lead ? "Closest to winning when you fell, as the sim ranks it: tier, then its run" : undefined}>
                      {lead ? "closest" : "winner"}
                    </span>
                  ) : null}
                  {r.player.defeated ? (
                    <span class="standings__tag standings__tag--out label">
                      out{r.player.defeated_tick !== null ? <> · <span class="num">{fmtClock(r.player.defeated_tick)}</span></> : null}
                    </span>
                  ) : null}
                </span>
                <span class="standings__tier">
                  <Sigil tier={r.player.model.tier} side={r.player.you ? "you" : "rival"} size={13} />
                  {r.player.model.name}
                </span>
                {r.player.defeated ? (
                  <span class="standings__n" data-tip={r.player.you ? "Out: your worlds became remnants" : "Out: its worlds became remnants"}>
                    —
                  </span>
                ) : (
                  <span class="standings__n num" data-tip={r.player.you ? "Worlds you held at the end" : "Worlds it held at the end, as the outcome recorded them"}>
                    {fmtInt(r.worlds)}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
        <dl class="endcard__stats endcard__stats--two">
          <div>
            <dt>Time</dt>
            <dd class="num">{fmtClock(o.tick)}</dd>
          </div>
          <div>
            <dt>Peak throughput</dt>
            <dd class="num t-throughput">{fmtInt(Math.max(stats.peakThroughput, f.compute.throughput))}</dd>
          </div>
        </dl>
        {game.hosted ? (
          <HostedActions game={game} />
        ) : (
          <div class="endcard__actions">
            <button class="btn btn--primary btn--large" onClick={() => game.newGame(randomSeed())} autoFocus>
              New game
            </button>
            <button class="btn btn--quiet btn--large" onClick={() => game.keepPlaying()}>
              Look at the system
            </button>
            <button class="btn btn--quiet btn--large" onClick={() => game.toMenu()}>
              Title
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * A hosted match's card: there is no "new match" here, because the server
 * owns the session. While the others play on after your defeat, you keep
 * watching (the card returns with the final result); once the table has a
 * winner, playing again is the host's to do, and the page says how.
 */
function HostedActions({ game }: { game: Game }) {
  const h = game.hosted!;
  const f = game.frame.value;
  const goingOn = h.info.value?.state !== "finished";
  const out = !!f?.players.find((p) => p.you)?.defeated;
  return (
    <>
      <p class="endcard__hosted">
        {goingOn && out
          ? "The others play on. You keep watching through what your sensors still see; this card comes back with the final result."
          : `To play again, ${h.seat.value?.host ? "stop the server and start it again" : `${hostName(h.info.value) ?? "the host"} restarts the server`}: this page finds the new table by itself.`}
      </p>
      <div class="endcard__actions">
        <button class="btn btn--primary btn--large" onClick={() => game.keepPlaying()} autoFocus>
          {goingOn && out ? "Keep watching" : "Look at the system"}
        </button>
        <button class="btn btn--quiet btn--large" onClick={() => game.leaveHosted()}>
          Leave
        </button>
      </div>
    </>
  );
}

function upFirst(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
