import type { Game, Speed } from "../game/game";
import type { Frame } from "../sim/contract";
import { MATERIALS, MATERIAL_LONG, fmtClock, fmtCompact, fmtEta, fmtInt, fmtRate } from "../lib/format";
import { tierName } from "../lib/text";
import { currentPreview } from "./preview";
import { Glyph } from "./Glyph";
import { Term } from "./bits";

const SPEEDS: Speed[] = [1, 2, 4];

export function TopBar({ game }: { game: Game }) {
  const f = game.frame.value;
  if (!f) return null;
  const speed = game.speed.value;
  const c = f.compute;
  const preview = currentPreview(f);
  const flash = game.savedFlash.value;
  const skirmish = f.match.mode === "skirmish";
  const outcome = f.match.outcome;
  return (
    <header class={`topbar${skirmish ? " topbar--skirmish" : ""}`}>
      <div class="topbar__brand">
        <Glyph name="mark" size={18} class="t-empire" />
        <span class="wordmark">Starforge</span>
      </div>

      <div class="topbar__model" data-tip={`Your sovereign model is at tier ${f.model.tier} of 4.`}>
        <span class="label">Model</span>
        <span class="topbar__tier">{f.model.tier_name}</span>
      </div>

      {skirmish ? <RivalStrip game={game} f={f} /> : null}

      <div class="topbar__stock" aria-label="Stockpiles">
        <span class="label">
          <Term k="stockpiles">Stock</Term>
        </span>
        {MATERIALS.map(m => {
          const price = preview?.cost[m] ?? 0;
          const after = preview?.payment.after[m] ?? 0;
          const wait = preview?.payment.waits[m];
          const tip = `${MATERIAL_LONG[m]}: ${fmtInt(f.stockpiles[m])}, ${fmtRate(f.income[m])} per second`;
          return (
            <span key={m} class={`stock stock--${m}${price ? " stock--paying" : ""}${price && after < 0 ? " stock--short" : ""}`} data-tip={tip}>
              <Glyph name={m} size={14} />
              <span class="sr-only">{MATERIAL_LONG[m]} </span>
              <span class="num stock__n">{fmtCompact(f.stockpiles[m])}</span>
              <span class="stock__aside">
                <span class={`num stock__rate${f.income[m] < 0 ? " stock__rate--neg" : ""}`}>{fmtRate(f.income[m])}</span>
                {price > 0 ? <span class="num stock__price">−{fmtCompact(price)}</span> : null}
              </span>
              {price > 0 ? (
                <span class="num stock__after">
                  → {fmtCompact(after)}
                  {after < 0 && (wait == null
                    ? <span> · <span aria-hidden="true">∞</span><span class="sr-only">no income to cover shortfall</span></span>
                    : ` · ${fmtInt(wait)} s`)}
                </span>
              ) : null}
            </span>
          );
        })}
      </div>

      <div class={`topbar__tp topbar__tp--${c.limiter}`}>
        <Glyph name="throughput" size={16} class="t-throughput" />
        <span class="num topbar__tpn">{fmtInt(c.throughput)}</span>
        <span class="label">
          <Term k="throughput" />
        </span>
        <span class={`topbar__bound t-${c.limiter === "balanced" ? "ivory" : c.limiter}`}>
          {c.limiter === "balanced" ? "balanced" : `${c.limiter}-bound`}
        </span>
      </div>

      <div class="topbar__spacer" />

      <div class="topbar__clock" aria-label="Game clock">
        {flash ? (
          <span class="saved" key={flash}>
            saved
          </span>
        ) : null}
        <Glyph name="clock" size={14} />
        <span class="num">{fmtClock(f.tick)}</span>
      </div>

      {outcome ? (
        <button
          class={`over over--${outcome.winner === "you" ? "won" : "lost"}`}
          onClick={() => game.showResult()}
          data-tip="The match is decided. Show the result."
        >
          <span class="label">{outcome.winner === "you" ? "Won" : "Lost"}</span>
          <span class="over__what">Result</span>
          <Glyph name="arrow" size={12} />
        </button>
      ) : (
      <div class="speed" role="group" aria-label="Speed">
        <button
          class={`speed__btn${speed === 0 ? " is-on" : ""}`}
          aria-pressed={speed === 0}
          onClick={() => game.togglePause()}
          data-tip={speed === 0 ? "Resume (Space)" : "Pause (Space)"}
          aria-label={speed === 0 ? "Resume" : "Pause"}
        >
          <Glyph name={speed === 0 ? "play" : "pause"} size={13} />
        </button>
        {SPEEDS.map((s) => (
          <button
            key={s}
            class={`speed__btn num${speed === s ? " is-on" : ""}`}
            aria-pressed={speed === s}
            onClick={() => game.setSpeed(s)}
            data-tip={`${s}× speed (${s})`}
          >
            {s}&times;
          </button>
        ))}
      </div>
      )}

      <button class="icon-btn topbar__menu" onClick={() => game.toMenu()} data-tip="Save and return to title" aria-label="Save and return to title">
        <Glyph name="menu" size={16} />
      </button>
    </header>
  );
}

/**
 * The rival on the same instrument as you: its name in its colour, its tier,
 * how many worlds it holds, and its run. The run slot keeps its width whether
 * or not a run is on, so nothing to its right moves when one starts.
 */
function RivalStrip({ game, f }: { game: Game; f: Frame }) {
  const r = f.rival;
  if (!r) return null;
  const run = r.training;
  const lit = game.announcement.value;
  const known = !!run && run.progress_ticks !== null && run.required_ticks !== null;
  const frac = known ? Math.min(1, run!.progress_ticks! / Math.max(1, run!.required_ticks!)) : 0;
  const left = known ? run!.required_ticks! - run!.progress_ticks! : null;
  const wins = !!run && run.target_tier >= f.match.winning_tier;
  const tip = run
    ? `${r.name} is training for ${run.target_name}${wins ? ", which wins the match" : ""}. ${
        known ? `${fmtEta(left!)} left${run.stalled ? ", stalled" : ""}.` : "Progress unknown until you survey its homeworld."
      }`
    : `${r.name}: ${r.model.tier_name}, ${r.worlds} ${r.worlds === 1 ? "world" : "worlds"}. Not training. ${tierName(f.match.winning_tier)} wins.`;
  return (
    <div class={`rival${lit ? " rival--lit" : ""}${wins ? " rival--wins" : ""}`} data-tip={tip} aria-label={tip} role="group">
      <RunRing run={!!run} known={known} frac={frac} stalled={!!run?.stalled} />
      <span class="rival__who" aria-hidden="true">
        <span class="rival__name label">{r.name}</span>
        <span class="rival__line">
          <span class="rival__tier">{r.model.tier_name}</span>
          <span class="rival__worlds">
            · <span class="num">{r.worlds}</span> {r.worlds === 1 ? "world" : "worlds"}
          </span>
        </span>
      </span>
      <span class="rival__run" aria-hidden="true">
        {run ? (
          <>
            <span class="rival__target">
              <Glyph name="arrow" size={11} />
              {run.target_name}
            </span>
            <span class={`rival__left${known && !run.stalled ? " num" : ""}${wins && known && !run.stalled ? " rival__left--wins" : ""}`}>
              {run.stalled ? "stalled" : known ? `${fmtEta(left!)} left` : "progress unknown"}
            </span>
          </>
        ) : (
          <span class="rival__idle">not training</span>
        )}
      </span>
    </div>
  );
}

/** A small dial: full progress when known, a dashed ring when only the run is known. */
function RunRing({ run, known, frac, stalled }: { run: boolean; known: boolean; frac: number; stalled: boolean }) {
  const R = 7.5;
  const C = 2 * Math.PI * R;
  return (
    <svg class={`rival__ring${run ? " is-run" : ""}${run && !known ? " is-unknown" : ""}${stalled ? " is-stalled" : ""}`} width="20" height="20" viewBox="-10 -10 20 20" aria-hidden="true">
      <circle class="rival__track" r={R} />
      {run && known ? (
        <circle class="rival__arc" r={R} transform="rotate(-90)" style={{ strokeDasharray: `${C * frac} ${C}` }} />
      ) : null}
      {run && !known ? <circle class="rival__unknown" r={R} /> : null}
      <path class="rival__core" d="M0 -3 3 0 0 3 -3 0z" />
    </svg>
  );
}
