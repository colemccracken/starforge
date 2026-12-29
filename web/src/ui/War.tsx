import { useState } from "preact/hooks";
import type {
  AssaultOption,
  Body,
  Contest,
  ContestOptions,
  Engagement,
  EngagementSide,
  Frame,
  RaidOption,
  StageForecast,
  Stance,
  UnitOption,
} from "../sim/contract";
import type { Game } from "../game/game";
import { MATERIAL_WORD, fmtDuration, fmtEta, fmtInt, isFree } from "../lib/format";
import { shortOf } from "../lib/mining";
import {
  pressWords,
  STEADY_WORDS,
  aboutTime,
  battleOutlook,
  defenceIntel,
  defenceTick,
  fixedShare,
  forecastOf,
  forecastSides,
  hasForces,
  isRelief,
  known,
  observationTime,
  origins,
  roleIn,
  stageOutcome,
  supportRoom,
  unitWord,
  type ContestRole,
} from "../lib/war";
import { ForcesInline, ForecastView } from "./Forecast";
import { Glyph } from "./Glyph";
import { purseFor } from "../lib/friction";
import { pressEffect } from "../lib/rules";
import { Cost, Label, Ring, Term } from "./bits";
import { HoldConfirm } from "./PreviewButton";
import { asSlot, isTable, playerOf } from "../lib/players";
import { Mark } from "./Mark";

/** Ticks still to run on a countdown the frame gave at `frame.tick`, at the interpolated clock. */
function left(game: Game, frame: Frame, ticks: number): number {
  return Math.max(0, ticks - (game.clock.value - frame.tick));
}

// ------------------------------------------------------------------ chips

/** Header chips: a world in recovery after capture, a battle or a siege. */
export function WarChips({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  const c = body.contest;
  const role = c ? roleIn(c, body, frame.you) : "observer";
  // a fight between two others is not an attack on you: the attacker's colour, not the alert
  const tone = !c ? "others" : body.owner === "you" ? "theirs" : role !== "observer" ? "yours" : "others";
  const att = c && tone === "others" ? playerOf(frame, c.attacker_id) : null;
  const e = c?.engagement ?? null;
  const word = e
    ? e.stage === "orbit"
      ? "Orbit battle"
      : "Ground battle"
    : c?.attacker === "you"
      ? c.stage === "hold"
        ? "Your hold"
        : "Your blockade"
      : c?.stage === "hold"
        ? "Occupied"
        : "Blockaded";
  return (
    <>
      {body.pacifying_ticks !== null ? (
        <span class="chip chip--recovery" data-tip="During recovery, output and unit strength are halved. Military works provide no fixed defence.">
          <Glyph name="pacify" size={12} />
          Recovery · <span class="num">{fmtEta(left(game, frame, body.pacifying_ticks))}</span>
        </span>
      ) : null}
      {c ? (
        <span
          class={`chip chip--siege chip--siege-${tone}${e ? " chip--battle" : ""}${att ? ` pl-${asSlot(att.colour)}` : ""}`}
          data-tip={att ? `${att.name} ${e ? "attacks" : c.stage === "hold" ? "occupies" : "blockades"} this world` : undefined}
        >
          <Glyph name={e ? "battle" : c.stage === "hold" ? "hold" : "blockade"} size={12} />
          {att && isTable(frame) ? <Mark slot={asSlot(att.colour)} size={8} /> : null}
          {word}
        </span>
      ) : null}
    </>
  );
}

// ------------------------------------------------------------------ contest

/**
 * A fight at one world, from any side, in one compact block: what stage it
 * is at (orbit, surface, capture on one line), who is there with what, and
 * what the player can do about it.
 *
 * During a battle (stage 12) the middle is the battle itself: each side's
 * units against what it started the stage with, the strength this round
 * (the defender's fixed defences hatched), the next round's countdown, what
 * the last round cost, and the engine's forecast. The orders sit under it
 * for whoever has them: stance for either party, retreat for the attacker,
 * reinforce, and for the defender sending units away.
 *
 * Without a battle it is the siege: the besieger in orbit, the holder on
 * the surface, the hold clock, and withdraw, reinforce, relieve, attack or
 * land (troops waiting aboard after a failed landing).
 *
 * Three parties at a table: you may be watching two others; a fleet you
 * send fights whoever holds orbit, then the holder's garrison.
 */
export function ContestBlock({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  const c = body.contest;
  if (!c) return null;
  const role = roleIn(c, body, frame.you);
  const relief = isRelief(c, body);
  // the block's colour: the alert at a world of yours, yours where you fight, the attacker's between others
  const tone = body.owner === "you" ? "theirs" : role !== "observer" ? "yours" : "others";
  const att = tone === "others" ? (playerOf(frame, c.attacker_id) ?? playerOf(frame, frame.rival?.id)) : null;
  const remaining = c.remaining_ticks !== null ? left(game, frame, c.remaining_ticks) : null;
  const length = c.hold_ticks ?? game.holds.value.get(body.id) ?? null;
  const share = remaining !== null && length ? Math.max(0, Math.min(1, 1 - remaining / length)) : null;
  const e = c.engagement;
  const title = blockTitle(frame, body, c, role, relief);
  return (
    <div class={`siege siege--${tone} siege--${c.stage}${att ? ` pl-${asSlot(att.colour)}` : ""}`} role="group" aria-label={title}>
      <div class="siege__head">
        <Label class="section-label">
          {att && isTable(frame) ? (
            <Mark slot={asSlot(att.colour)} size={10} />
          ) : (
            <Glyph name={e ? "battle" : c.stage === "hold" ? "hold" : "blockade"} size={12} class="siege__mark" />
          )}
          {e ? <Term k="battle">{title}</Term> : title}
        </Label>
        {e ? <RoundClock game={game} frame={frame} e={e} /> : null}
        {remaining !== null ? (
          <span
            class="siege__hold"
            data-tip={relief ? "The hold runs on while your relief fights: win orbit and then the surface before it ends." : "Until the world changes hands"}
          >
            <Ring value={share ?? 0} size={34} stroke={2.5} tone={tone === "yours" ? "empire" : tone === "others" ? "player" : "alert"}>
              <span class="num siege__clock">{fmtEta(remaining)}</span>
            </Ring>
          </span>
        ) : null}
      </div>
      <StageTrack c={c} relief={relief} remaining={remaining} />
      {e ? (
        <BattleView game={game} frame={frame} body={body} c={c} e={e} role={role} relief={relief} />
      ) : (
        <SiegeView game={game} frame={frame} body={body} c={c} role={role} />
      )}
    </div>
  );
}

function blockTitle(frame: Frame, body: Body, c: Contest, role: ContestRole, relief: boolean): string {
  const e = c.engagement;
  const attName = playerOf(frame, c.attacker_id)?.name ?? "the rival";
  if (e) {
    // a relief is named as such: the stage it is fighting for is on the track below
    if (relief) return role === "attacker" ? "Your relief" : `${upFirst(attName)}'s relief`;
    const what = e.stage === "orbit" ? "Orbit battle" : "Ground battle";
    return role === "observer" ? `${what}: ${attName}` : what;
  }
  if (role === "attacker") return c.stage === "hold" ? "Your hold" : "Your blockade";
  if (body.owner === "you") return c.stage === "hold" ? "Occupied" : "Blockaded";
  return c.stage === "hold" ? `Occupied by ${attName}` : `Blockaded by ${attName}`;
}

/** Orbit, surface, capture on one line: taken, being fought for, running, or not reached. */
function StageTrack({ c, relief, remaining }: { c: Contest; relief: boolean; remaining: number | null }) {
  const orbit = c.stage === "orbit_battle" ? "fight" : "taken";
  // a relief's ground battle is fought against occupiers who hold the surface
  const surface = c.stage === "surface_battle" ? "fight" : c.stage === "hold" || (relief && remaining !== null) ? "taken" : "open";
  const capture = remaining !== null ? "running" : "open";
  const step = (key: string, name: string, state: string) => (
    <li class={`siege__step siege__step--${state}`} key={key}>
      <span class="siege__dot" aria-hidden="true" />
      <span class="siege__name">{name}</span>
      <span class="sr-only">
        {state === "fight" ? " being fought for" : state === "taken" ? " held by the besieger" : state === "running" ? " running" : " not reached"}
      </span>
    </li>
  );
  return (
    <ol class="siege__steps" aria-label="Stages">
      {step("orbit", "Orbit", orbit)}
      {step("surface", "Surface", surface)}
      {step("capture", "Capture", capture)}
    </ol>
  );
}

/** "Round 3" and a small ring counting down to it. */
function RoundClock({ game, frame, e }: { game: Game; frame: Frame; e: Engagement }) {
  const next = left(game, frame, e.next_round_ticks);
  const len = Math.max(1, e.round_ticks);
  return (
    <span
      class="battle__round"
      data-tip={`A round every ${fmtDuration(len)}: both sides fire at once. Reinforcements and new defences count from the next round.`}
    >
      <span class="label">Round {e.rounds + 1}</span>
      <Ring value={1 - Math.min(1, next / len)} size={22} stroke={2} tone="throughput">
        <span class="num battle__next">{Math.ceil(next)}</span>
      </Ring>
      <span class="sr-only">in {fmtDuration(next)}</span>
    </span>
  );
}

/** One side of a battle line: name, units as pips against the start, its stance and fixed defences. */
interface SideView {
  id: number;
  name: string;
  you: boolean;
  slot: number | null;
  side: EngagementSide;
}

function BattleView({
  game,
  frame,
  body,
  c,
  e,
  role,
  relief,
}: {
  game: Game;
  frame: Frame;
  body: Body;
  c: Contest;
  e: Engagement;
  role: ContestRole;
  relief: boolean;
}) {
  const view = (s: EngagementSide): SideView => {
    const p = playerOf(frame, s.id);
    const you = s.id === frame.you;
    return { id: s.id, name: you ? "You" : (p?.name ?? "The rival"), you, slot: p ? p.colour : null, side: s };
  };
  const att = view(e.attacker);
  const def = view(e.defender);
  // yours on the left when you fight; between others, the attacker
  const [l, r] = role === "defender" ? [def, att] : [att, def];
  const names = { attacker: att.you ? "You" : att.name, defender: def.you ? "You" : def.name };
  const look = battleOutlook(e, role, relief, names);
  const last = e.last_round;
  const lost = (v: SideView) => (last ? (v.id === e.attacker.id ? last.attacker_lost : last.defender_lost) : null);
  const total = Math.max(1, e.attacker.strength + e.defender.strength);
  const [confirming, setConfirming] = useState(false);
  const fixedWord = e.stage === "orbit" ? "lattice" : "ground site";
  // each side in its own colour: yours, or the player's slot
  const tint = (v: SideView) => (v.you ? " is-you" : v.slot !== null ? ` pl-${asSlot(v.slot)}` : "");
  return (
    <>
      <div class="battle" aria-label="The battle">
        <div class="battle__sides">
          {[l, r].map((v, i) => (
            <span class={`battle__side battle__side--${i === 0 ? "l" : "r"}${tint(v)}`} key={v.id}>
              <span class="battle__who">
                {!v.you && v.slot !== null && isTable(frame) ? <Mark slot={asSlot(v.slot)} size={8} /> : null}
                {v.name}
                {v.side.stance === "press" ? (
                  <span class="battle__press" data-tip={`Pressing: ${pressEffect()}.`}>
                    press
                  </span>
                ) : null}
              </span>
              <Pips units={v.side.units} start={v.side.units_at_start} stage={e.stage} />
              {last ? (
                <span
                  class={`battle__lost num${lost(v) ? "" : " is-none"}`}
                  data-tip={`Last round cost ${v.you ? "you" : v.name} ${lost(v) ? `${fmtInt(lost(v)!)} ${unitWord(e.stage, lost(v)!)}` : "nothing"}`}
                >
                  {lost(v) ? `−${fmtInt(lost(v)!)}` : "−0"}
                </span>
              ) : null}
              {v.side.fixed > 0 ? (
                <span class="battle__fixed" data-tip={`Its ${fixedWord} adds ${fmtInt(v.side.fixed)} strength every round and takes no damage.`}>
                  + {fixedWord}
                </span>
              ) : null}
            </span>
          ))}
        </div>
        <div class="battle__bar" role="img" aria-label={`Strength this round: ${l.name} ${fmtInt(l.side.strength)}, ${r.name} ${fmtInt(r.side.strength)}`}>
          <span class="battle__n num">{fmtInt(l.side.strength)}</span>
          <span class="battle__track">
            <i class={`battle__fill battle__fill--l${tint(l)}`} style={{ width: `${(l.side.strength / total) * 100}%` }}>
              {l.side.fixed > 0 ? <b class="battle__hatch" style={{ width: `${fixedShare(l.side) * 100}%` }} /> : null}
            </i>
            <i class={`battle__fill battle__fill--r${tint(r)}`} style={{ width: `${(r.side.strength / total) * 100}%` }}>
              {r.side.fixed > 0 ? <b class="battle__hatch" style={{ width: `${fixedShare(r.side) * 100}%` }} /> : null}
            </i>
          </span>
          <span class="battle__n num">{fmtInt(r.side.strength)}</span>
        </div>
        <p class="battle__line">
          <span class="sr-only">{last ? `Last round ${roundCost(l, lost(l))}, ${roundCost(r, lost(r))}. ` : "No round fought yet. "}</span>
          <strong class={`battle__verdict${look.win === true ? " is-win" : look.win === false ? " is-loss" : ""}`}>
            {look.text}
            {Number.isFinite(look.ticks) ? ` ${aboutTime(left(game, frame, look.ticks))}` : ""}.
          </strong>
        </p>
      </div>
      {frame.match.outcome ? null : confirming && c.options?.retreat ? (
        <RetreatConfirm game={game} frame={frame} body={body} e={e} option={c.options.retreat} onDone={() => setConfirming(false)} />
      ) : (
        <BattleOrders game={game} frame={frame} body={body} c={c} e={e} role={role} onRetreat={() => setConfirming(true)} />
      )}
    </>
  );
}

function upFirst(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** "you lost 1", "Sovereign 2 lost none". */
function roundCost(v: SideView, n: number | null): string {
  const who = v.you ? "you" : v.name;
  if (n === null) return `${who}: unknown`;
  return `${who} lost ${n === 0 ? "none" : fmtInt(n)}`;
}

/** Units as pips against the stage's start: lit while fighting, struck when lost. A long line becomes a count. */
function Pips({ units, start, stage }: { units: number; start: number; stage: Engagement["stage"] }) {
  const all = Math.max(units, start);
  const label = `${fmtInt(units)} of ${fmtInt(start)} ${unitWord(stage, start)} left`;
  return (
    <span class="pips" aria-label={label} data-tip={label}>
      {all <= 12 ? (
        <span class="pips__row" aria-hidden="true">
          {Array.from({ length: all }, (_, i) => (
            <i class={`pip${i < units ? "" : " pip--lost"}`} key={i} />
          ))}
        </span>
      ) : null}
      <span class="num pips__n">
        {fmtInt(units)}
        <span class="pips__of">/{fmtInt(start)}</span>
      </span>
    </span>
  );
}

/** What a party can do mid-battle: stance, retreat, reinforce, send units away. */
function BattleOrders({
  game,
  frame,
  body,
  c,
  e,
  role,
  onRetreat,
}: {
  game: Game;
  frame: Frame;
  body: Body;
  c: Contest;
  e: Engagement;
  role: ContestRole;
  onRetreat: () => void;
}) {
  const o = c.options;
  const from = origins(frame).filter((x) => !x.besieging && x.body.id !== body.id && x.forces.ships + x.forces.troops > 0);
  if (role === "observer" || !o) {
    // a battle between others: a fleet you send joins against whoever holds orbit when it lands
    return from.some((x) => x.forces.ships > 0) ? (
      <div class="siege__actions">
        <button
          class="btn btn--small btn--hostile"
          onClick={() => game.openComposer({ target: body.id, origin: from.find((x) => x.forces.ships > 0)!.body.id })}
        >
          <Glyph name="fleet" size={13} />
          Attack…
        </button>
      </div>
    ) : null;
  }
  const st = o.stance;
  const set = (s: Stance) => {
    if (s !== st.current && st.enabled) game.command({ type: "set_stance", body: body.id, stance: s });
  };
  const rt = o.retreat;
  const dest = rt?.destination !== null && rt?.destination !== undefined ? (frame.bodies.find((b) => b.id === rt.destination) ?? null) : null;
  const stationed = role === "defender" && body.owner === "you" && hasForces(body.forces);
  return (
    <div class="battle__orders">
      <div class="stance" role="radiogroup" aria-label="Stance from the next round" data-tip={st.enabled ? undefined : (st.reason ?? undefined)}>
        {(["steady", "press"] as const).map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={st.current === s}
            aria-disabled={!st.enabled}
            class={`stance__opt${st.current === s ? " is-on" : ""}`}
            data-tip={s === "press" ? pressWords() : STEADY_WORDS}
            onClick={() => set(s)}
          >
            {s === "press" ? "Press" : "Steady"}
          </button>
        ))}
      </div>
      <span class="stance__note">
        <Term k="stance">{st.current === "press" ? "Pressing" : "Press"}</Term>
        {st.current === "press" ? `: ${pressEffect()}` : ` ${pressEffect()}`}
      </span>
      <span class="battle__acts">
        {rt ? (
          <button
            type="button"
            class="btn btn--small btn--quiet"
            aria-disabled={!rt.enabled}
            data-tip={
              rt.enabled
                ? dest
                  ? `Fall back to ${dest.name}${rt.ticks !== null ? `, ${fmtDuration(rt.ticks)} away` : ""}`
                  : undefined
                : (rt.reason ?? undefined)
            }
            onClick={() => {
              if (rt.enabled) onRetreat();
            }}
          >
            <Glyph name="fleet" size={13} />
            Retreat…
          </button>
        ) : null}
        {from.length ? (
          <button
            type="button"
            class="btn btn--small btn--quiet"
            data-tip={`Units that land join the ${e.stage === "orbit" ? "orbit" : "ground"} battle from the next round`}
            onClick={() => game.openComposer({ target: body.id, origin: from[0]!.body.id })}
          >
            <Glyph name="plus" size={13} />
            Reinforce…
          </button>
        ) : null}
        {stationed ? (
          <button
            type="button"
            class="btn btn--small btn--quiet"
            data-tip={`What leaves takes one parting volley from ${playerOf(frame, e.attacker.id)?.name ?? "the attackers"}`}
            onClick={() => game.openComposer({ origin: body.id })}
          >
            <Glyph name="fleet" size={13} />
            Send away…
          </button>
        ) : null}
      </span>
    </div>
  );
}

/** The one confirming step before a retreat: where to, how long, and the parting volley. */
function RetreatConfirm({
  game,
  frame,
  body,
  e,
  option,
  onDone,
}: {
  game: Game;
  frame: Frame;
  body: Body;
  e: Engagement;
  option: NonNullable<ContestOptions["retreat"]>;
  onDone: () => void;
}) {
  const dest = option.destination !== null ? (frame.bodies.find((b) => b.id === option.destination) ?? null) : null;
  const what = e.stage === "orbit" ? "Your fleet and the troops aboard" : "Your troops and their escorts";
  return (
    <div class="battle__confirm" role="group" aria-label="Retreat">
      <p class="battle__confirm-line">
        {what} fall back to <strong>{dest?.name ?? "your nearest world"}</strong>
        {option.ticks !== null ? (
          <>
            , <span class="num">{fmtDuration(option.ticks)}</span> away
          </>
        ) : null}
        , taking one <Term k="retreat">parting volley</Term> as they go. No muster: they fly at once.
      </p>
      {!option.enabled && option.reason ? <p class="reason">{option.reason}</p> : null}
      <div class="battle__confirm-row">
        <button type="button" class="btn btn--small btn--quiet" onClick={onDone}>
          Keep fighting
        </button>
        <button
          type="button"
          class="btn btn--small btn--alert"
          aria-disabled={!option.enabled}
          onClick={() => {
            if (option.enabled && game.command({ type: "retreat", body: body.id })) onDone();
          }}
        >
          <Glyph name="fleet" size={13} />
          Retreat
        </button>
      </div>
    </div>
  );
}

/** A siege without a battle: who holds orbit and the surface with what, one sentence on what happens next, and the orders that apply. */
function SiegeView({ game, frame, body, c, role }: { game: Game; frame: Frame; body: Body; c: Contest; role: ContestRole }) {
  const yours = role === "attacker";
  const underYou = body.owner === "you";
  const others = !yours && !underYou;
  const hold = c.stage === "hold";
  const table = isTable(frame);
  const att = yours ? null : (playerOf(frame, c.attacker_id) ?? playerOf(frame, frame.rival?.id));
  const holder = body.owner === "rival" ? (playerOf(frame, body.owner_id) ?? playerOf(frame, frame.rival?.id)) : null;
  const attName = yours ? "You" : (att?.name ?? "The rival");
  const holderName = body.owner === "you" ? "You" : body.owner === "rival" ? (holder?.name ?? "The rival") : null;
  const canAct = !frame.match.outcome;
  const reliefFrom = origins(frame).filter((o) => !o.besieging && o.body.id !== body.id && o.forces.ships > 0);
  const land = c.options?.land ?? null;
  const side = (who: "attacker" | "holder") => {
    const p = who === "attacker" ? att : holder;
    const mine = who === "attacker" ? yours : underYou;
    const forces = who === "attacker" ? c.forces : body.forces;
    const seen = who === "attacker" ? !!forces && hasForces(forces) : !!forces && known(forces.ships);
    const label = mine ? "Yours" : who === "attacker" ? attName : (holderName ?? "Remnant");
    return (
      <span class={`siege__side${!mine && p ? ` pl-${asSlot(p.colour)}` : ""}`}>
        <span class="label">
          {table && !mine && p ? <Mark slot={asSlot(p.colour)} size={8} /> : null} {label}
          <span class="siege__where"> · {who === "attacker" ? "orbit" : "surface"}</span>
        </span>
        {seen && forces ? (
          <ForcesInline forces={forces} class={mine ? "forces--you" : "forces--rival"} />
        ) : who === "holder" && !holderName ? (
          <span class="muted small">no garrison</span>
        ) : (
          <span class="muted small">unseen</span>
        )}
      </span>
    );
  };
  return (
    <>
      <div class="siege__sides">
        {side("attacker")}
        {side("holder")}
      </div>
      {land && canAct ? (
        <LandLine game={game} body={body} c={c} />
      ) : (
        <p class="siege__line">
          {yours
            ? hold
              ? holderName
                ? `The world is yours when the hold runs out, unless ${holderName} wins back orbit and then the surface.`
                : "The world is yours when the hold runs out, unless another fleet takes orbit from you."
              : holder?.home === body.id
                ? "Win the landing to begin the homeworld hold."
                : "Win the landing to capture this colony immediately."
            : underYou
              ? hold
                ? "Win back orbit, then the surface, before the hold runs out, or the world changes hands."
                : "The relay is cut while they hold orbit. Win orbit back to lift the blockade."
              : hold
                ? `${attName} takes ${body.name}${holderName ? ` from ${holderName}` : ""} when the hold runs out, unless someone wins orbit back first.`
                : `${attName} holds orbit${holderName ? `, cutting ${holderName}'s relay here` : ""}. A fleet you send fights ${attName} for orbit first.`}
        </p>
      )}
      {canAct ? (
        <div class="siege__actions">
          {yours ? (
            <>
              {land ? <LandButton game={game} body={body} c={c} option={land} /> : null}
              <button class="btn btn--small btn--quiet" onClick={() => game.openComposer({ origin: body.id })}>
                <Glyph name="fleet" size={13} />
                Withdraw…
              </button>
              {reliefFrom.length ? (
                <button class="btn btn--small btn--quiet" onClick={() => game.openComposer({ target: body.id, origin: reliefFrom[0]!.body.id })}>
                  <Glyph name="plus" size={13} />
                  Reinforce…
                </button>
              ) : null}
            </>
          ) : others ? (
            reliefFrom.length ? (
              <button class="btn btn--small btn--hostile" onClick={() => game.openComposer({ target: body.id, origin: reliefFrom[0]!.body.id })}>
                <Glyph name="fleet" size={13} />
                Attack…
              </button>
            ) : (
              <p class="reason">No world of yours has warships to send.</p>
            )
          ) : reliefFrom.length ? (
            <button class="btn btn--small btn--empire" onClick={() => game.openComposer({ target: body.id, origin: reliefFrom[0]!.body.id })}>
              <Glyph name="fleet" size={13} />
              Relieve {body.name}…
            </button>
          ) : (
            <p class="reason">No world of yours has warships to send.</p>
          )}
        </div>
      ) : null}
    </>
  );
}

/**
 * Troops waiting aboard after a failed landing: what landing them now would
 * do, from the engine's `land` preview (who wins the surface, when, at what
 * cost), and the held order itself.
 */
function landPreview(game: Game, body: Body): { s: StageForecast | null; reason: string | null; enabled: boolean } {
  const res = game.previewCommand({ type: "land", body: body.id });
  if (!res.ok) return { s: null, reason: res.message, enabled: false };
  const f = forecastOf(res.preview.forecast);
  return { s: f?.surface ?? null, reason: res.preview.enabled ? null : res.preview.reason, enabled: res.preview.enabled };
}

function LandLine({ game, body, c }: { game: Game; body: Body; c: Contest }) {
  const { s, reason } = landPreview(game, body);
  const troops = c.forces?.troops ?? 0;
  return (
    <p class="siege__line">
      Your landing failed; {troops > 0 ? `${fmtInt(troops)} ground ${troops === 1 ? "force waits" : "forces wait"}` : "fresh troops wait"} aboard.{" "}
      {s ? (
        <span
          class={`battle__preview${s.attacker_wins ? " is-win" : " is-loss"}`}
          data-tip={`Strength ${fmtInt(s.attack)} against ${fmtInt(s.defence)}, from the engine's forecast`}
        >
          Landing now {stageOutcome(s, "the surface")}.
        </span>
      ) : null}
      {reason ? <span class="reason"> {reason}</span> : null}
    </p>
  );
}

function LandButton({ game, body, c, option }: { game: Game; body: Body; c: Contest; option: NonNullable<ContestOptions["land"]> }) {
  const { enabled } = landPreview(game, body);
  const troops = c.forces?.troops ?? 0;
  return (
    <HoldConfirm
      class="btn btn--small btn--hostile"
      enabled={option.enabled && enabled}
      note="The surface battle starts at once."
      onGo={() => {
        game.command({ type: "land", body: body.id });
      }}
      id={`land-${body.id}`}
    >
      <Glyph name="ground_force" size={13} />
      Land {troops > 0 ? fmtInt(troops) : "them"}
    </HoldConfirm>
  );
}

// ------------------------------------------------------------------ forces

/** Whether ForcesBlock has anything to show for this world (the card's Forces tab follows it). */
export function forcesShown(frame: Frame, body: Body): boolean {
  if (hasForces(body.forces) || (body.units ?? []).length > 0) return true;
  return !frame.match.outcome && !body.contest && origins(frame).some((o) => !o.besieging && o.body.id !== body.id);
}

/** Forces at one of your worlds: what is stationed, what can be built, the queue, and the way out ("send from here"). */

export function ForcesBlock({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  const f = body.forces;
  const units = body.units ?? [];
  const over = !!frame.match.outcome;
  const others = over ? [] : origins(frame).filter((o) => !o.besieging && o.body.id !== body.id);
  const reinforce = others.length > 0 && !body.contest;
  if (!forcesShown(frame, body)) return null;
  const queued = units.some((u) => u.queued > 0);
  return (
    <div class="forces-block">
      <div class="forces-block__head">
        <Label class="section-label">Forces</Label>
        {hasForces(f) ? <ForcesInline forces={f} class="forces--you forces--big" /> : <span class="muted small">None stationed</span>}
        <span class="forces-block__acts">
          {hasForces(f) && !over && !body.contest ? (
            <button class="btn btn--small btn--quiet" onClick={() => game.openComposer({ origin: body.id })} data-tip="Then pick where on the map">
              <Glyph name="fleet" size={13} />
              Send from here…
            </button>
          ) : null}
          {reinforce ? (
            <button class="btn btn--small btn--quiet" onClick={() => game.openComposer({ target: body.id, origin: others[0]!.body.id })}>
              <Glyph name="plus" size={13} />
              Reinforce…
            </button>
          ) : null}
        </span>
      </div>
      {units.length ? (
        <ul class="units" aria-label={queued ? "Units, with the queue" : "Units"}>
          {units.map((u) => (
            <UnitRow key={u.unit} game={game} frame={frame} body={body} u={u} over={over} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function UnitRow({ game, frame, body, u, over }: { game: Game; frame: Frame; body: Body; u: UnitOption; over: boolean }) {
  const [count, setCount] = useState(1);
  const room = supportRoom(u);
  const max = Math.max(1, room === null ? 9 : Math.min(9, room));
  const n = Math.min(count, max);
  const building = u.remaining_ticks !== null && u.queued > 0;
  const progress = building ? 1 - left(game, frame, u.remaining_ticks!) / Math.max(1, u.ticks) : 0;
  const waiting = u.queued - (building ? 1 : 0);
  const res = !over ? game.previewCommand({ type: "build_unit", body: body.id, unit: u.unit, count: n }) : null;
  const p = res?.ok ? res.preview : null;
  const enabled = p ? p.enabled : u.enabled;
  const reason = p ? p.reason : u.reason;
  const cost = p ? p.cost : u.cost;
  const ticks = p?.ticks ?? u.ticks * n;
  const glyph = u.unit === "warship" ? "warship" : "ground_force";
  const short = shortOf(reason);
  const blocked = short ? `Short ${MATERIAL_WORD[short]}` : room === 0 ? "Support full" : reason;
  return (
    <li class={`unit${building ? " unit--building" : ""}`}>
      <div class="unit__head">
        <span class="unit__glyph">
          {building ? (
            <Ring value={progress} size={26} stroke={2} tone="empire">
              <Glyph name={glyph} size={12} />
            </Ring>
          ) : (
            <Glyph name={glyph} size={15} />
          )}
        </span>
        <span class="unit__name">{u.name}</span>
        <span class="unit__strength" data-tip="Strength per unit, after research and agents">
          strength <span class="num">{fmtInt(u.strength)}</span>
        </span>
        {known(u.supported.used) && known(u.supported.total) ? (
          <span class={`unit__support${room === 0 ? " is-full" : ""}`} data-tip="Supported across your worlds: in use (stationed, in flight and queued) of what your structures support">
            <span class="num">
              {fmtInt(u.supported.used)}/{fmtInt(u.supported.total)}
            </span>
          </span>
        ) : null}
      </div>
      {u.queued > 0 ? (
        <div class="unit__queue">
          <span>
            {building ? (
              <>
                Next in <span class="num">{fmtEta(left(game, frame, u.remaining_ticks!))}</span>
              </>
            ) : (
              "Queued"
            )}
            {waiting > 0 ? (
              <>
                {" "}
                · <span class="num">{fmtInt(waiting)}</span> waiting
              </>
            ) : null}
          </span>
          {waiting > 0 && !over ? (
            <button class="btn btn--small btn--quiet" onClick={() => game.command({ type: "cancel_units", body: body.id, unit: u.unit })} data-tip="Refunds the units not yet started. The one in progress finishes.">
              Cancel waiting
            </button>
          ) : null}
        </div>
      ) : !over ? (
        <div class="unit__queue">
          {!enabled && reason ? (
            <span class="muted">{reason}</span>
          ) : n > 1 ? (
            <span class="unit__each muted">
              Each <Cost cost={u.cost} /> · <span class="num">{fmtDuration(u.ticks)}</span>
            </span>
          ) : <span class="muted">None queued</span>}
        </div>
      ) : null}
      {!over ? (
        <div class="unit__order">
          <span class="unit__count" role="group" aria-label={`How many ${u.name.toLowerCase()}s`}>
            <button class="icon-btn stepper__btn" aria-label="One fewer" disabled={n <= 1} onClick={() => setCount(n - 1)}>
              <Glyph name="minus" size={11} />
            </button>
            <span class="num">×{n}</span>
            <button class="icon-btn stepper__btn" aria-label="One more" disabled={n >= max} onClick={() => setCount(n + 1)}>
              <Glyph name="plus" size={11} />
            </button>
          </span>
          <span class="infra__cost unit__total">
            {!isFree(cost) ? <Cost cost={cost} have={purseFor(frame, body.id).have} /> : null}
            <span class="infra__time">
              <Glyph name="clock" size={11} />
              <span class="num">{fmtEta(ticks)}</span>
              {u.queued > 0 && !enabled && blocked ? <span data-tip={reason ?? undefined}>· {blocked}</span> : null}
            </span>
          </span>
          <button
            type="button"
            class="btn btn--small"
            aria-disabled={!enabled}
            aria-description={!enabled && reason ? reason : undefined}
            data-tip={!enabled && reason ? reason : undefined}
            onClick={() => {
              if (enabled) game.command({ type: "build_unit", body: body.id, unit: u.unit, count: n });
            }}
          >
            Build
          </button>
        </div>
      ) : null}
    </li>
  );
}

// ------------------------------------------------------------------ hostile cards

/** A raid: its strength against the target's orbital defence, and how long the relay stays cut if it lands. */
export function RaidVersus({ option, body, tick }: { option: RaidOption; body: Body; tick: number }) {
  const intel = defenceIntel(body, tick);
  if (intel?.kind === "unknown") return <p class="versus__verdict">Orbital defence unknown. Survey before raiding.</p>;
  if (!known(option.strength) || !known(option.defence)) return null;
  const top = Math.max(1, option.strength, option.defence) * 1.12;
  const lands = option.strength > option.defence;
  return (
    <div class={`versus${lands ? " versus--enough" : ""}`}>
      <div class="versus__nums">
        <span>
          <span class="label">Raid</span> <span class="num versus__you">{fmtInt(option.strength)}</span>
        </span>
        <span>
          <span class="label">Orbital defence</span> <span class="num versus__them">{fmtInt(option.defence)}</span>
          {intel?.kind === "seen" && ` ${observationTime(intel.observedTick)}`}
        </span>
      </div>
      <div class="versus__track">
        <i class="versus__fill" style={{ width: `${(option.strength / top) * 100}%` }} />
        <b class="versus__mark" style={{ left: `${(option.defence / top) * 100}%` }} />
      </div>
      <p class="versus__verdict">
        {lands ? (
          known(option.cut_ticks) ? (
            <>
              Lands: the relay goes dark for <span class="num">{fmtDuration(option.cut_ticks)}</span>.
            </>
          ) : (
            "Lands: the relay goes dark."
          )
        ) : (
          "Turned back: their orbital defence is too strong."
        )}
      </p>
    </div>
  );
}

/** The assault shorthand: the fleet it would send and how that goes, with a way into the composer to change it. */
export function AssaultPlan({ game, body, option }: { game: Game; body: Body; option: AssaultOption }) {
  const forecast = forecastOf(option.forecast);
  const fleet = option.forces;
  const f = game.frame.value;
  if (!forecast || !known(fleet.ships)) return null;
  // at a table, whom each stage is against (a three-party siege has two)
  const ids = f && isTable(f) ? forecastSides(body, "attack") : null;
  const sides = f && ids ? { orbit: playerOf(f, ids.orbit), surface: playerOf(f, ids.surface) } : null;
  return (
    <div class="assault-plan">
      <p class="assault-plan__fleet small">
        Sends <ForcesInline forces={fleet} class="forces--you" />
      </p>
      <ForecastView forecast={forecast} observedTick={defenceTick(body)} purpose="attack" fleet={fleet} compact sides={sides} />
      {!game.over ? (
        <button class="btn btn--small btn--quiet assault-plan__adjust" onClick={() => game.openComposer({ target: body.id, origin: option.origin, forces: fleet })}>
          <Glyph name="fleet" size={13} />
          Adjust the fleet…
        </button>
      ) : null}
    </div>
  );
}
