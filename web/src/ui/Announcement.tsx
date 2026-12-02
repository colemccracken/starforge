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
 * Neither pauses the game. The plate says what happened and what it means;
 * the advisor line beneath says what can be done about it, so the two never
 * repeat each other.
 */
import { useEffect } from "preact/hooks";
import type { Announcement as A, Game } from "../game/game";
import type { Frame } from "../sim/contract";
import { fmtDuration, fmtEta, fmtInt } from "../lib/format";
import { ascensions, interruptionReason, latestAscensionNote, type Ascension } from "../lib/ascension";
import { Glyph } from "./Glyph";
import { Sigil } from "./Sigil";
import { Term } from "./bits";

const STAY_MS = 9000;
const ASCENSION_STAY_MS = 15000;

export function Announcement({ game }: { game: Game }) {
  const a = game.announcement.value;
  const f = game.frame.value;
  useEffect(() => {
    if (!a) return;
    const id = setTimeout(
      () => {
        if (game.announcement.peek()?.id === a.id) game.dismissAnnouncement();
      },
      a.kind === "ascension" ? ASCENSION_STAY_MS : STAY_MS,
    );
    return () => clearTimeout(id);
  }, [a?.id]);
  if (!f) return null;
  if (!a) return <AscensionTrack game={game} f={f} />;
  return a.kind === "ascension" ? <AscensionPlate game={game} f={f} a={a} /> : <RunPlate game={game} f={f} a={a} />;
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
        <button class="icon-btn" onClick={() => game.dismissAnnouncement()} aria-label="Dismiss" data-tip="Dismiss">
          <Glyph name="close" size={13} />
        </button>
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
  const why = a.stalled ? interruptionReason(note) : null;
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
