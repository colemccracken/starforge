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
 * None pauses the game. The plate says what happened and what it means;
 * the advisor line beneath says what can be done about it, so the two never
 * repeat each other.
 */
import { useEffect } from "preact/hooks";
import type { Announcement as A, Game } from "../game/game";
import type { Frame } from "../sim/contract";
import { fmtDuration, fmtEta, fmtInt } from "../lib/format";
import { ascensions, latestAscensionNote, runInterruption, type Ascension } from "../lib/ascension";
import { fallenCapital, hasForces, isCapital, manifest, origins, relocations } from "../lib/war";
import { ForcesInline } from "./Forecast";
import { SalvoPlate, SalvoTrack } from "./Strike";
import { Cost } from "./bits";
import { Glyph } from "./Glyph";
import { Sigil } from "./Sigil";
import { Term } from "./bits";

const STAY_MS = 9000;
const ASCENSION_STAY_MS = 15000;
const INCOMING_STAY_MS = 20000;
const IMPACT_STAY_MS: Record<NonNullable<A["impact"]>["result"], number> = { destroyed: 14000, crippled: 10000, stopped: 7000, disarmed: 7000 };

export function Announcement({ game }: { game: Game }) {
  const a = game.announcement.value;
  const f = game.frame.value;
  useEffect(() => {
    // a collapse stays until dismissed: it is the gravest state, and the top bar keeps its clock
    if (!a || a.kind === "collapse" || a.kind === "salvo") return;
    const id = setTimeout(
      () => {
        if (game.announcement.peek()?.id === a.id) game.dismissAnnouncement();
      },
      a.kind === "ascension" ? ASCENSION_STAY_MS : a.kind === "incoming" ? INCOMING_STAY_MS : a.kind === "impact" && a.impact ? IMPACT_STAY_MS[a.impact.result] : STAY_MS,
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
  const counts = i.stopped !== null && i.of !== null ? `${i.stopped} of ${i.of}` : null;
  if (i.result === "stopped" || i.result === "disarmed") {
    return (
      <div class={`announce announce--impact announce--stopped${mine ? " announce--mine" : ""}`} role="status" key={a.id}>
        <span class="announce__mark" aria-hidden="true">
          <Glyph name="intercept" size={20} />
        </span>
        <div class="announce__body">
          <div class="announce__kicker label">
            {i.result === "disarmed" ? "Salvo disarmed" : mine ? "Your salvo was stopped" : `${f.rival?.name ?? "The rival"}'s salvo was stopped`}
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
    <div class={`announce announce--impact announce--${i.result}${mine ? " announce--mine" : " announce--theirs"}`} role="alert" key={a.id}>
      <span class="announce__mark" aria-hidden="true">
        <Glyph name={dead ? "dead" : "salvo"} size={dead ? 30 : 22} />
      </span>
      <div class="announce__body">
        <div class="announce__kicker label">
          {mine ? "Your strike landed" : `${f.rival?.name ?? "The rival"}'s strike landed`}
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
  return (
    <div class={`announce announce--incoming${cap ? " announce--wins" : ""}`} role="alert" key={a.id}>
      <span class="announce__mark" aria-hidden="true">
        <Glyph name="fleet" size={22} />
      </span>
      <div class="announce__body">
        <div class="announce__kicker label">{f.rival?.name ?? "The rival"} fleet inbound</div>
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
  const c = yours ? f.collapse : f.rival?.collapse ?? null;
  if (!c) return null;
  const left = Math.max(0, c.remaining_ticks - (game.clock.value - f.tick));
  const fallen = fallenCapital(f, game.log.value, a.side);
  const who = yours ? "Your" : `${f.rival?.name ?? "The rival"}'s`;
  return (
    <div class={`announce announce--collapse announce--${a.side}`} role="alert" key={a.id}>
      <span class="announce__mark" aria-hidden="true">
        <Glyph name="collapse" size={26} />
      </span>
      <div class="announce__body">
        <div class="announce__kicker label">{who} capital has fallen</div>
        <div class="announce__title">
          <span class="num">{fmtEta(left)}</span> {yours ? "to recover" : "for them to recover"}
        </div>
        {a.line ? <p class="announce__line announce__line--sim">{a.line}</p> : null}
        {yours ? <WaysOut game={game} f={f} fallen={fallen} /> : (
          <p class="announce__line">
            {fallen ? `Hold ${fallen.name}: if they neither retake it nor move their capital in time, they are defeated.` : "If they neither retake their capital nor move it in time, they are defeated."}
          </p>
        )}
      </div>
      <div class="announce__actions">
        <Dismiss game={game} />
      </div>
    </div>
  );
}

/** Retake the fallen seat, or move the capital: what each costs and takes, from the frame. */
function WaysOut({ game, f, fallen }: { game: Game; f: Frame; fallen: ReturnType<typeof fallenCapital> }) {
  const rel = game.relocation.value;
  const moving = rel ? f.bodies.find((b) => b.id === rel.body) ?? null : null;
  const seats = relocations(f).slice(0, 2);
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
        ) : seats.length ? (
          <>
            <span class="way__what">
              Move the capital to {seats[0]!.name}
              <span class="way__cost way__cost--line">
                <Cost cost={seats[0]!.relocate!.cost} have={f.stockpiles} /> <span class="num">{fmtDuration(seats[0]!.relocate!.ticks)}</span>
              </span>
              {!seats[0]!.relocate!.enabled && seats[0]!.relocate!.reason ? <span class="way__why">{seats[0]!.relocate!.reason}</span> : null}
            </span>
            <button
              class="btn btn--small btn--quiet"
              onClick={() => {
                game.focus(seats[0]!.id);
                game.dismissAnnouncement();
              }}
            >
              Show
              <Glyph name="arrow" size={12} />
            </button>
          </>
        ) : (
          <span class="way__what">No world of yours can take the capital.</span>
        )}
      </li>
    </ol>
  );
}

function RunPlate({ game, f, a }: { game: Game; f: Frame; a: A }) {
  const rival = f.rival;
  const run = rival?.training;
  const home = a.home !== null ? f.bodies.find((b) => b.id === a.home) ?? null : null;
  const known = run && run.required_ticks !== null && run.progress_ticks !== null;
  return (
    <div class={`announce${a.wins ? " announce--wins" : ""}`} role="alert" key={a.id}>
      <span class="announce__mark" aria-hidden="true">
        <Sigil tier={rival?.model.tier ?? 1} side="rival" size={22} next={{ tier: a.targetTier, progress: null }} />
      </span>
      <div class="announce__body">
        <div class="announce__kicker label">{rival?.name ?? "The rival"} has begun training</div>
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
  const asc = ascensions(f).find((x) => x.side === a.side) ?? null;
  // the sim's sentence, from the event that started it (or, after a reload, the log)
  const said = a.line ?? latestAscensionNote(game.log.value, a.side)?.text ?? null;
  const rest = afterSite(said);
  const run = theirs ? null : f.training;
  const who = theirs ? f.rival?.name ?? "The rival" : "Your model";
  const tier = theirs ? f.rival?.model.tier ?? 4 : f.model.tier;
  return (
    <>
    <div class="asc-veil" aria-hidden="true" key={`veil${a.id}`} />
    <div class={`announce announce--ascension announce--${a.side}`} role="alert" key={a.id}>
      <span class="announce__mark" aria-hidden="true">
        <Sigil tier={Math.max(tier, 4)} side={theirs ? "rival" : "you"} size={44} next={{ tier: 5, progress: null }} draw />
      </span>
      <div class="announce__body">
        <div class="announce__kicker label">
          {who} {theirs ? "has begun its" : "has begun the"} <Term k="ascension">ascension</Term>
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
        <TrackRow key={a.side} game={game} f={f} a={a} />
      ))}
    </div>
  );
}

function TrackRow({ game, f, a }: { game: Game; f: Frame; a: Ascension }) {
  const theirs = a.side === "rival";
  const who = theirs ? f.rival?.name ?? "The rival" : "You";
  const note = latestAscensionNote(game.log.value, a.side);
  const run = theirs ? f.rival?.training ?? null : f.training;
  const why = a.stalled ? runInterruption(run, note) : null;
  const tier = theirs ? f.rival?.model.tier ?? 4 : f.model.tier;
  const state = a.stalled ? "interrupted" : "channelling";
  const tip = `${who} ${theirs ? "is" : "are"} ascending${a.site ? ` on ${a.site.name}` : ""}: ${state}${
    a.remaining !== null ? `, ${fmtEta(a.remaining)} left` : ", progress unknown"
  }.${why ? ` ${why}` : ""}`;
  return (
    <div class={`asc-row asc-row--${a.side}${a.stalled ? " is-stalled" : ""}`} data-tip={tip}>
      <Sigil tier={Math.max(4, tier)} side={theirs ? "rival" : "you"} size={18} next={{ tier: 5, progress: a.progress }} />
      <span class="asc-row__who">
        <span class="asc-row__name">{who}</span>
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
