/**
 * The beats a match turns on, as plates at the top of the map.
 *
 *  - The rival began a training run: a plate drops in and the map ripples
 *    out from its homeworld (map/renderer). It leaves by itself.
 *  - Either side began an ascension: the heaviest beat. The map dims for a
 *    moment, the plate is larger and draws the fifth sigil, and the site is
 *    named and shown. When it leaves, the ascension stays on screen as a
 *    tracker (AscensionTrack) until it ends.
 *
 *  - A rival fleet bound for one of your worlds came into sight: when it
 *    lands, what it carries against what you have there, and a way to
 *    reinforce. Bound for your last world, it is the gravest of these: lose
 *    it and you are out. When the fleet arrives and a battle begins, the
 *    plate becomes the battle's: units against their start, the round, the
 *    engine's forecast, and "Show the battle", which opens the world's card
 *    where the orders are. A battle that begins at your world with no plate
 *    up gets the same plate. It leaves when the battle ends or after a while.
 *
 *  - The rival launched a strategic strike at one of your worlds: the
 *    heaviest plate. What is coming, what the world stops now, and each
 *    answer the frame offers with whether it finishes in time. It stays until
 *    dismissed or the salvo lands; a calm countdown row stays either way.
 *  - A salvo arrived: a world destroyed (a real beat, then a dead body for
 *    the rest of the match), crippled, or the salvo stopped ("2 of 2").
 *
 *  - At a table, public news about the others: a player is out the moment
 *    they lose their last world (who took it, or that it was destroyed), and
 *    the table strikes them out.
 *
 * Every plate about an opponent names that player by id, with their mark,
 * and wears their colour (a .pl-N class rebinds the rival tokens).
 *
 * None pauses the game. The plate says what happened and what it means;
 * the advisor line beneath says what can be done about it, so the two never
 * repeat each other.
 */
import { useEffect } from "preact/hooks";
import { attackAt, isLastWorld, type Announcement as A, type Game } from "../game/game";
import type { Frame, Player } from "../sim/contract";
import { fmtClock, fmtDuration, fmtEta, fmtInt } from "../lib/format";
import { ascensions, latestAscensionNote, runInterruption, type Ascension } from "../lib/ascension";
import { asSlot, isTable, playerOf } from "../lib/players";
import { aboutTime, battleOutlook, hasForces, origins, unitWord } from "../lib/war";
import { lastWorldOf } from "../lib/outcome";
import { ForcesInline } from "./Forecast";
import { SalvoPlate, SalvoTrack } from "./Strike";
import { Glyph } from "./Glyph";
import { Mark, Who } from "./Mark";
import { Sigil } from "./Sigil";
import { Term } from "./bits";

const STAY_MS = 9000;
const DEFEAT_STAY_MS = 12000;
const ASCENSION_STAY_MS = 15000;
const INCOMING_STAY_MS = 20000;
const IMPACT_STAY_MS: Record<NonNullable<A["impact"]>["result"], number> = { destroyed: 14000, crippled: 10000, stopped: 7000, disarmed: 7000 };

export function Announcement({ game }: { game: Game }) {
  const a = game.announcement.value;
  const f = game.frame.value;
  useEffect(() => {
    // a salvo's plate stays until it lands or is dismissed; everything else leaves by itself
    if (!a || a.kind === "salvo") return;
    const id = setTimeout(
      () => {
        if (game.announcement.peek()?.id === a.id) game.dismissAnnouncement();
      },
      a.kind === "ascension"
        ? ASCENSION_STAY_MS
        : a.kind === "incoming"
          ? INCOMING_STAY_MS
          : a.kind === "defeat"
            ? DEFEAT_STAY_MS
            : a.kind === "impact" && a.impact
              ? IMPACT_STAY_MS[a.impact.result]
              : STAY_MS,
    );
    return () => clearTimeout(id);
  }, [a?.id]);
  if (!f) return null;
  const salvo = a?.kind === "salvo" ? a.transit ?? null : null;
  // salvo countdowns stay on screen under any plate (but never twice for the one on the plate)
  const track = <SalvoTrack game={game} f={f} except={salvo} />;
  if (!a)
    return (
      <>
        {track}
        <AscensionTrack game={game} f={f} />
      </>
    );
  let plate;
  if (a.kind === "salvo") plate = <SalvoPlate game={game} f={f} transit={a.transit ?? -1} onDismiss={() => game.dismissAnnouncement()} key={a.id} />;
  else if (a.kind === "impact") plate = <ImpactPlate game={game} f={f} a={a} />;
  else if (a.kind === "ascension") plate = <AscensionPlate game={game} f={f} a={a} />;
  else if (a.kind === "incoming") plate = <IncomingPlate game={game} f={f} a={a} />;
  else if (a.kind === "defeat") plate = <DefeatPlate game={game} f={f} a={a} />;
  else plate = <RunPlate game={game} f={f} a={a} />;
  return (
    <>
      {plate}
      {track}
    </>
  );
}

/**
 * A salvo arrived. A destroyed world is a real beat: the plate is the
 * heaviest of the impacts and the map marks the moment. A crippled world is
 * news; a stopped salvo is a small, plain moment ("Stopped: 2 of 2").
 */
function ImpactPlate({ game, f, a }: { game: Game; f: Frame; a: A }) {
  const i = a.impact;
  const body = a.body === undefined ? null : f.bodies.find((b) => b.id === a.body) ?? null;
  if (!i || !body) return null;
  const yours = body.owner === "you" || (i.by === "rival" && i.result !== "destroyed");
  const mine = i.by === "you";
  const them = mine ? null : themOf(f, a);
  const counts = i.stopped !== null && i.of !== null ? `${i.stopped} of ${i.of}` : null;
  if (i.result === "stopped" || i.result === "disarmed") {
    return (
      <div class={`announce announce--impact announce--stopped${mine ? " announce--mine" : ""}${plOf(them)}`} role="status" key={a.id}>
        <span class="announce__mark" aria-hidden="true">
          <Glyph name="intercept" size={20} />
        </span>
        <div class="announce__body">
          <div class="announce__kicker label">
            {i.result === "disarmed" ? "Salvo disarmed" : mine ? "Your salvo was stopped" : `${theirName(them)}'s salvo was stopped`}
          </div>
          <div class="announce__title">
            {i.result === "stopped" && counts ? (
              <>
                Stopped: <span class="num">{counts}</span>
              </>
            ) : (
              body.name
            )}
          </div>
          <p class="announce__line announce__line--sim">
            {body.name}. {i.line}
          </p>
        </div>
        <div class="announce__actions">
          <Dismiss game={game} />
        </div>
      </div>
    );
  }
  const dead = i.result === "destroyed";
  return (
    <div class={`announce announce--impact announce--${i.result}${mine ? " announce--mine" : " announce--theirs"}${plOf(them)}`} role="alert" key={a.id}>
      <span class="announce__mark" aria-hidden="true">
        <Glyph name={dead ? "dead" : "salvo"} size={dead ? 30 : 22} />
      </span>
      <div class="announce__body">
        <div class="announce__kicker label">
          {mine ? "Your strike landed" : `${theirName(them)}'s strike landed`}
          {counts ? (
            <>
              {" "}
              · <span class="num">{counts}</span> stopped
            </>
          ) : null}
        </div>
        <div class="announce__title">
          {body.name} {dead ? "is gone" : "crippled"}
          {!dead && yours ? <span class="announce__sub">, your world</span> : null}
        </div>
        <p class="announce__line announce__line--sim">{i.line}</p>
        {dead ? <p class="announce__line">It stays on the map, dead, for the rest of the match.</p> : null}
      </div>
      <div class="announce__actions">
        <button
          class="btn btn--quiet btn--small"
          onClick={() => {
            game.focus(body.id);
            game.dismissAnnouncement();
          }}
        >
          Show
          <Glyph name="arrow" size={12} />
        </button>
        <Dismiss game={game} />
      </div>
    </div>
  );
}

/** The opponent a plate is about: the one it names, or (older announcements, a duel) the rival. */
function themOf(f: Frame, a: Pick<A, "player">): Player | null {
  const p = a.player !== undefined ? playerOf(f, a.player) : null;
  if (p && !p.you) return p;
  return playerOf(f, f.rival?.id) ?? null;
}

/** An opponent's name for the start of a line, with "The rival" when the frame cannot say who. */
function theirName(them: Player | null): string {
  return them?.name ?? "The rival";
}

/** The colour class for a plate about an opponent: their slot (a duel's rival is slot 1, as always). */
function plOf(them: Player | null): string {
  return them ? ` pl-${asSlot(them.colour)}` : "";
}

function Dismiss({ game }: { game: Game }) {
  return (
    <button class="icon-btn" onClick={() => game.dismissAnnouncement()} aria-label="Dismiss" data-tip="Dismiss">
      <Glyph name="close" size={13} />
    </button>
  );
}

/** A rival fleet in sight, bound for one of your worlds; once it arrives, the battle it began. */
function IncomingPlate({ game, f, a }: { game: Game; f: Frame; a: A }) {
  if (a.battle) return <BattlePlate game={game} f={f} a={a} />;
  const t = f.transits.find((x) => x.id === a.transit);
  const body = f.bodies.find((b) => b.id === a.body);
  if (!t || !body) return null;
  const eta = Math.max(0, t.arrive_tick - game.clock.value);
  // a player is out the moment they hold no worlds: a fleet bound for your last one is the gravest
  const last = body.owner === "you" && f.bodies.filter((b) => b.owner === "you" && !b.destroyed).length === 1;
  const theirs = t.forces && hasForces(t.forces) ? t.forces : null;
  const yours = body.forces && hasForces(body.forces) ? body.forces : null;
  const from = origins(f).filter((o) => !o.besieging && o.body.id !== body.id && o.forces.ships > 0);
  const them = themOf(f, { player: a.player ?? t.owner_id });
  const table = isTable(f);
  return (
    <div class={`announce announce--incoming${last ? " announce--wins" : ""}${plOf(them)}`} role="alert" key={a.id}>
      <span class="announce__mark" aria-hidden="true">
        <Glyph name="fleet" size={22} />
      </span>
      <div class="announce__body">
        <div class="announce__kicker label">
          {table && them ? <Mark slot={asSlot(them.colour)} size={9} /> : null} {theirName(them)} fleet inbound
        </div>
        <div class="announce__title">
          {body.name}
          {last ? <span class="announce__sub">, your last world</span> : null}
          <span class="announce__eta">
            {" "}
            in <span class="num">{fmtEta(eta)}</span>
          </span>
        </div>
        <p class="announce__line announce__versus">
          <span>
            It carries {theirs ? <ForcesInline forces={theirs} class="forces--rival" /> : <span class="muted">what sensors cannot yet read</span>}
          </span>
          <span>
            You have {yours ? <ForcesInline forces={yours} class="forces--you" /> : "no forces"} there
          </span>
        </p>
      </div>
      <div class="announce__actions">
        {from.length && !f.match.outcome ? (
          <button
            class="btn btn--empire btn--small"
            onClick={() => {
              game.openComposer({ target: body.id, origin: from[0]!.body.id });
              game.dismissAnnouncement();
            }}
          >
            <Glyph name="fleet" size={12} />
            Reinforce…
          </button>
        ) : null}
        <button
          class="btn btn--quiet btn--small"
          onClick={() => {
            game.focus(body.id);
            game.dismissAnnouncement();
          }}
        >
          Show
          <Glyph name="arrow" size={12} />
        </button>
        <Dismiss game={game} />
      </div>
    </div>
  );
}

/**
 * The attack arrived and a battle for your world began: the same plate,
 * now about the fight. Units on each side against their start, the round,
 * the engine's forecast, and the way to the battle on the world's card,
 * where the orders are. It goes when the battle ends.
 */
function BattlePlate({ game, f, a }: { game: Game; f: Frame; a: A }) {
  const body = a.body === undefined ? null : attackAt(f, a.body, a.player);
  const c = body?.contest;
  const e = c?.engagement;
  if (!body || !c || !e) return null;
  const last = isLastWorld(f, body.id);
  const them = themOf(f, { player: c.attacker_id });
  const table = isTable(f);
  const orbit = e.stage === "orbit";
  const look = battleOutlook(e, "defender", false, { attacker: theirName(them), defender: "You" });
  const ticks = Number.isFinite(look.ticks) ? Math.max(0, look.ticks - (game.clock.value - f.tick)) : null;
  const from = origins(f).filter((o) => !o.besieging && o.body.id !== body.id && o.forces.ships > 0);
  const count = (s: typeof e.attacker) => `${fmtInt(s.units)} of ${fmtInt(s.units_at_start)}`;
  return (
    <div class={`announce announce--incoming announce--battle${last ? " announce--wins" : ""}${plOf(them)}`} role="alert" key={a.id}>
      <span class="announce__mark" aria-hidden="true">
        <Glyph name="battle" size={22} />
      </span>
      <div class="announce__body">
        <div class="announce__kicker label">
          {table && them ? <Mark slot={asSlot(them.colour)} size={9} /> : null} {theirName(them)} attacks · {orbit ? "orbit battle" : "ground battle"}
        </div>
        <div class="announce__title">
          {body.name}
          {last ? <span class="announce__sub">, your last world</span> : null}
          <span class="announce__eta">
            {" "}
            round <span class="num">{fmtInt(e.rounds + 1)}</span>
          </span>
        </div>
        <p class="announce__line announce__versus">
          <span>
            They have <span class="num">{count(e.attacker)}</span> {unitWord(e.stage, e.attacker.units_at_start)}
          </span>
          <span>
            You have <span class="num">{count(e.defender)}</span>
            {e.defender.fixed > 0 ? ` + ${orbit ? "lattice" : "ground site"}` : ""}
          </span>
        </p>
        <p class="announce__line">
          <strong class={`battle__verdict${look.win === true ? " is-win" : look.win === false ? " is-loss" : ""}`}>
            {look.text}
            {ticks !== null ? ` ${aboutTime(ticks)}` : ""}.
          </strong>
        </p>
      </div>
      <div class="announce__actions">
        {from.length && !f.match.outcome ? (
          <button
            class="btn btn--empire btn--small"
            onClick={() => {
              game.openComposer({ target: body.id, origin: from[0]!.body.id });
              game.dismissAnnouncement();
            }}
          >
            <Glyph name="fleet" size={12} />
            Reinforce…
          </button>
        ) : null}
        <button
          class="btn btn--quiet btn--small"
          onClick={() => {
            game.focus(body.id);
            game.dismissAnnouncement();
          }}
        >
          Show the battle
          <Glyph name="arrow" size={12} />
        </button>
        <Dismiss game={game} />
      </div>
    </div>
  );
}

/**
 * A player is out (public at a table): they lost their last world. Their
 * mark is struck through and the table strikes their row. Who took it, or
 * that it was destroyed, comes from the defeat itself (`target_id`) and the
 * loss the log reported at the same moment; who remains, from the roster.
 */
function DefeatPlate({ game, f, a }: { game: Game; f: Frame; a: A }) {
  const them = a.player !== undefined ? playerOf(f, a.player) : null;
  if (!them || them.you) return null;
  const slot = asSlot(them.colour);
  const last = lastWorldOf(game.log.value, them.id, f.bodies);
  const captor = last?.by ?? null;
  const left = f.players.filter((p) => !p.defeated);
  // the sim's sentence only when it says more than the title
  const said = a.line && a.line.trim() !== `${them.name} was defeated.` ? a.line : null;
  return (
    <div class={`announce announce--defeat pl-${slot}`} role="status" key={a.id}>
      <span class="announce__mark announce__mark--struck" aria-hidden="true">
        <Mark slot={slot} size={24} />
      </span>
      <div class="announce__body">
        <div class="announce__kicker label">
          Out of the match{them.defeated_tick !== null ? <> · <span class="num">{fmtClock(them.defeated_tick)}</span></> : null}
        </div>
        <div class="announce__title">
          <span class="announce__who">{them.name}</span> lost their last world
        </div>
        {said ? <p class="announce__line announce__line--sim">{said}</p> : null}
        {captor !== null || last?.destroyed ? (
          <p class="announce__line">
            {captor !== null ? (
              <>
                <Who f={f} id={captor} cap /> took {last?.name ?? "it"}.
              </>
            ) : (
              <>{last?.name ?? "It"} was destroyed.</>
            )}
          </p>
        ) : null}
        {left.length ? (
          <p class="announce__line announce__remain">
            {left.map((p, i) => (
              <span key={p.id}>
                {i > 0 ? (i === left.length - 1 ? " and " : ", ") : null}
                <Who f={f} id={p.id} cap={i === 0} />
              </span>
            ))}{" "}
            {left.length === 1 ? "remains" : "remain"}.
          </p>
        ) : null}
      </div>
      <div class="announce__actions">
        <button
          class="btn btn--quiet btn--small"
          onClick={() => {
            game.table.value = true;
            game.dismissAnnouncement();
          }}
        >
          <Glyph name="table" size={12} />
          The table
        </button>
        <Dismiss game={game} />
      </div>
    </div>
  );
}

function RunPlate({ game, f, a }: { game: Game; f: Frame; a: A }) {
  const them = themOf(f, a);
  const run = them?.training ?? f.rival?.training;
  const home = a.home !== null ? f.bodies.find((b) => b.id === a.home) ?? null : null;
  const known = run && run.required_ticks !== null && run.progress_ticks !== null;
  return (
    <div class={`announce${a.wins ? " announce--wins" : ""}${plOf(them)}`} role="alert" key={a.id}>
      <span class="announce__mark" aria-hidden="true">
        <Sigil tier={them?.model.tier ?? f.rival?.model.tier ?? 1} side="rival" size={22} next={{ tier: a.targetTier, progress: null }} />
      </span>
      <div class="announce__body">
        <div class="announce__kicker label">
          {isTable(f) && them ? <Mark slot={asSlot(them.colour)} size={9} /> : null} {theirName(them)} has begun training
        </div>
        <div class="announce__title">{a.targetName}</div>
        <p class="announce__line">
          {a.wins ? "If it finishes, it wins the match. " : null}
          {known
            ? `It needs ${fmtDuration(run!.required_ticks! - run!.progress_ticks!)} of training.`
            : home
              ? `Its progress is hidden until you survey ${home.name}.`
              : "Its progress is hidden until you find and survey its homeworld."}
        </p>
      </div>
      <div class="announce__actions">
        {home ? (
          <button
            class="btn btn--quiet btn--small"
            onClick={() => {
              game.focus(home.id);
              game.dismissAnnouncement();
            }}
          >
            Show {home.name}
            <Glyph name="arrow" size={12} />
          </button>
        ) : null}
        <Dismiss game={game} />
      </div>
    </div>
  );
}

/** The sim's start sentence minus the part the title already says ("Ascension began on X."). */
function afterSite(line: string | null): string | null {
  if (!line) return null;
  const rest = line.replace(/^Ascension began on [^.]+\.\s*/, "").trim();
  return rest || null;
}

function AscensionPlate({ game, f, a }: { game: Game; f: Frame; a: A }) {
  const theirs = a.side === "rival";
  const site = a.site !== null ? f.bodies.find((b) => b.id === a.site) ?? null : null;
  const them = theirs ? themOf(f, a) : null;
  const asc = ascensions(f).find((x) => x.side === a.side && (!them || x.player === undefined || x.player === them.id)) ?? null;
  // the sim's sentence, from the event that started it (or, after a reload, the log)
  const said = a.line ?? latestAscensionNote(game.log.value, a.side, them?.id)?.text ?? null;
  const rest = afterSite(said);
  const run = theirs ? null : f.training;
  const who = theirs ? theirName(them) : "Your model";
  const tier = theirs ? them?.model.tier ?? f.rival?.model.tier ?? 4 : f.model.tier;
  return (
    <>
    <div class="asc-veil" aria-hidden="true" key={`veil${a.id}`} />
    <div class={`announce announce--ascension announce--${a.side}${plOf(them)}`} role="alert" key={a.id}>
      <span class="announce__mark" aria-hidden="true">
        <Sigil tier={Math.max(tier, 4)} side={theirs ? "rival" : "you"} size={44} next={{ tier: 5, progress: null }} draw />
      </span>
      <div class="announce__body">
        <div class="announce__kicker label">
          {theirs && isTable(f) && them ? <Mark slot={asSlot(them.colour)} size={9} /> : null} {who} {theirs ? "has begun its" : "has begun the"}{" "}
          <Term k="ascension">ascension</Term>
        </div>
        <div class="announce__title">{site ? `On ${site.name}` : a.targetName}</div>
        {rest ? <p class="announce__line announce__line--sim">{rest}</p> : null}
        <p class="announce__line">
          {theirs ? (
            <>
              If it completes, {who} wins the match.{" "}
              {asc && asc.remaining !== null ? (
                <>
                  It needs <span class="num">{fmtDuration(asc.remaining)}</span> of channelling.
                </>
              ) : (
                "How far along it is stays hidden; the site does not."
              )}
            </>
          ) : run ? (
            <>
              Complete it and you win. Keep <span class="num">{fmtInt(run.required_throughput)}</span> throughput for it,
              and {site ? site.name : "the site"} connected, for <span class="num">{fmtDuration(run.required_ticks - run.progress_ticks)}</span>.
            </>
          ) : null}
        </p>
      </div>
      <div class="announce__actions">
        {site ? (
          <button
            class="btn btn--quiet btn--small"
            onClick={() => {
              game.focus(site.id);
              game.dismissAnnouncement();
            }}
          >
            Show {site.name}
            <Glyph name="arrow" size={12} />
          </button>
        ) : null}
        <button class="icon-btn" onClick={() => game.dismissAnnouncement()} aria-label="Dismiss" data-tip="Dismiss">
          <Glyph name="close" size={13} />
        </button>
      </div>
    </div>
    </>
  );
}

/**
 * While an ascension is under way and no plate is showing, a slim tracker
 * per side: whose, where, how far, and whether it is channelling or
 * interrupted (and why, in the sim's words).
 */
function AscensionTrack({ game, f }: { game: Game; f: Frame }) {
  const all = ascensions(f);
  if (all.length === 0 || f.match.outcome) return null;
  return (
    <div class="asc-track" role="status" aria-live="polite">
      {all.map((a) => (
        <TrackRow key={`${a.side}${a.player ?? ""}`} game={game} f={f} a={a} />
      ))}
    </div>
  );
}

function TrackRow({ game, f, a }: { game: Game; f: Frame; a: Ascension }) {
  const theirs = a.side === "rival";
  const them = theirs ? themOf(f, a) : null;
  const who = theirs ? theirName(them) : "You";
  const note = latestAscensionNote(game.log.value, a.side, them?.id);
  const run = theirs ? them?.training ?? f.rival?.training ?? null : f.training;
  const why = a.stalled ? runInterruption(run, note) : null;
  const tier = theirs ? them?.model.tier ?? f.rival?.model.tier ?? 4 : f.model.tier;
  const state = a.stalled ? "interrupted" : "channelling";
  const tip = `${who} ${theirs ? "is" : "are"} ascending${a.site ? ` on ${a.site.name}` : ""}: ${state}${
    a.remaining !== null ? `, ${fmtEta(a.remaining)} left` : ", progress unknown"
  }.${why ? ` ${why}` : ""}`;
  return (
    <div class={`asc-row asc-row--${a.side}${a.stalled ? " is-stalled" : ""}${plOf(them)}`} data-tip={tip}>
      <Sigil tier={Math.max(4, tier)} side={theirs ? "rival" : "you"} size={18} next={{ tier: 5, progress: a.progress }} />
      <span class="asc-row__who">
        <span class="asc-row__name">
          {theirs && them && isTable(f) ? <Mark slot={asSlot(them.colour)} size={8} /> : null} {who}
        </span>
        <span class="asc-row__where">{a.site ? `on ${a.site.name}` : "ascending"}</span>
      </span>
      <span class="asc-row__bar" aria-hidden="true">
        {a.progress !== null ? <i style={{ width: `${(a.progress * 100).toFixed(1)}%` }} /> : <i class="is-unknown" />}
      </span>
      <span class={`asc-row__state${a.stalled ? " t-alert" : ""}`}>
        {a.stalled ? (why ?? "interrupted") : a.remaining !== null ? <span class="num">{fmtEta(a.remaining)}</span> : "progress unknown"}
      </span>
      {a.site ? (
        <button class="icon-btn asc-row__go" onClick={() => game.focus(a.site!.id)} aria-label={`Show ${a.site.name}`} data-tip={`Show ${a.site.name}`}>
          <Glyph name="arrow" size={12} />
        </button>
      ) : null}
    </div>
  );
}
