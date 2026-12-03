import { useEffect, useRef } from "preact/hooks";
import type { Body, Command, Frame } from "../sim/contract";
import type { Composer as ComposerState, Game } from "../game/game";
import { fmtDuration, fmtEta, fmtInt, isFree } from "../lib/format";
import { availableAt, forecastOf, forecastSides, incoming, leavesUnderFire, origins, partyToBattle, purposeOf, type Purpose } from "../lib/war";
import { asSlot, isTable, ownerName, playerOf } from "../lib/players";
import { HoldConfirm } from "./PreviewButton";
import { ForcesInline, ForecastView } from "./Forecast";
import { Glyph } from "./Glyph";
import { Mark } from "./Mark";
import { Cost, Label, Term } from "./bits";
import { StrikeComposer } from "./Strike";

const TITLE: Record<Purpose, (o: Body | null, t: Body) => string> = {
  attack: (_o, t) => `Attack ${t.name}`,
  relief: (_o, t) => `Relieve ${t.name}`,
  reinforce: (_o, t) => `Reinforce ${t.name}`,
  withdraw: (o, t) => `Withdraw ${o ? `from ${o.name} ` : ""}to ${t.name}`,
  flyby: (_o, t) => `Fly by ${t.name}`,
};

const SEND: Record<Purpose, string> = {
  attack: "Launch the attack",
  relief: "Send the relief",
  reinforce: "Send",
  withdraw: "Withdraw",
  flyby: "Send",
};

/** Orders that start a fight are held to send; the rest are a plain press. */
const FIGHTS: ReadonlySet<Purpose> = new Set<Purpose>(["attack", "relief"]);

/**
 * The fleet composer: one order, put together in the open. Where from, where
 * to, how many of each; then, from the sim's preview, when it lands, how the
 * fight goes stage by stage, and what it costs. Nothing here is computed: the
 * forecast, the travel time, the window and the reason are the sim's.
 */
export function Composer({ game }: { game: Game }) {
  const c = game.composer.value;
  const f = game.frame.value;
  const ref = useRef<HTMLDivElement>(null);
  const open = !!c;
  useEffect(() => {
    if (open) ref.current?.querySelector<HTMLElement>(".composer__focus")?.focus({ preventScroll: true });
  }, [open]);
  if (!c || !f) return null;
  if (c.kind === "strike") {
    const target = c.target === null ? null : f.bodies.find((b) => b.id === c.target) ?? null;
    const title = target ? `${c.yield === "destroy" ? "Destroy" : "Strike"} ${target.name}` : "Plan a strike";
    return (
      <div
        class={`composer composer--strike${c.yield === "destroy" ? " composer--destroy" : ""}${c.picking ? " composer--picking" : ""}`}
        ref={ref}
        role="dialog"
        aria-label={`Strategic strike: ${title}`}
      >
        <header class="composer__head">
          <Glyph name="salvo" size={15} class="composer__mark" />
          <div class="composer__titles">
            <Label>Strategic strike</Label>
            <h3 class="composer__title">{title}</h3>
          </div>
          <button class="icon-btn" onClick={() => game.closeComposer()} aria-label="Close strike order" data-tip="Close (Esc)">
            <Glyph name="close" size={14} />
          </button>
        </header>
        <div class="composer__body">
          <StrikeComposer game={game} frame={f} c={c} />
        </div>
      </div>
    );
  }
  const origin = c.origin === null ? null : f.bodies.find((b) => b.id === c.origin) ?? null;
  const target = c.target === null ? null : f.bodies.find((b) => b.id === c.target) ?? null;
  const purpose = purposeOf(f, c.origin, c.target);
  const title = purpose && target ? TITLE[purpose](origin, target) : "Send a fleet";
  return (
    <div
      class={`composer${purpose ? ` composer--${purpose}` : ""}${c.picking ? " composer--picking" : ""}`}
      ref={ref}
      role="dialog"
      aria-label={`Fleet order: ${title}`}
    >
      <header class="composer__head">
        <Glyph name="fleet" size={15} class="composer__mark" />
        <div class="composer__titles">
          <Label>Fleet order</Label>
          <h3 class="composer__title">{title}</h3>
        </div>
        <button class="icon-btn" onClick={() => game.closeComposer()} aria-label="Close fleet order" data-tip="Close (Esc)">
          <Glyph name="close" size={14} />
        </button>
      </header>
      <div class="composer__body">
        <Route game={game} frame={f} c={c} origin={origin} target={target} />
        {origin ? <Steppers game={game} frame={f} c={c} /> : null}
        {origin && target ? <Outcome game={game} frame={f} c={c} purpose={purpose} /> : null}
      </div>
    </div>
  );
}

function Route({ game, frame, c, origin, target }: { game: Game; frame: Frame; c: ComposerState; origin: Body | null; target: Body | null }) {
  const list = origins(frame).filter((o) => o.body.id !== c.target);
  const choosing = c.picking === "origin" || (origin === null && c.picking !== "target");
  return (
    <div class="route">
      <div class={`route__end${c.picking === "origin" ? " is-picking" : ""}`}>
        <span class="route__label label">From</span>
        {origin ? (
          <button class="route__world composer__focus" onClick={() => game.setComposer({ picking: c.picking === "origin" ? null : "origin" })}>
            <span class="route__name">{origin.name}</span>
            {origin.contest?.attacker === "you" ? <span class="route__note">your siege</span> : null}
          </button>
        ) : (
          <span class="route__pick composer__focus" tabIndex={-1}>
            Choose below or on the map
          </span>
        )}
      </div>
      {choosing || list.length > 1 ? (
        <ul class="route__origins" aria-label="Worlds with forces">
          {list.length === 0 ? <li class="muted small">No world of yours has forces to send.</li> : null}
          {list.map((o) => (
            <li key={o.body.id}>
              <button
                class={`origin${o.body.id === c.origin ? " is-on" : ""}`}
                aria-pressed={o.body.id === c.origin}
                onClick={() => game.setComposer({ origin: o.body.id, picking: c.target === null ? "target" : null })}
              >
                <span class="origin__name">{o.body.name}</span>
                {o.besieging ? <span class="origin__note">siege</span> : null}
                <ForcesInline forces={o.forces} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div class={`route__end${c.picking === "target" ? " is-picking" : ""}`}>
        <span class="route__label label">To</span>
        {target ? (
          <button class="route__world" onClick={() => game.setComposer({ picking: c.picking === "target" ? null : "target" })}>
            <span class="route__name">{target.name}</span>
            <TargetNote frame={frame} target={target} />
          </button>
        ) : (
          <button class="route__pick-btn" onClick={() => game.setComposer({ picking: "target" })}>
            <Glyph name="mark" size={12} />
            {c.picking === "target" ? "Pick a world on the map" : "Pick on the map"}
          </button>
        )}
      </div>
    </div>
  );
}

function Steppers({ game, frame, c }: { game: Game; frame: Frame; c: ComposerState }) {
  const have = availableAt(frame, c.origin);
  const row = (key: "ships" | "troops", name: string, glyph: "warship" | "ground_force") => {
    const n = c[key];
    const max = have[key];
    return (
      <div class="stepper" role="group" aria-label={name}>
        <Glyph name={glyph} size={14} class="stepper__glyph" />
        <span class="stepper__name">{name}</span>
        <button class="icon-btn stepper__btn" aria-label={`One fewer ${name.toLowerCase()}`} disabled={n <= 0} onClick={() => game.setComposer({ [key]: n - 1 })}>
          <Glyph name="minus" size={12} />
        </button>
        <span class="num stepper__n" aria-live="polite">
          {fmtInt(n)}
        </span>
        <button class="icon-btn stepper__btn" aria-label={`One more ${name.toLowerCase()}`} disabled={n >= max} onClick={() => game.setComposer({ [key]: n + 1 })}>
          <Glyph name="plus" size={12} />
        </button>
        <button class="stepper__all" disabled={n === max} onClick={() => game.setComposer({ [key]: max })}>
          of <span class="num">{fmtInt(max)}</span>
        </button>
      </div>
    );
  };
  return (
    <div class="steppers">
      {row("ships", "Warships", "warship")}
      {row("troops", "Ground forces", "ground_force")}
    </div>
  );
}

function Outcome({ game, frame, c, purpose }: { game: Game; frame: Frame; c: ComposerState; purpose: Purpose | null }) {
  if (c.origin === null || c.target === null) return null;
  if (c.ships + c.troops === 0) return <p class="reason">Choose what to send.</p>;
  const cmd: Command = { type: "send_fleet", origin: c.origin, target: c.target, ships: c.ships, troops: c.troops };
  const res = game.previewCommand(cmd);
  if (!res.ok) return <p class="reason">{res.message}</p>;
  const p = res.preview;
  const forecast = p.enabled ? forecastOf(p.forecast) : null;
  const fights = !!purpose && FIGHTS.has(purpose);
  const target0 = frame.bodies.find((b) => b.id === c.target) ?? null;
  const origin0 = frame.bodies.find((b) => b.id === c.origin) ?? null;
  // joining a battle the viewer fights in (stage 12): the engine forecasts that stage from the next round
  const joining = !!target0 && partyToBattle(target0, frame.you);
  // a fight has a forecast, and the sim's sentence under it says the rest; a plain move has the sim's detail
  const shown = forecast && (fights || joining) ? forecast : null;
  // leaving a battle you defend: the attackers fire one parting volley at what leaves
  const underFire = !!origin0 && leavesUnderFire(origin0, frame.you);
  const label = purpose ? SEND[purpose] : "Send";
  const t = game.clock.value - frame.tick;
  const id = `composer-${c.origin}-${c.target}`;
  // a rival fleet bound for the same world: which lands first
  const theirs = purpose === "reinforce" || purpose === "relief" ? incoming(frame).find((i) => i.body.id === c.target) ?? null : null;
  const race = theirs ? theirs.transit.arrive_tick - frame.tick : null;
  const whose = theirs ? ownerName(frame, "rival", theirs.transit.owner_id) : "the rival";
  const target = frame.bodies.find((b) => b.id === c.target) ?? null;
  // at a table, name whom each stage is fought against (a three-party siege has two)
  const sideIds = target && purpose && isTable(frame) ? forecastSides(target, purpose) : null;
  const sides = sideIds ? { orbit: playerOf(frame, sideIds.orbit), surface: playerOf(frame, sideIds.surface) } : null;
  return (
    <>
      {p.ticks !== null ? (
        <div class="arrival">
          <Glyph name="clock" size={14} />
          <span class="arrival__line">
            {purpose === "flyby" ? "Over the world in " : "Lands in "}
            <span class="num arrival__n">{fmtEta(p.ticks)}</span>
          </span>
          {race !== null && p.ticks !== null ? (
            <span class={`arrival__race${p.ticks < race ? " is-first" : " is-late"}`}>
              {p.ticks < race ? (
                <>
                  <span class="num">{fmtEta(race - p.ticks)}</span> before {whose}&rsquo;s fleet
                </>
              ) : (
                <>
                  After {whose}&rsquo;s fleet, which lands in <span class="num">{fmtEta(race)}</span>
                </>
              )}
            </span>
          ) : null}
          {p.window ? (
            <span class="arrival__window">
              or <span class="num">{fmtDuration(p.window.best_ticks)}</span> if sent in <span class="num">{fmtEta(Math.max(0, p.window.wait_ticks - t))}</span>
            </span>
          ) : null}
        </div>
      ) : null}
      {shown ? (
        <ForecastView
          forecast={shown}
          joining={joining}
          purpose={purpose!}
          fleet={c}
          sides={sides}
          steer={target ? <SurveyFirst game={game} frame={frame} target={target} said={shown.summary} /> : null}
        />
      ) : null}
      {p.detail && !shown ? <p class="composer__detail">{p.detail}</p> : null}
      {underFire ? (
        <p class="composer__detail composer__detail--fire">
          <Glyph name="battle" size={12} /> Leaving the battle at {origin0!.name}: what leaves takes one <Term k="retreat">parting volley</Term> from{" "}
          {playerOf(frame, origin0!.contest?.engagement?.attacker.id)?.name ?? "the attackers"}.
        </p>
      ) : null}
      {!p.enabled && p.reason ? (
        <p class="reason" id={`${id}-reason`}>
          {p.reason}
        </p>
      ) : null}
      <div class="composer__send">
        {!isFree(p.cost) ? <Cost cost={p.cost} have={frame.stockpiles} /> : <span />}
        {fights ? (
          <HoldConfirm
            class={`btn ${purpose === "attack" ? "btn--hostile btn--assault" : "btn--empire"}`}
            onGo={() => game.sendComposer()}
            note="Flights cannot be recalled."
            id={id}
            enabled={p.enabled}
            describedBy={!p.enabled && p.reason ? `${id}-reason` : undefined}
          >
            <Glyph name="fleet" size={14} />
            {label}
          </HoldConfirm>
        ) : (
          <button
            type="button"
            class="btn btn--empire"
            aria-disabled={!p.enabled}
            aria-describedby={!p.enabled && p.reason ? `${id}-reason` : undefined}
            onClick={() => {
              if (p.enabled) game.sendComposer();
            }}
          >
            <Glyph name="fleet" size={14} />
            {label}
          </button>
        )}
      </div>
    </>
  );
}

/** Whose the target is, beside its name: yours, unheld, or its holder (and, at a table, who besieges it). */
function TargetNote({ frame, target }: { frame: Frame; target: Body }) {
  const table = isTable(frame);
  if (target.owner === "you") return <span class="route__note">yours</span>;
  if (target.owner !== "rival") return <span class="route__note">{target.contest && table ? `unheld · ${ownerName(frame, "rival", target.contest.attacker_id)} in orbit` : "unheld"}</span>;
  const holder = playerOf(frame, target.owner_id);
  const c = target.contest;
  const besieger = c && c.attacker !== "you" && c.attacker_id !== target.owner_id ? playerOf(frame, c.attacker_id) : null;
  if (!table || !holder) return <span class="route__note">{ownerName(frame, "rival", target.owner_id, "rival")}</span>;
  return (
    <span class={`route__note pl-${asSlot(holder.colour)}`}>
      <Mark slot={asSlot(holder.colour)} size={8} /> {holder.name}
      {besieger ? (
        <span class={`route__besieger pl-${asSlot(besieger.colour)}`}>
          {" · "}
          <Mark slot={asSlot(besieger.colour)} size={8} /> {besieger.name} in orbit
        </span>
      ) : null}
    </span>
  );
}

/**
 * A defence never seen: the forecast cannot be trusted, so the composer says
 * how to learn it. A survey probe when the frame offers one (a plain order),
 * or the probe already on its way. The words are the sim's when its sentence
 * already says to survey (`said`); otherwise the contract's rule: a survey,
 * or sensor cover, shows a world's defences.
 */
function SurveyFirst({ game, frame, target, said }: { game: Game; frame: Frame; target: Body; said: string }) {
  const flying = frame.transits.some((t) => t.owner === "you" && t.kind === "survey" && t.destination === target.id);
  const s = target.survey;
  if (flying)
    return (
      <p class="steer__line">
        <Glyph name="probe" size={12} /> A probe is on its way to {target.name}; this forecast fills in when it arrives.
      </p>
    );
  const told = /survey/i.test(said);
  return (
    <>
      {!told || !s ? (
        <p class="steer__line">
          <Glyph name="sensor" size={12} />
          {s ? `Survey ${target.name} to see what defends it before you commit.` : `A survey, or a world of yours with ${target.name} in sensor range, shows what defends it.`}
        </p>
      ) : null}
      {s ? (
        <div class="steer__act">
          <button
            type="button"
            class="btn btn--small btn--primary"
            aria-disabled={!s.enabled}
            onClick={() => {
              if (s.enabled) game.command({ type: "survey", target: target.id });
            }}
          >
            <Glyph name="probe" size={12} />
            Send a survey probe
          </button>
          <span class="muted small">
            <span class="num">{fmtDuration(s.ticks)}</span>
          </span>
          {!isFree(s.cost) ? <Cost cost={s.cost} have={frame.stockpiles} /> : null}
          {!s.enabled && s.reason ? <span class="reason">{s.reason}</span> : null}
        </div>
      ) : null}
    </>
  );
}
