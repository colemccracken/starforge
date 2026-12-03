/**
 * Strategic strikes: the arsenal and its warheads, the strike options on a
 * rival world, the strike composer (the fleet composer's drawer, the gravest
 * order in the game), salvos in flight, what they did, and the dead worlds
 * they leave. Every number and every sentence about what a strike does is the
 * sim's; this file arranges them and says who will see what.
 */
import type { Body, Command, Frame, SalvoResult, StrikeForecast, StrikeOption, StrikeYield } from "../sim/contract";
import type { Composer as ComposerState, Game } from "../game/game";
import { KIND_NAME, MATERIALS, MATERIAL_WORD, fmtDuration, fmtEta, fmtInt, isFree } from "../lib/format";
import {
  YIELDS,
  YIELD_NAME,
  arsenals,
  clampWarheads,
  inTime,
  oddsAt,
  optionFor,
  outgoingSalvos,
  incomingSalvos,
  salvoAnswers,
  strikeTargets,
  strikesExist,
  type Salvo,
  type SalvoAnswer,
} from "../lib/strike";
import { isStrikeForecast, known } from "../lib/war";
import { actorOf, asSlot, isTable, ownerName, playerOf } from "../lib/players";
import { Mark } from "./Mark";
import { purseFor } from "../lib/friction";
import { HoldConfirm } from "./PreviewButton";
import { Glyph } from "./Glyph";
import { Bar, Cost, Label, Term } from "./bits";

/** The sim's sentence for what a yield does, from any strike option the frame carries. */
export function yieldEffect(f: Pick<Frame, "bodies">, y: StrikeYield): string | null {
  for (const b of f.bodies) {
    const e = b.strike?.[y]?.effect;
    if (e) return e;
  }
  return null;
}

// ------------------------------------------------------------------ arsenal

/**
 * An arsenal as a rack: one slot per warhead it can hold, filled for each
 * finished warhead, the one being built drawn with its clock. Below it the
 * next warhead's cost and time, and the way to a strike.
 */
export function ArsenalBlock({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  const a = body.arsenal;
  if (!a) return null;
  const clock = game.clock.value;
  const building = a.remaining_ticks !== null;
  const left = building ? Math.max(0, a.remaining_ticks! - (clock - frame.tick)) : null;
  const done = building && a.build.ticks > 0 ? 1 - (left ?? 0) / a.build.ticks : 0;
  const slots = Math.max(a.capacity, a.warheads + (building ? 1 : 0));
  const purse = purseFor(frame, body.id);
  const targets = strikeTargets(frame);
  const over = !!frame.match.outcome;
  return (
    <div class="arsenal" aria-label="Strategic arsenal">
      <div class="arsenal__head">
        <Label>
          <Glyph name="strategic_arsenal" size={12} />
          <Term k="arsenal">Strategic arsenal</Term>
        </Label>
        <span class="arsenal__count">
          <span class="num">{fmtInt(a.warheads)}</span> of <span class="num">{fmtInt(a.capacity)}</span> warheads
        </span>
      </div>
      <ol class="rack" aria-label={`${a.warheads} of ${a.capacity} warheads ready${building ? ", one being built" : ""}`}>
        {Array.from({ length: slots }, (_, i) => {
          const ready = i < a.warheads;
          const forging = !ready && building && i === a.warheads;
          return (
            <li key={i} class={`rack__slot${ready ? " is-ready" : ""}${forging ? " is-forging" : ""}`}>
              <Glyph name="warhead" size={16} />
              {forging ? <i class="rack__fill" style={{ transform: `scaleY(${Math.max(0, Math.min(1, done))})` }} /> : null}
            </li>
          );
        })}
      </ol>
      {building ? (
        <div class="project arsenal__project">
          <div class="project__head">
            <span>Building a warhead</span>
            <span class="num">{fmtEta(left ?? 0)}</span>
          </div>
          <Bar value={done} tone="alert" />
        </div>
      ) : null}
      {!over ? (
        <div class="infra__action arsenal__build">
          <span class="infra__cost">
            <Cost cost={a.build.cost} have={purse.have} />
            <span class="infra__time">
              <Glyph name="clock" size={11} />
              <span class="num">{fmtDuration(a.build.ticks)}</span>
            </span>
          </span>
          {building ? (
            <HoldConfirm
              class="btn btn--small btn--quiet"
              onGo={() => game.command({ type: "cancel_warhead", body: body.id })}
              note="Nothing is refunded."
              id={`cancel-warhead-${body.id}`}
            >
              Cancel
            </HoldConfirm>
          ) : (
            <button
              type="button"
              class="btn btn--small"
              aria-disabled={!a.build.enabled}
              aria-describedby={!a.build.enabled && a.build.reason ? `warhead-${body.id}-reason` : undefined}
              onClick={() => {
                if (a.build.enabled) game.command({ type: "build_warhead", body: body.id });
              }}
            >
              <Glyph name="warhead" size={13} />
              Build a warhead
            </button>
          )}
        </div>
      ) : null}
      {!building && !a.build.enabled && a.build.reason && !over ? (
        <p class="reason" id={`warhead-${body.id}-reason`}>
          {a.build.reason}
        </p>
      ) : building ? (
        <p class="muted small">Cancelling refunds nothing.</p>
      ) : null}
      {a.warheads > 0 && !over ? (
        <div class="arsenal__strike">
          <button type="button" class="btn btn--small btn--hostile" onClick={() => game.openStrike({ origin: body.id })}>
            <Glyph name="salvo" size={13} />
            Plan a strike…
          </button>
          <span class="muted small">{targets.length ? `${targets.length} rival ${targets.length === 1 ? "world" : "worlds"} in reach.` : "Survey a rival world to strike it."}</span>
        </div>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------ interception

/**
 * A world's interception: what its defences stop of one salvo. Yours is
 * exact; a rival's is what your sensors see, or the last survey (marked).
 */
export function InterceptionLine({ frame, body, compact }: { frame: Frame; body: Body; compact?: boolean }) {
  if (body.destroyed || !known(body.interception) || !strikesExist(frame)) return null;
  const stale = body.owner !== "you" && !body.in_sensor_range;
  const n = body.interception;
  // a salvo's arrival is public, and refreshes everyone's knowledge of what it met
  const metBySalvo = stale && !!body.last_salvo && body.intel_tick === body.last_salvo.tick;
  return (
    <p class={`intercept${stale ? " intercept--stale" : ""}${compact ? " intercept--compact" : ""}`}>
      <Glyph name="intercept" size={13} />
      <span>
        <Term k="interception">Interception</Term> <span class="num">{fmtInt(n)}</span> {n === 1 ? "warhead" : "warheads"} per salvo
      </span>
      {body.owner !== "you" ? <span class="muted small">{metBySalvo ? "as the last salvo met it" : stale ? "as last surveyed" : "in sensor range"}</span> : null}
    </p>
  );
}

const SALVO_RESULT: Record<SalvoResult["result"], string> = {
  stopped: "Stopped",
  crippled: "Crippled the world",
  destroyed: "Destroyed it",
  disarmed: "Disarmed: the world had changed hands",
};

/**
 * The last salvo to arrive here, which every player sees once it lands: whose,
 * when, its yield, what was sent, stopped and landed (a pip each), and what it
 * did. A failed salvo is how an attacker learns what it was up against, so it
 * says so when the salvo was yours.
 */
export function LastSalvo({ frame, body }: { frame: Frame; body: Body }) {
  const s = body.last_salvo;
  if (!s) return null;
  const mine = s.by_id === frame.you;
  const who = mine ? null : playerOf(frame, s.by_id);
  const slot = who ? asSlot(who.colour) : 0;
  const ago = Math.max(0, frame.tick - s.tick);
  const pips = s.launched <= 12;
  const tip = `${s.launched} sent, ${s.intercepted} intercepted, ${s.landed} landed.`;
  return (
    <div class={`last-salvo last-salvo--${s.result}${mine ? " last-salvo--yours" : ` pl-${slot}`}`}>
      <div class="last-salvo__head">
        <Glyph name="salvo" size={12} />
        <span class="label">Last salvo</span>
        <span class="last-salvo__who">
          {mine ? (
            "yours"
          ) : (
            <>
              {isTable(frame) && who ? <Mark slot={slot} size={8} /> : null}
              {who?.name ?? frame.rival?.name ?? "the rival"}&rsquo;s
            </>
          )}
          , {YIELD_NAME[s.yield].toLowerCase()}
        </span>
        <span class="last-salvo__ago muted small">
          <span class="num">{fmtDuration(ago)}</span> ago
        </span>
      </div>
      <div class="last-salvo__count" aria-label={tip} data-tip={tip}>
        {pips ? (
          <span class="last-salvo__pips" aria-hidden="true">
            {Array.from({ length: s.launched }, (_, i) => (
              <i key={i} class={`pip ${i < s.landed ? "pip--landed" : "pip--stopped"}`} />
            ))}
          </span>
        ) : null}
        <span class="small">
          <span class="num">{fmtInt(s.landed)}</span> of <span class="num">{fmtInt(s.launched)}</span> landed
        </span>
        <span class={`last-salvo__result last-salvo__result--${s.result}`}>{SALVO_RESULT[s.result]}</span>
      </div>
      {mine && s.result === "stopped" ? (
        <p class="last-salvo__lesson muted small">
          Their defences stopped {s.launched === 1 ? "it" : `all ${fmtInt(s.launched)}`}. What it met is what you know of their interception now.
        </p>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------ rival world

/** On a rival world: what each yield would take to get through, from the sim, and the way into the composer. */
export function StrikeBlock({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  const s = body.strike;
  if (!s || body.destroyed || frame.match.outcome) return null;
  const origin = frame.bodies.find((b) => b.id === s.cripple.origin) ?? null;
  const stale = s.cripple.stale || s.destroy.stale;
  return (
    <div class="action action--strike action--hostile" id="action-strike">
      <div class="action__head">
        <Label>
          <Glyph name="salvo" size={12} class="action__mark" />
          Strategic strike
        </Label>
        <span class="action__time" aria-label={`Flight ${fmtDuration(s.cripple.ticks)}`}>
          <Glyph name="clock" size={12} />
          <span class="num">{fmtDuration(s.cripple.ticks)}</span>
        </span>
      </div>
      <p class="action__from muted small">from {origin?.name ?? "your arsenal"} · seen by everyone the moment it launches</p>
      <ul class="yields">
        {YIELDS.map((y) => (
          <YieldRow key={y} y={y} o={s[y]} />
        ))}
      </ul>
      {stale ? (
        <p class="forecast__stale">
          <Glyph name="sensor" size={12} />
          Their interception is from an old survey.
        </p>
      ) : null}
      <div class="action__row">
        <span />
        <button type="button" class="btn btn--hostile" onClick={() => game.openStrike({ target: body.id })}>
          <Glyph name="salvo" size={14} />
          Plan a strike…
        </button>
      </div>
    </div>
  );
}

function YieldRow({ y, o }: { y: StrikeYield; o: StrikeOption }) {
  return (
    <li class={`yield yield--${y}${o.enabled ? "" : " is-off"}`}>
      <span class="yield__name">{YIELD_NAME[y]}</span>
      <span class="yield__need">
        needs <span class="num">{fmtInt(o.warheads_needed)}</span> · you have <span class="num">{fmtInt(o.warheads_available)}</span>
      </span>
      <span class="yield__effect">{o.effect}</span>
      {!o.enabled && o.reason ? <span class="reason yield__why">{o.reason}</span> : null}
    </li>
  );
}

// ------------------------------------------------------------ composer

/** The strike composer's body: from, to, yield, count, the sim's forecast, and the heavy hold. */
export function StrikeComposer({ game, frame, c }: { game: Game; frame: Frame; c: ComposerState }) {
  const origin = c.origin === null ? null : frame.bodies.find((b) => b.id === c.origin) ?? null;
  const target = c.target === null ? null : frame.bodies.find((b) => b.id === c.target) ?? null;
  return (
    <>
      <StrikeRoute game={game} frame={frame} c={c} origin={origin} target={target} />
      <YieldPicker game={game} frame={frame} c={c} target={target} />
      {origin ? <CountStepper game={game} c={c} available={origin.arsenal?.warheads ?? 0} /> : null}
      {origin && target ? <StrikeOutcome game={game} frame={frame} c={c} target={target} /> : null}
    </>
  );
}

function StrikeRoute({ game, frame, c, origin, target }: { game: Game; frame: Frame; c: ComposerState; origin: Body | null; target: Body | null }) {
  const list = arsenals(frame);
  return (
    <div class="route">
      <div class={`route__end${c.picking === "origin" ? " is-picking" : ""}`}>
        <span class="route__label label">From</span>
        {origin ? (
          <button class="route__world composer__focus" onClick={() => game.setComposer({ picking: c.picking === "origin" ? null : "origin" })}>
            <span class="route__name">{origin.name}</span>
            <span class="route__note">
              <span class="num">{fmtInt(origin.arsenal?.warheads ?? 0)}</span> ready
            </span>
          </button>
        ) : (
          <span class="route__pick composer__focus" tabIndex={-1}>
            No arsenal of yours holds a warhead.
          </span>
        )}
      </div>
      {list.length > 1 ? (
        <ul class="route__origins" aria-label="Arsenals">
          {list.map((b) => (
            <li key={b.id}>
              <button
                class={`origin${b.id === c.origin ? " is-on" : ""}`}
                aria-pressed={b.id === c.origin}
                onClick={() => game.setComposer({ origin: b.id, picking: c.target === null ? "target" : null })}
              >
                <span class="origin__name">{b.name}</span>
                <span class="origin__note">
                  <Glyph name="warhead" size={11} /> <span class="num">{fmtInt(b.arsenal!.warheads)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div class={`route__end${c.picking === "target" ? " is-picking" : ""}`}>
        <span class="route__label label">At</span>
        {target ? (
          <button class="route__world" onClick={() => game.setComposer({ picking: c.picking === "target" ? null : "target" })}>
            <span class="route__name">{target.name}</span>
            <span class="route__note">
              {target.owner === "rival"
                ? isTable(frame)
                  ? ownerName(frame, target.owner, target.owner_id)
                  : ownerName(frame, target.owner, target.owner_id, "rival")
                : target.owner === "you"
                  ? "yours"
                  : "unheld"}
            </span>
          </button>
        ) : (
          <button class="route__pick-btn" onClick={() => game.setComposer({ picking: "target" })}>
            <Glyph name="mark" size={12} />
            {c.picking === "target" ? "Pick a rival world on the map" : "Pick on the map"}
          </button>
        )}
      </div>
    </div>
  );
}

function YieldPicker({ game, frame, c, target }: { game: Game; frame: Frame; c: ComposerState; target: Body | null }) {
  return (
    <div class="yield-pick" role="radiogroup" aria-label="Yield">
      {YIELDS.map((y) => {
        const o = optionFor(target, y);
        const effect = o?.effect ?? yieldEffect(frame, y);
        const on = c.yield === y;
        return (
          <button
            key={y}
            type="button"
            role="radio"
            aria-checked={on}
            class={`yield-pick__opt yield-pick__opt--${y}${on ? " is-on" : ""}`}
            onClick={() => game.setComposer({ yield: y })}
          >
            <span class="yield-pick__name">{YIELD_NAME[y]}</span>
            {o ? (
              <span class="yield-pick__need">
                <span class="num">{fmtInt(o.warheads_needed)}</span> to get through
              </span>
            ) : null}
            {effect ? <span class="yield-pick__effect">{effect}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

function CountStepper({ game, c, available }: { game: Game; c: ComposerState; available: number }) {
  const n = c.warheads;
  const max = Math.max(1, available);
  return (
    <div class="steppers">
      <div class="stepper" role="group" aria-label="Warheads">
        <Glyph name="warhead" size={14} class="stepper__glyph" />
        <span class="stepper__name">Warheads</span>
        <button class="icon-btn stepper__btn" aria-label="One fewer warhead" disabled={n <= 1} onClick={() => game.setComposer({ warheads: clampWarheads(n - 1, available) })}>
          <Glyph name="minus" size={12} />
        </button>
        <span class="num stepper__n" aria-live="polite">
          {fmtInt(n)}
        </span>
        <button class="icon-btn stepper__btn" aria-label="One more warhead" disabled={n >= max} onClick={() => game.setComposer({ warheads: clampWarheads(n + 1, available) })}>
          <Glyph name="plus" size={12} />
        </button>
        <button class="stepper__all" disabled={n === max} onClick={() => game.setComposer({ warheads: max })}>
          of <span class="num">{fmtInt(available)}</span>
        </button>
      </div>
    </div>
  );
}

function StrikeOutcome({ game, frame, c, target }: { game: Game; frame: Frame; c: ComposerState; target: Body }) {
  if (c.origin === null || c.target === null) return null;
  const cmd: Command = { type: "launch_strike", origin: c.origin, target: c.target, warheads: c.warheads, yield: c.yield };
  const res = game.previewCommand(cmd);
  if (!res.ok) return <p class="reason">{res.message}</p>;
  const p = res.preview;
  const forecast = isStrikeForecast(p.forecast) ? p.forecast : null;
  const id = `strike-${c.origin}-${c.target}`;
  const destroy = c.yield === "destroy";
  // permanence is said whenever a destroying yield is chosen, whether or not this salvo would get there
  const kills = destroy && !!forecast && forecast.landing > 0 && /destroy/i.test(forecast.effect);
  return (
    <>
      {p.ticks !== null ? (
        <div class="arrival">
          <Glyph name="clock" size={14} />
          <span class="arrival__line">
            Lands in <span class="num arrival__n">{fmtEta(p.ticks)}</span>
          </span>
        </div>
      ) : null}
      {forecast ? <StrikeForecastView forecast={forecast} /> : null}
      {destroy ? (
        <div class={`permanence${kills ? " permanence--certain" : ""}`} role="note">
          <Glyph name="dead" size={16} />
          <p>
            <strong>Destruction is permanent.</strong> {target.name} and all forces there would be gone for the rest of the match. Nothing
            could be built, claimed or mined there again, by anyone.
          </p>
        </div>
      ) : null}
      <p class="public">
        <Glyph name="eye" size={13} />
        Every player sees this launch, its target and when it lands, the moment it leaves.
      </p>
      {!p.enabled && p.reason ? (
        <p class="reason" id={`${id}-reason`}>
          {p.reason}
        </p>
      ) : null}
      <div class="composer__send">
        {!isFree(p.cost) ? <Cost cost={p.cost} have={frame.stockpiles} /> : <span class="muted small">Salvos cannot be recalled.</span>}
        <HoldConfirm
          class={`btn btn--hostile btn--strike${destroy ? " btn--destroy" : ""}`}
          onGo={() => game.sendComposer()}
          note={destroy ? "This destroys the world for good. Salvos cannot be recalled." : "Salvos cannot be recalled."}
          id={id}
          enabled={p.enabled}
          weight={destroy ? "destroy" : "strike"}
          describedBy={!p.enabled && p.reason ? `${id}-reason` : undefined}
        >
          <Glyph name="salvo" size={14} />
          {destroy ? `Launch to destroy ${target.name}` : `Launch at ${target.name}`}
        </HoldConfirm>
      </div>
    </>
  );
}

/** A strike forecast: launched, intercepted, landing as warheads in a row, the sim's sentence under them. */
export function StrikeForecastView({ forecast }: { forecast: StrikeForecast }) {
  const stopped = forecast.landing === 0;
  // an old survey's figure is a guess: the warheads it counts through are drawn open, and the verdict says whose figure it is
  const stale = forecast.stale;
  const pips = [];
  for (let i = 0; i < forecast.launched; i++) {
    const through = i < forecast.landing;
    pips.push(<i key={i} class={through ? (stale ? "is-through is-guess" : "is-through") : "is-stopped"} />);
  }
  const verdict = stopped ? "Stopped: none get through" : `${forecast.landing} of ${forecast.launched} get through`;
  return (
    <div class={`forecast forecast--strike${stale ? " forecast--stale" : stopped ? " forecast--loss" : " forecast--win"}`}>
      <p class="forecast__verdict">
        <Glyph name={stopped ? "intercept" : "salvo"} size={13} />
        {stale ? `By an old survey, ${verdict.charAt(0).toLowerCase()}${verdict.slice(1)}` : verdict}
      </p>
      <div class="salvo-pips" role="img" aria-label={`${forecast.launched} launched, ${forecast.intercepted} intercepted, ${forecast.landing} landing`}>
        {pips}
      </div>
      <dl class="strike-nums">
        <div>
          <dt>Launched</dt>
          <dd class="num">{fmtInt(forecast.launched)}</dd>
        </div>
        <div>
          <dt>Intercepted</dt>
          <dd class="num">{fmtInt(forecast.intercepted)}</dd>
        </div>
        <div>
          <dt>Landing</dt>
          <dd class="num">{fmtInt(forecast.landing)}</dd>
        </div>
      </dl>
      {stale ? (
        <p class="forecast__stale">
          <Glyph name="sensor" size={12} />
          Their interception is from an old survey and may have changed since. The count above assumes it has not.
        </p>
      ) : null}
      {forecast.effect ? <p class="forecast__sim">{stale ? <>If it lands as counted: {forecast.effect}</> : forecast.effect}</p> : null}
    </div>
  );
}

// ------------------------------------------------------------ salvo plate

/**
 * A rival salvo bound for a world of yours: the heaviest plate. What is
 * coming and when, what the world stops now, and every answer the frame
 * offers with whether it finishes before the salvo lands.
 */
export function SalvoPlate({ game, f, transit, onDismiss }: { game: Game; f: Frame; transit: number; onDismiss: () => void }) {
  const s = incomingSalvos(f).find((x) => x.transit.id === transit) ?? null;
  if (!s || !s.target) return null;
  const body = s.target;
  const left = Math.max(0, s.transit.arrive_tick - game.clock.value);
  const odds = oddsAt(body, s.warheads);
  // a player is out the moment they hold no worlds: a salvo at your last one is the gravest
  const last = body.owner === "you" && f.bodies.filter((b) => b.owner === "you" && !b.destroyed).length === 1;
  const effect = s.yield ? yieldEffect(f, s.yield) : null;
  const answers = salvoAnswers(f, body);
  const over = !!f.match.outcome;
  const any = answers.some((a) => answerInTime(game, a, body, left) === true && a.enabled);
  const them = playerOf(f, s.transit.owner_id) ?? playerOf(f, f.rival?.id);
  return (
    <div class={`announce announce--salvo${them && !them.you ? ` pl-${asSlot(them.colour)}` : ""}`} role="alert">
      <span class="announce__mark" aria-hidden="true">
        <Glyph name="salvo" size={26} />
      </span>
      <div class="announce__body">
        <div class="announce__kicker label">
          {them && isTable(f) ? <Mark slot={asSlot(them.colour)} size={9} /> : null} {them?.name ?? "The rival"} launched a strategic strike
        </div>
        <div class="announce__title">
          {body.name}
          {last ? <span class="announce__sub">, your last world</span> : null}
          <span class="announce__eta">
            {" "}
            in <span class="num">{fmtEta(left)}</span>
          </span>
        </div>
        <p class="announce__line salvo__what">
          {s.warheads !== null ? (
            <>
              <span class="num">{fmtInt(s.warheads)}</span> {s.warheads === 1 ? "warhead" : "warheads"}
            </>
          ) : (
            "Warheads"
          )}
          {s.yield ? <> · {YIELD_NAME[s.yield].toLowerCase()} yield</> : null}
        </p>
        {effect ? <p class="announce__line announce__line--sim salvo__effect">{effect}</p> : null}
        <div class="salvo__odds" role="img" aria-label={oddsLabel(odds)}>
          <span>
            <span class="label">Coming</span> <span class="num">{odds.coming === null ? "?" : fmtInt(odds.coming)}</span>
          </span>
          <span>
            <span class="label">
              <Term k="interception">You stop</Term>
            </span>{" "}
            <span class="num">{odds.stops === null ? "?" : fmtInt(odds.stops)}</span>
          </span>
          <span class={odds.landing === 0 ? "t-success" : "t-alert"}>
            <span class="label">Would land</span> <span class="num">{odds.landing === null ? "?" : fmtInt(odds.landing)}</span>
          </span>
        </div>
        {odds.landing === 0 ? (
          <p class="announce__line">Your defences there stop all of it as they stand. Keep them working until it lands.</p>
        ) : null}
        {!over && odds.landing !== 0 ? (
          <ul class="answers" aria-label="What you can do before it lands">
            {answers.map((a) => (
              <AnswerRow key={a.key} game={game} a={a} body={body} left={left} />
            ))}
            {!any ? <li class="answers__none">Nothing you can order now finishes before it lands.</li> : null}
          </ul>
        ) : null}
      </div>
      <div class="announce__actions">
        <button
          class="btn btn--quiet btn--small"
          onClick={() => {
            game.focus(body.id);
            onDismiss();
          }}
        >
          Show
          <Glyph name="arrow" size={12} />
        </button>
        <button class="icon-btn" onClick={onDismiss} aria-label="Dismiss" data-tip="Dismiss: the countdown stays">
          <Glyph name="close" size={13} />
        </button>
      </div>
    </div>
  );
}

function oddsLabel(o: ReturnType<typeof oddsAt>): string {
  if (o.coming === null || o.stops === null || o.landing === null) return "What lands is not known.";
  return `${o.coming} coming, your defences stop ${o.stops}, ${o.landing} would land.`;
}

/** For warships the time is a flight, which only a preview knows. */
function answerTicks(game: Game, a: SalvoAnswer, body: Body): number | null {
  if (a.kind !== "warships" || !a.origin || !a.forces) return a.ticks;
  const res = game.previewCommand({ type: "send_fleet", origin: a.origin.id, target: body.id, ships: a.forces.ships, troops: 0 });
  return res.ok ? res.preview.ticks : null;
}

function answerInTime(game: Game, a: SalvoAnswer, body: Body, left: number): boolean | null {
  return inTime(answerTicks(game, a, body), left);
}

function AnswerRow({ game, a, body, left }: { game: Game; a: SalvoAnswer; body: Body; left: number }) {
  const ticks = answerTicks(game, a, body);
  const timely = inTime(ticks, left);
  const f = game.frame.value;
  const purse = f ? purseFor(f, body.id) : null;
  const go = () => {
    if (a.kind === "warships" && a.origin && a.forces) {
      game.openComposer({ origin: a.origin.id, target: body.id, forces: a.forces });
      return;
    }
    if (!a.enabled || !a.infra) return;
    game.command({ type: a.kind === "repair" ? "repair" : "upgrade", body: body.id, infra: a.infra });
  };
  return (
    <li class={`answer${timely === false ? " is-late" : ""}${timely ? " is-timely" : ""}${!a.enabled ? " is-off" : ""}`}>
      <Glyph name={a.infra ?? "warship"} size={13} class="answer__glyph" />
      <span class="answer__what">
        {a.label}
        {a.forces ? (
          <span class="muted">
            {" "}
            (<span class="num">{fmtInt(a.forces.ships)}</span> there)
          </span>
        ) : null}
        {a.note ? <span class="answer__note">{a.note}</span> : null}
        {!a.enabled && a.reason ? <span class="answer__why">{a.reason}</span> : null}
      </span>
      <span class="answer__time">
        {ticks !== null ? (
          <>
            <span class="num">{fmtDuration(ticks)}</span>
            <span class={`answer__verdict${timely ? " t-success" : " t-alert"}`}>{timely ? "in time" : "too late"}</span>
          </>
        ) : null}
      </span>
      {a.cost && !isFree(a.cost) ? <Cost cost={a.cost} have={purse?.have} /> : <span />}
      {a.enabled && !f?.match.outcome ? (
        <button type="button" class="btn btn--small btn--empire answer__go" onClick={go}>
          {a.kind === "warships" ? "Send…" : a.kind === "repair" ? "Repair" : a.label.startsWith("Build") ? "Build" : "Upgrade"}
        </button>
      ) : (
        <span />
      )}
    </li>
  );
}

// ------------------------------------------------------------ salvo countdowns

/**
 * Salvos in flight, as slim rows beside the plates: a rival salvo at you (in
 * alert, with its clock, until it lands), then your own (quiet).
 */
export function SalvoTrack({ game, f, except }: { game: Game; f: Frame; except: number | null }) {
  if (f.match.outcome) return null;
  const rows = [...incomingSalvos(f), ...outgoingSalvos(f)].filter((s) => s.transit.id !== except);
  if (!rows.length) return null;
  return (
    <div class="salvo-track" role="status" aria-live="polite">
      {rows.map((s) => (
        <SalvoRow key={s.transit.id} game={game} f={f} s={s} />
      ))}
    </div>
  );
}

function SalvoRow({ game, f, s }: { game: Game; f: Frame; s: Salvo }) {
  const left = Math.max(0, s.transit.arrive_tick - game.clock.value);
  const span = Math.max(1, s.transit.arrive_tick - s.transit.depart_tick);
  const p = Math.max(0, Math.min(1, (game.clock.value - s.transit.depart_tick) / span));
  const incoming = s.side === "incoming";
  const name = s.target?.name ?? "a world";
  const odds = incoming ? oddsAt(s.target, s.warheads) : null;
  const them = incoming ? playerOf(f, s.transit.owner_id) : null;
  const whose = them && isTable(f) ? `${them.name}'s salvo` : "Rival salvo";
  const tip = incoming
    ? `${whose} at ${name}: ${s.warheads ?? "?"} warheads${odds?.landing !== null && odds ? `, ${odds.landing} would land on its defences as they stand` : ""}. Lands in ${fmtEta(left)}.`
    : `Your salvo at ${name}: ${s.warheads ?? "?"} warheads, ${s.yield ?? ""} yield. Lands in ${fmtEta(left)}.`;
  return (
    <div class={`salvo-row salvo-row--${s.side}${them ? ` pl-${asSlot(them.colour)}` : ""}`} data-tip={tip}>
      <Glyph name="salvo" size={14} class="salvo-row__mark" />
      <span class="salvo-row__who">
        <span class="salvo-row__name">{incoming ? `Salvo at ${name}` : `Your salvo · ${name}`}</span>
        <span class="salvo-row__what">
          <span class="num">{s.warheads ?? "?"}</span> · {s.yield ? YIELD_NAME[s.yield].toLowerCase() : "?"}
          {odds && odds.landing !== null ? (
            <>
              {" "}
              · <span class="num">{odds.landing}</span> land
            </>
          ) : null}
        </span>
      </span>
      <span class="salvo-row__bar" aria-hidden="true">
        <i style={{ width: `${(p * 100).toFixed(1)}%` }} />
      </span>
      <span class="num salvo-row__eta">{fmtEta(left)}</span>
      <button
        class="icon-btn salvo-row__go"
        onClick={() => (incoming ? game.showSalvo(s.transit.id) : s.target ? game.focus(s.target.id) : undefined)}
        aria-label={incoming ? `Open the salvo at ${name}` : `Show ${name}`}
        data-tip={incoming ? "What can stop it" : `Show ${name}`}
      >
        <Glyph name="arrow" size={12} />
      </button>
    </div>
  );
}

// ------------------------------------------------------------ dead worlds

/** A destroyed world: what it was, who destroyed it and when (from the log), and that nothing can be done there. */
export function DeadView({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  // the salvo that did it is on the body (stage 7); the log is only for older engines
  const s = body.last_salvo?.result === "destroyed" ? body.last_salvo : null;
  const ev = s ? null : ([...game.log.value].reverse().find((e) => e.kind === "world_destroyed" && e.body === body.id) ?? null);
  const at = s?.tick ?? ev?.tick ?? null;
  const ago = at !== null ? Math.max(0, frame.tick - at) : null;
  let by: string;
  if (s) {
    const p = playerOf(frame, s.by_id);
    by = s.by_id === frame.you ? "your strike" : `${p?.name ?? frame.rival?.name ?? "the rival"}'s strike`;
    by += `, ${YIELD_NAME[s.yield].toLowerCase()} yield`;
  } else {
    const who = ev && ev.actor === "rival" ? actorOf(frame, ev) : null;
    by = ev?.actor === "you" ? "your strike" : ev?.actor === "rival" ? `${who?.name ?? frame.rival?.name ?? "the rival"}'s strike` : "a strategic strike";
  }
  const t = body.traits;
  const rich = MATERIALS.filter((m) => t?.yields?.[m] === "high").map((m) => MATERIAL_WORD[m]);
  return (
    <div class="dead">
      <p class="dead__lede">
        <Glyph name="dead" size={15} />
        <span>
          Destroyed by {by}
          {ago !== null ? (
            <>
              , <span class="num">{fmtDuration(ago)}</span> ago
            </>
          ) : null}
          . It stays on the map; nothing can be built, claimed or mined here again.
        </span>
      </p>
      <Label class="section-label">What it was</Label>
      <p class="dead__was muted small">
        {KIND_NAME[body.kind]}
        {t ? <> · {[rich.length > 0 && `rich in ${rich.join(" and ")}`, t.energy_potential && `${t.energy_potential} energy`, t.build_capacity && `${t.build_capacity} build capacity`].filter(Boolean).join(", ")}</> : null}
      </p>
    </div>
  );
}
