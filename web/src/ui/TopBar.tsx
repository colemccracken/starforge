import type { Game, Speed } from "../game/game";
import type { Frame } from "../sim/contract";
import { MATERIALS, MATERIAL_LONG, fmtClock, fmtCompact, fmtEta, fmtInt, fmtRate } from "../lib/format";
import { tierName } from "../lib/text";
import { currentPreview } from "./preview";
import { NotificationTray } from "./NotificationTray";
import { Glyph } from "./Glyph";
import { Term } from "./bits";
import { Sigil } from "./Sigil";
import { isMatch } from "../lib/mode";
import { isSolo, isTable, slotOf } from "../lib/players";
import { Mark } from "./Mark";
import { TableStrip } from "./Table";
import { AWAY_TIP, HostedSpeed, Watching, awayIds } from "./Hosted";

const SPEEDS: Speed[] = [1, 2, 4];

export function TopBar({ game }: { game: Game }) {
  const f = game.frame.value;
  if (!f) return null;
  const speed = game.speed.value;
  const c = f.compute;
  const preview = currentPreview(f);
  const flash = game.savedFlash.value;
  const match = isMatch(f.match.mode);
  const outcome = f.match.outcome;
  const run = f.training;
  const top = match ? f.match.winning_tier : 4;
  const modelTip = `Your sovereign model is at tier ${f.model.tier} of ${top}${
    run ? `, ${run.kind === "ascension" ? "ascending" : `training for ${run.target_name}`}` : ""
  }.`;
  return (
    <header class={`topbar${match ? " topbar--match" : ""}${match && isTable(f) ? " topbar--table" : ""}${game.hosted ? " topbar--hosted" : ""}`}>
      <div class="topbar__brand">
        <Glyph name="mark" size={18} class="t-empire" />
        <span class="wordmark">Starforge</span>
      </div>

      <div class="topbar__model" data-tip={modelTip}>
        <Sigil
          tier={f.model.tier}
          size={20}
          next={run ? { tier: run.target_tier, progress: run.progress_ticks / Math.max(1, run.required_ticks) } : null}
        />
        <span class="topbar__tier">{f.model.tier_name}</span>
      </div>

      {match ? isTable(f) ? <TableStrip game={game} f={f} /> : <RivalStrip game={game} f={f} /> : null}

      <div class="topbar__stock" aria-label="Stockpiles">
        {f.exchange ? (
          <button
            class={`stock__exchange${game.exchange.value ? " is-on" : ""}`}
            onClick={() => (game.exchange.peek() ? (game.exchange.value = null) : game.openExchange())}
            data-tip="Trade materials at your exchange"
            aria-label="Open the exchange"
            aria-pressed={!!game.exchange.value}
          >
            <span class="label">Stock</span>
            <Glyph name="exchange" size={15} />
          </button>
        ) : (
          <span class="label"><Term k="stockpiles">Stock</Term></span>
        )}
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
                    : ` · ${fmtEta(wait)}`)}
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

      <div class="topbar__panels">
        <button type="button" aria-expanded={game.compactPanel.value === "model"} onClick={() => game.toggleCompactPanel("model")}>
          Model
        </button>
        <button type="button" aria-expanded={game.compactPanel.value === "system"} onClick={() => game.toggleCompactPanel("system")}>
          System
        </button>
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

      {outcome && game.hosted && game.hosted.info.value?.state !== "finished" && f.players.find((p) => p.you)?.defeated ? (
        <Watching game={game} />
      ) : outcome ? (
        <button
          class={`over over--${outcome.winner === "you" ? "won" : "lost"}`}
          onClick={() => game.showResult()}
          data-tip={isSolo(f) ? "The game is won. Show the result." : "The match is decided. Show the result."}
        >
          <span class="label">{outcome.winner === "you" ? "Won" : "Lost"}</span>
          <span class="over__what">Result</span>
          <Glyph name="arrow" size={12} />
        </button>
      ) : game.hosted ? (
        <HostedSpeed game={game} />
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

      <div class="topbar__menu">
        {!outcome && <NotificationTray game={game} frame={f} />}
        {game.hosted ? (
          <button
            class="icon-btn"
            onClick={() => game.leaveHosted()}
            data-tip="Leave the match. Your seat is kept: open the address again to rejoin."
            aria-label="Leave the match (your seat is kept)"
          >
            <Glyph name="menu" size={16} />
          </button>
        ) : (
          <button class="icon-btn" onClick={() => game.toMenu()} data-tip="Save and return to title" aria-label="Save and return to title">
            <Glyph name="menu" size={16} />
          </button>
        )}
      </div>
    </header>
  );
}

/** What the strip shows of an opponent: the duel's `rival`, or a player at a table. */
export interface SeatView {
  id: number;
  name: string;
  tier: number;
  tierName: string;
  worlds: number;
  training: Frame["players"][number]["training"];
}

function RivalStrip({ game, f }: { game: Game; f: Frame }) {
  const r = f.rival;
  if (!r) return null;
  return (
    <SeatStrip
      game={game}
      f={f}
      seat={{ id: r.id, name: r.name, tier: r.model.tier, tierName: r.model.tier_name, worlds: r.worlds, training: r.training }}
      marked={false}
    />
  );
}

/**
 * One opponent on the same instrument as you: its name in its colour, its
 * tier, how many worlds it holds, and its run. In a duel
 * it is the rival; at a table, the one closest to winning, with its mark.
 */
export function SeatStrip({ game, f, seat: r, marked }: { game: Game; f: Frame; seat: SeatView; marked: boolean }) {
  const run = r.training;
  const lit = game.announcement.value;
  const known = !!run && run.progress_ticks !== null && run.required_ticks !== null;
  const frac = known ? Math.min(1, run!.progress_ticks! / Math.max(1, run!.required_ticks!)) : 0;
  const left = known ? run!.required_ticks! - run!.progress_ticks! : null;
  const wins = !!run && run.target_tier >= f.match.winning_tier;
  const ascending = run?.kind === "ascension";
  const site = ascending && run.site !== null ? f.bodies.find((b) => b.id === run.site) : undefined;
  const doing = ascending ? `ascending${site ? ` on ${site.name}` : ""}` : `training for ${run?.target_name ?? ""}`;
  const counted = marked ? `${r.worlds} known ${r.worlds === 1 ? "world" : "worlds"}` : `${r.worlds} ${r.worlds === 1 ? "world" : "worlds"}`;
  const lead = marked ? " Closest to winning." : "";
  const tip = run
    ? `${r.name} is ${doing}${wins ? ", which wins the match" : ""}.${lead} ${
        known ? `${fmtEta(left!)} left${run.stalled ? ", stalled" : ""}.` : "Progress unknown until you survey one of its worlds."
      }`
    : `${r.name}: ${r.tierName}, ${counted}. Not training.${lead} ${tierName(f.match.winning_tier)} wins.`;
  const slot = slotOf(f, r.id);
  const away = awayIds(game).has(r.id);
  return (
    <div
      class={`rival pl-${marked ? slot : 1}${away ? " rival--away" : ""}${lit ? " rival--lit" : ""}${wins ? " rival--wins" : ""}${ascending ? " rival--ascending" : ""}`}
      data-tip={tip}
      aria-label={tip}
      role="group"
    >
      <span class={`rival__mark${run && !known ? " is-unknown" : ""}${run?.stalled ? " is-stalled" : ""}`} aria-hidden="true">
        <Sigil tier={r.tier} side="rival" size={20} next={run ? { tier: run.target_tier, progress: known ? frac : null } : null} />
      </span>
      <span class="rival__who" aria-hidden="true">
        <span class="rival__name label">
          {marked ? <Mark slot={slot} size={9} /> : null}
          {r.name}
          {away ? (
            <span class="away-tag" data-tip={AWAY_TIP}>
              away
            </span>
          ) : null}
        </span>
        <span class="rival__line">
          <span class="rival__tier">{r.tierName}</span>
          <span class="rival__worlds">
            · <span class="num">{r.worlds}</span> {marked ? "known" : r.worlds === 1 ? "world" : "worlds"}
          </span>
        </span>
      </span>
      <span class="rival__run" aria-hidden="true">
        {run ? (
          <>
            <span class="rival__target">
              <Glyph name="arrow" size={11} />
              {ascending ? "Ascension" : run.target_name}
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
