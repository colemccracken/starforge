import type { Game, Speed } from "../game/game";
import { MATERIALS, MATERIAL_LONG, fmtClock, fmtInt, fmtRate } from "../lib/format";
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
  return (
    <header class="topbar">
      <div class="topbar__brand">
        <Glyph name="mark" size={18} class="t-empire" />
        <span class="wordmark">Starforge</span>
      </div>

      <div class="topbar__model" data-tip={`Your sovereign model is at tier ${f.model.tier} of 4.`}>
        <span class="label">Model</span>
        <span class="topbar__tier">{f.model.tier_name}</span>
      </div>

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
              <span class="num stock__n">{fmtInt(f.stockpiles[m])}</span>
              <span class="stock__aside">
                <span class={`num stock__rate${f.income[m] < 0 ? " stock__rate--neg" : ""}`}>{fmtRate(f.income[m])}</span>
                {price > 0 ? <span class="num stock__price">−{fmtInt(price)}</span> : null}
              </span>
              {price > 0 ? (
                <span class="num stock__after">
                  → {fmtInt(after)}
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

      <button class="icon-btn topbar__menu" onClick={() => game.toMenu()} data-tip="Save and return to title" aria-label="Save and return to title">
        <Glyph name="menu" size={16} />
      </button>
    </header>
  );
}
