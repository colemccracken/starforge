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
 *    reinforce. It leaves when the fleet lands or after a while.
 *  - A side lost its capital: the gravest plate. The countdown, the sim's
 *    sentence and the two ways out (retake it, or move the capital), with
 *    their costs and times from the frame. It stays until dismissed; the top
 *    bar keeps the countdown either way.
 *
 *  - The rival launched a strategic strike at one of your worlds: the
 *    heaviest plate. What is coming, what the world stops now, and each
 *    answer the frame offers with whether it finishes in time. It stays until
 *    dismissed or the salvo lands; a calm countdown row stays either way.
 *  - A salvo arrived: a world destroyed (a real beat, then a dead body for
 *    the rest of the match), crippled, or the salvo stopped ("2 of 2").
 *
 *  - At a table, public news about the others: a player is defeated (their
 *    worlds go back to remnants and the table strikes them out), or another
 *    player's capital fell (whose, who took it, and their clock).
 *
 * Every plate about an opponent names that player by id, with their mark,
 * and wears their colour (a .pl-N class rebinds the rival tokens).
 *
 * None pauses the game. The plate says what happened and what it means;
 * the advisor line beneath says what can be done about it, so the two never
 * repeat each other.
 */
import { useEffect } from "preact/hooks";
import type { Announcement as A, Game } from "../game/game";
import type { Frame, Player } from "../sim/contract";
import { MATERIAL_WORD, fmtClock, fmtDuration, fmtEta, fmtInt } from "../lib/format";
import { ascensions, latestAscensionNote, runInterruption, type Ascension } from "../lib/ascension";
import { asSlot, isTable, its, playerOf } from "../lib/players";
import { capitalMove, fallenCapital, fallenCapitalOf, hasForces, isCapital, manifest, origins } from "../lib/war";
import { ForcesInline } from "./Forecast";
import { SalvoPlate, SalvoTrack } from "./Strike";
import { Cost } from "./bits";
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
    // a collapse stays until dismissed: it is the gravest state, and the top bar keeps its clock.
    // At a table another player's collapse is news unless you took the seat: it leaves like news (its seat chip keeps the clock).
    const f0 = game.frame.peek();
    const news = !!a && a.kind === "collapse" && a.side === "rival" && !!f0 && isTable(f0) && fallenOf(f0, game.log.peek(), themOf(f0, a))?.owner !== "you";
    if (!a || (a.kind === "collapse" && !news) || a.kind === "salvo") return;
    const id = setTimeout(
      () => {
        if (game.announcement.peek()?.id === a.id) game.dismissAnnouncement();
      },
      a.kind === "ascension"
        ? ASCENSION_STAY_MS
        : a.kind === "incoming"
          ? INCOMING_STAY_MS
          : a.kind === "defeat" || a.kind === "collapse"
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
  else if (a.kind === "collapse") plate = <CollapsePlate game={game} f={f} a={a} />;
  else if (a.kind === "defeat") plate = <DefeatPlate game={game} f={f} a={a} />;
  else if (a.kind === "fell") plate = <FellPlate game={game} f={f} a={a} />;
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

/** A rival fleet in sight, bound for one of your worlds. */
function IncomingPlate({ game, f, a }: { game: Game; f: Frame; a: A }) {
  const t = f.transits.find((x) => x.id === a.transit);
  const body = f.bodies.find((b) => b.id === a.body);
  if (!t || !body) return null;
  const eta = Math.max(0, t.arrive_tick - game.clock.value);
  const cap = isCapital(f, body);
  const theirs = t.forces && hasForces(t.forces) ? t.forces : null;
  const yours = body.forces && hasForces(body.forces) ? body.forces : null;
  const from = origins(f).filter((o) => !o.besieging && o.body.id !== body.id && o.forces.ships > 0);
  const them = themOf(f, { player: a.player ?? t.owner_id });
  const table = isTable(f);
  return (
    <div class={`announce announce--incoming${cap ? " announce--wins" : ""}${plOf(them)}`} role="alert" key={a.id}>
      <span class="announce__mark" aria-hidden="true">
        <Glyph name="fleet" size={22} />
      </span>
      <div class="announce__body">
        <div class="announce__kicker label">
          {table && them ? <Mark slot={asSlot(them.colour)} size={9} /> : null} {theirName(them)} fleet inbound
        </div>
        <div class="announce__title">
          {body.name}
          {cap ? <span class="announce__sub">, your capital</span> : null}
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

/** A side lost its capital: the countdown, the sim's sentence, the two ways out. */
function CollapsePlate({ game, f, a }: { game: Game; f: Frame; a: A }) {
  const yours = a.side === "you";
  const them = yours ? null : themOf(f, a);
  const c = yours ? f.collapse : them?.collapse ?? f.rival?.collapse ?? null;
  if (!c) return null;
  const left = Math.max(0, c.remaining_ticks - (game.clock.value - f.tick));
  const fallen = yours ? fallenCapital(f, game.log.value, "you") : fallenOf(f, game.log.value, them);
  const who = yours ? "Your" : `${theirName(them)}'s`;
  // what the collapse costs while it runs, in the sim's words (not repeated when its sentence already said it)
  const penalty = yours && f.collapse?.penalty && !(a.line ?? "").includes(f.collapse.penalty) ? f.collapse.penalty : null;
  return (
    <div class={`announce announce--collapse announce--${a.side}${plOf(them)}`} role="alert" key={a.id}>
      <span class="announce__mark" aria-hidden="true">
        <Glyph name="collapse" size={26} />
      </span>
      <div class="announce__body">
        <div class="announce__kicker label">{who} capital has fallen</div>
        <div class="announce__title">
          <span class="num">{fmtEta(left)}</span> {yours ? "to recover" : "for them to recover"}
        </div>
        {a.line ? <p class="announce__line announce__line--sim">{a.line}</p> : null}
        {penalty ? <p class="announce__line announce__penalty">Until then: {penalty}</p> : null}
        {yours && isTable(f) && fallen && fallen.owner !== "you" && fallen.owner_id !== null ? (
          <p class="announce__line">
            <Who f={f} id={fallen.owner_id} cap /> holds {fallen.name} now.
          </p>
        ) : null}
        {yours ? <WaysOut game={game} f={f} fallen={fallen} /> : (
          <p class="announce__line">
            {fallen && fallen.owner === "you"
              ? `Hold ${fallen.name}: if they neither retake it nor move their capital in time, they are defeated.`
              : fallen && fallen.owner_id !== null
                ? (
                    <>
                      <Who f={f} id={fallen.owner_id} cap /> holds {fallen.name}. If they neither retake it nor move their capital in time, they are defeated.
                    </>
                  )
                : "If they neither retake their capital nor move it in time, they are defeated."}
          </p>
        )}
      </div>
      <div class="announce__actions">
        <Dismiss game={game} />
      </div>
    </div>
  );
}

/** An opponent's fallen seat: by player id at a table (the log's `target_id`), else the duel's rule. */
function fallenOf(f: Frame, log: Parameters<typeof fallenCapital>[1], them: Player | null): ReturnType<typeof fallenCapital> {
  if (them && isTable(f)) return fallenCapitalOf(f, log, them.id)?.body ?? null;
  return fallenCapital(f, log, "rival");
}

/** Retake the fallen seat, or move the capital: what each costs and takes, from the frame. */
function WaysOut({ game, f, fallen }: { game: Game; f: Frame; fallen: ReturnType<typeof fallenCapital> }) {
  const rel = game.relocation.value;
  const moving = rel ? f.bodies.find((b) => b.id === rel.body) ?? null : null;
  const move = capitalMove(f);
  // a move that would seat after the countdown ends is no way out
  const left = f.collapse ? Math.max(0, f.collapse.remaining_ticks - (game.clock.value - f.tick)) : null;
  const late = !!move && !rel && left !== null && move.body.relocate!.ticks > left;
  const attack = fallen?.assault ?? null;
  // a fleet at a siege can only withdraw home, so only a free reserve can strike back
  const strike = origins(f).some((o) => o.forces.ships > 0 && !o.besieging);
  return (
    <ol class="ways">
      <li class="way">
        <span class="way__n num">1</span>
        <span class="way__what">
          Retake {fallen ? fallen.name : "the capital"}
          {!strike ? (
            <span class="way__cost"> · no warships to send</span>
          ) : attack && attack.forces.ships + attack.forces.troops > 0 ? (
            <span class="way__cost">
              {" · "}
              {manifest(attack.forces)} can reach it in <span class="num">{fmtDuration(attack.ticks)}</span>
            </span>
          ) : null}
        </span>
        {fallen && strike && !f.match.outcome ? (
          <button
            class="btn btn--small btn--hostile"
            onClick={() => {
              game.openComposer({ target: fallen.id });
              game.dismissAnnouncement();
            }}
          >
            Attack…
          </button>
        ) : null}
      </li>
      <li class="way">
        <span class="way__n num">2</span>
        {moving && rel ? (
          <span class="way__what">
            Moving the capital to {moving.name}: seated in{" "}
            <span class="num">{fmtEta(Math.max(0, rel.ticks - (game.clock.value - rel.from)))}</span>
          </span>
        ) : move ? (
          <>
            <span class="way__what">
              Move the capital to {move.body.name}
              {move.suggested ? <span class="way__pick" data-tip="Affordable now, and the farthest from hostile forces">safest you can afford</span> : null}
              <span class="way__cost way__cost--line">
                <Cost cost={move.body.relocate!.cost} have={f.stockpiles} /> <span class="num">{fmtDuration(move.body.relocate!.ticks)}</span>
              </span>
              {late ? (
                <span class="way__why">
                  Seats in <span class="num">{fmtDuration(move.body.relocate!.ticks)}</span>, after the <span class="num">{fmtEta(left!)}</span> left: command would
                  collapse first.
                </span>
              ) : move.cover ? (
                <span class="way__why way__why--cover">
                  Short <span class="num">{fmtInt(move.cover.short)}</span> {MATERIAL_WORD[move.cover.material]}: the exchange can buy it for{" "}
                  <span class="num">{fmtInt(move.cover.price)}</span> {MATERIAL_WORD[move.cover.offer.give]}.
                </span>
              ) : !move.body.relocate!.enabled && move.body.relocate!.reason ? (
                <span class="way__why">{move.body.relocate!.reason}</span>
              ) : null}
            </span>
            {move.cover && !late ? (
              <button
                class="btn btn--small"
                onClick={() => {
                  game.openExchange({ give: move.cover!.offer.give, get: move.cover!.material, amount: move.cover!.short });
                  game.focus(move.body.id);
                  game.dismissAnnouncement();
                }}
              >
                Exchange…
              </button>
            ) : (
              <button
                class="btn btn--small btn--quiet"
                onClick={() => {
                  game.focus(move.body.id);
                  game.dismissAnnouncement();
                }}
              >
                Show
                <Glyph name="arrow" size={12} />
              </button>
            )}
          </>
        ) : (
          <span class="way__what">No world of yours can take the capital.</span>
        )}
      </li>
    </ol>
  );
}

/**
 * A player is out (public at a table). Their mark is struck through, their
 * worlds go back to remnants on the map and the table strikes their row. Who
 * took their capital comes from the log when it says; who remains, from the
 * roster.
 */
function DefeatPlate({ game, f, a }: { game: Game; f: Frame; a: A }) {
  const them = a.player !== undefined ? playerOf(f, a.player) : null;
  if (!them || them.you) return null;
  const slot = asSlot(them.colour);
  const took = fallenCapitalTaker(f, game.log.value, them.id);
  // the captor is on the defeat itself (stage 8): whoever held the capital when the collapse ran out
  const out = [...game.log.value].reverse().find((e) => e.kind === "player_defeated" && e.actor_id === them.id) ?? null;
  const seat = took ? f.bodies.find((b) => b.id === took.body.id) ?? null : null;
  // (an older engine sent no captor: the log's taker, while it still holds the seat)
  const captor = out?.target_id ?? (seat && !seat.destroyed && took && seat.owner_id === took.by ? took.by : null);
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
          <span class="announce__who">{them.name}</span> is defeated
        </div>
        {said ? <p class="announce__line announce__line--sim">{said}</p> : null}
        <p class="announce__line">
          {captor !== null ? (
            <>
              <Who f={f} id={captor} cap /> {seat ? <>held {its(them)} capital, {seat.name}.</> : `held ${its(them)} capital.`}{" "}
            </>
          ) : seat?.destroyed ? (
            <>
              {cap(its(them))} capital, {seat.name}, was destroyed.{" "}
            </>
          ) : null}
          {cap(its(them))} worlds are remnants now, held by no one.
        </p>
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

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

/** Who took a player's capital and where, from the log (only when the sim named the loser). */
function fallenCapitalTaker(f: Frame, log: Parameters<typeof fallenCapitalOf>[1], id: number): { body: { id: number; name: string }; by: number } | null {
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i]!;
    if ((e.kind === "capital_lost" || e.kind === "foreign_capital_fell") && e.target_id === id && e.body !== null) {
      const b = f.bodies.find((x) => x.id === e.body);
      return b && e.actor_id !== null && e.actor_id !== undefined ? { body: b, by: e.actor_id } : null;
    }
  }
  return null;
}

/**
 * Another player's capital fell (public at a table): whose, who took it, and
 * the clock they now have, from their roster entry. Neither yours nor taken
 * by you: those have their own plates.
 */
function FellPlate({ game, f, a }: { game: Game; f: Frame; a: A }) {
  const body = a.body !== undefined ? f.bodies.find((b) => b.id === a.body) ?? null : null;
  if (!body) return null;
  const loser = a.player !== undefined ? playerOf(f, a.player) : null;
  const captor = a.by !== undefined && a.by !== null ? playerOf(f, a.by) : null;
  const left = loser?.collapse && !loser.defeated ? Math.max(0, loser.collapse.remaining_ticks - (game.clock.value - f.tick)) : null;
  return (
    <div class={`announce announce--fell${plOf(loser)}`} role="status" key={a.id}>
      <span class="announce__mark" aria-hidden="true">
        <Glyph name="collapse" size={20} />
      </span>
      <div class="announce__body">
        <div class="announce__kicker label">
          {loser ? (
            <>
              <Mark slot={asSlot(loser.colour)} size={9} /> {loser.name}&rsquo;s capital has fallen
            </>
          ) : (
            "A capital has fallen"
          )}
        </div>
        <div class="announce__title">
          {body.name}
          {captor ? (
            <span class="announce__sub">
              , taken by <Who f={f} id={captor.id} />
            </span>
          ) : null}
        </div>
        {!captor && a.line ? <p class="announce__line announce__line--sim">{a.line}</p> : null}
        {loser && left !== null ? (
          <p class="announce__line">
            {loser.name} has <span class="num">{fmtEta(left)}</span> to retake it or move its capital, or it is out.
          </p>
        ) : null}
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
