/**
 * The table: everyone in a match of three or four.
 *
 *  - TableStrip, in the top bar where the duel's rival strip was: the
 *    opponent closest to winning (`frame.rival`) gets the full strip (tier,
 *    worlds, its run or its collapse), and every other opponent a compact
 *    seat: mark, tier sigil (with a public run's progress drawn in), a
 *    collapse clock when one runs, struck through once defeated. Any seat
 *    opens the full table.
 *  - TablePanel, over the map: one row per player, you included: tier,
 *    worlds known, capital if found, and what they are doing, all from
 *    `frame.players`.
 */
import type { ComponentChild } from "preact";
import type { Game } from "../game/game";
import type { Frame, Player } from "../sim/contract";
import { fmtClock, fmtEta } from "../lib/format";
import { asSlot, isHuman, isSolo, its, pressingOrder } from "../lib/players";
import { AWAY_TIP, awayIds } from "./Hosted";
import { tierName } from "../lib/text";
import { Glyph } from "./Glyph";
import { Mark } from "./Mark";
import { Sigil } from "./Sigil";
import { RIVAL_COPY } from "./StartScreen";
import { SeatStrip } from "./TopBar";

export function TableStrip({ game, f }: { game: Game; f: Frame }) {
  const order = pressingOrder(f);
  const lead = order[0] && !order[0].defeated ? order[0] : null;
  const rest = lead ? order.slice(1) : order;
  const open = game.table.value;
  return (
    <div class="table-strip">
      {lead ? (
        <SeatStrip
          game={game}
          f={f}
          marked
          seat={{ id: lead.id, name: lead.name, tier: lead.model.tier, tierName: lead.model.name, worlds: lead.worlds, training: lead.training, collapse: lead.collapse }}
        />
      ) : null}
      <span class="table-strip__rest">
        {rest.map((p) => (
          <SeatChip key={p.id} game={game} f={f} p={p} />
        ))}
        <button
          class={`table-strip__open${open ? " is-on" : ""}`}
          onClick={() => (game.table.value = !open)}
          aria-pressed={open}
          aria-label="The table: every player"
          data-tip="The table: every player, their worlds, capitals and what they are doing"
        >
          <Glyph name="table" size={14} />
        </button>
      </span>
    </div>
  );
}

/** A compact seat: who, at what tier, and the one thing that matters now (a winning run, a collapse, defeat). */
function SeatChip({ game, f, p }: { game: Game; f: Frame; p: Player }) {
  const slot = asSlot(p.colour);
  const run = p.training;
  const known = !!run && run.progress_ticks !== null && run.required_ticks !== null;
  const progress = known ? Math.min(1, run!.progress_ticks! / Math.max(1, run!.required_ticks!)) : null;
  const falling = p.collapse && !p.defeated && !f.match.outcome ? Math.max(0, p.collapse.remaining_ticks - (game.clock.value - f.tick)) : null;
  const away = !p.defeated && awayIds(game).has(p.id);
  const tip = `${seatLine(f, p, falling)}${away ? ` ${AWAY_TIP}` : ""}`;
  return (
    <button
      class={`seat-chip pl-${slot}${p.defeated ? " is-out" : ""}${away ? " is-away" : ""}${falling !== null ? " is-falling" : ""}${run?.kind === "ascension" ? " is-ascending" : ""}`}
      onClick={() => (falling !== null ? game.showCollapse("rival", p.id) : (game.table.value = true))}
      data-tip={tip}
      aria-label={tip}
    >
      <Mark slot={slot} size={9} defeated={p.defeated} />
      <Sigil tier={p.model.tier} side="rival" size={16} next={run && !p.defeated ? { tier: run.target_tier, progress } : null} />
      {falling !== null ? <span class="seat-chip__clock num">{fmtEta(falling)}</span> : null}
    </button>
  );
}

/** One player's state in a sentence, for tooltips and the table's last column. */
export function seatLine(f: Frame, p: Player, falling: number | null = p.collapse?.remaining_ticks ?? null): string {
  if (p.defeated) return `${p.name} is out${p.defeated_tick !== null ? `, defeated at ${fmtClock(p.defeated_tick)}` : ""}. ${its(p).replace(/^./, (c) => c.toUpperCase())} worlds are remnants now.`;
  const counted = `${p.worlds} ${p.you ? "" : "known "}${p.worlds === 1 ? "world" : "worlds"}`;
  if (falling !== null) return `${p.name} (${p.model.name}, ${counted}) has lost its capital: ${fmtEta(falling)} to retake it or move it, or it is out.`;
  const run = p.training;
  if (run) {
    const wins = run.target_tier >= f.match.winning_tier;
    const known = run.progress_ticks !== null && run.required_ticks !== null;
    const site = run.site !== null ? f.bodies.find((b) => b.id === run.site)?.name : undefined;
    const doing = run.kind === "ascension" ? `ascending${site ? ` on ${site}` : ""}` : `training for ${run.target_name}`;
    const left = known ? `, ${fmtEta(run.required_ticks! - run.progress_ticks!)} left${run.stalled ? ", stalled" : ""}` : ", progress unknown";
    return `${p.name} (${p.model.name}, ${counted}) is ${doing}${wins ? ", which wins the match" : ""}${left}.`;
  }
  return `${p.name}: ${p.model.name}, ${counted}. Not training.`;
}

/** The full table: every player, in seat order. */
export function TablePanel({ game }: { game: Game }) {
  const f = game.frame.value;
  // alone there is no table to open: you are the only seat
  if (!game.table.value || !f || isSolo(f)) return null;
  const lead = f.rival?.id ?? null;
  const close = () => (game.table.value = false);
  return (
    <section class="table-panel panel" aria-label="The table" onKeyDown={(e) => e.key === "Escape" && close()}>
      <header class="table-panel__head">
        <Glyph name="table" size={15} />
        <h2 class="table-panel__title">The table</h2>
        <span class="table-panel__rule">
          {tierName(f.match.winning_tier)} first, or the last sovereign standing.
        </span>
        <button class="icon-btn table-panel__close" onClick={close} aria-label="Close the table" data-tip="Close (Esc)">
          <Glyph name="close" size={12} />
        </button>
      </header>
      <div class="table-panel__grid" role="table">
        <div class="table-row table-row--head" role="row">
          <span class="label" role="columnheader">Player</span>
          <span class="label" role="columnheader">Tier</span>
          <span class="label table-row__n" role="columnheader">Worlds</span>
          <span class="label" role="columnheader">Capital</span>
          <span class="label" role="columnheader">Now</span>
        </div>
        {f.players.map((p) => (
          <TableRow key={p.id} game={game} f={f} p={p} lead={p.id === lead} />
        ))}
      </div>
      <p class="table-panel__note muted">
        Worlds are what you know of: a world changes hands in your view only when your sensors or a survey see it. Tiers,
        winning runs, collapses and defeats are public.
      </p>
    </section>
  );
}

function TableRow({ game, f, p, lead }: { game: Game; f: Frame; p: Player; lead: boolean }) {
  const slot = p.you ? 0 : asSlot(p.colour);
  const capital = p.home !== null ? f.bodies.find((b) => b.id === p.home) ?? null : null;
  const run = p.you ? (f.training ? { ...f.training, site: f.training.site } : null) : p.training;
  const falling = p.you ? f.collapse?.remaining_ticks ?? null : p.collapse?.remaining_ticks ?? null;
  const live = falling !== null ? Math.max(0, falling - (game.clock.value - f.tick)) : null;
  let now: ComponentChild;
  if (p.defeated) now = <span class="table-row__out">Defeated{p.defeated_tick !== null ? <> · <span class="num">{fmtClock(p.defeated_tick)}</span></> : null}</span>;
  else if (live !== null)
    now = (
      <button class="table-row__fall" onClick={() => (p.you ? game.showCollapse("you") : game.showCollapse("rival", p.id))}>
        <Glyph name="collapse" size={11} /> Collapse · <span class="num">{fmtEta(live)}</span>
      </button>
    );
  else if (run) {
    const known = run.progress_ticks !== null && run.required_ticks !== null;
    const wins = run.target_tier >= f.match.winning_tier;
    now = (
      <span class={`table-row__run${wins ? " is-winning" : ""}`}>
        <Glyph name="arrow" size={10} /> {run.kind === "ascension" ? "Ascension" : run.target_name}
        <span class="muted">
          {" · "}
          {run.stalled ? "stalled" : known ? <span class="num">{fmtEta(run.required_ticks! - run.progress_ticks!)} left</span> : "progress unknown"}
        </span>
      </span>
    );
  } else now = <span class="muted">Not training</span>;
  return (
    <div class={`table-row pl-${slot}${p.you ? " table-row--you" : ""}${p.defeated ? " is-out" : ""}${lead ? " is-lead" : ""}`} role="row">
      <span class="table-row__who" role="cell">
        <Mark slot={slot} defeated={p.defeated} />
        <span class="table-row__name" data-tip={p.personality ? `${p.name}, ${RIVAL_COPY[p.personality].name.toLowerCase()}: ${RIVAL_COPY[p.personality].line}` : undefined}>
          {p.you ? "You" : p.name}
        </span>
        {p.personality ? <span class="table-row__persona label">{p.personality}</span> : isHuman(p) ? <span class="table-row__persona label">player</span> : null}
        {!p.defeated && awayIds(game).has(p.id) ? (
          <span class="away-tag" data-tip={AWAY_TIP}>
            away
          </span>
        ) : null}
        {lead && !p.defeated ? <span class="table-row__lead label" data-tip="Closest to winning: the one the top bar follows">lead</span> : null}
      </span>
      <span class="table-row__tier" role="cell">
        <Sigil tier={p.model.tier} side={p.you ? "you" : "rival"} size={16} />
        {p.model.name}
      </span>
      <span class="table-row__n num" role="cell" data-tip={p.you ? "Worlds you hold" : "Worlds you know it holds"}>
        {p.defeated ? "—" : p.worlds}
      </span>
      <span class="table-row__cap" role="cell">
        {p.defeated ? (
          <span class="muted">—</span>
        ) : capital ? (
          <button class="table-row__world" onClick={() => game.focus(capital.id)} data-tip={`Show ${capital.name}`}>
            {capital.name}
          </button>
        ) : (
          <span class="muted" data-tip="Survey or sight its capital to find it">not found</span>
        )}
      </span>
      <span class="table-row__now" role="cell">
        {now}
      </span>
    </div>
  );
}
