import { useState } from "preact/hooks";
import type { AssaultOption, Body, Frame, Infra, RaidOption, UnitOption } from "../sim/contract";
import type { Game } from "../game/game";
import { INFRA_NAME, fmtDuration, fmtEta, fmtInt, isFree } from "../lib/format";
import { forecastOf, forecastSides, hasForces, holdProgress, isCapital, known, origins, supportRoom } from "../lib/war";
import { ForcesInline, ForecastView } from "./Forecast";
import { Glyph } from "./Glyph";
import { HoldConfirm } from "./PreviewButton";
import { purseFor } from "../lib/friction";
import { Bar, Cost, Label, Ring } from "./bits";
import { asSlot, isTable, playerOf } from "../lib/players";
import { Mark } from "./Mark";

/** Ticks still to run on a countdown the frame gave at `frame.tick`, at the interpolated clock. */
function left(game: Game, frame: Frame, ticks: number): number {
  return Math.max(0, ticks - (game.clock.value - frame.tick));
}

// ------------------------------------------------------------------ chips

/** Header chips: the capital, a world settling after capture, a siege. */
export function WarChips({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  const cap = isCapital(frame, body) && (body.owner === "you" || body.owner === "rival" || body.intel === "owned");
  const c = body.contest;
  const holder = body.owner === "rival" ? playerOf(frame, body.owner_id) : null;
  // a siege between two others is not an attack on you: the besieger's colour, not the alert
  const others = !!c && c.attacker !== "you" && body.owner !== "you";
  const att = others ? playerOf(frame, c!.attacker_id) : null;
  return (
    <>
      {cap ? (
        <span
          class={`chip chip--capital${body.owner === "rival" ? " chip--capital-rival" : ""}${holder ? ` pl-${asSlot(holder.colour)}` : ""}`}
          data-tip="Seat of the sovereign nexus. Losing it starts a collapse."
        >
          <Glyph name="capital" size={12} />
          Capital
        </span>
      ) : null}
      {body.pacifying_ticks !== null ? (
        <span class="chip chip--settling" data-tip="Taken recently: underproductive and vulnerable until it settles.">
          <Glyph name="pacify" size={12} />
          Settling · <span class="num">{fmtEta(left(game, frame, body.pacifying_ticks))}</span>
        </span>
      ) : null}
      {c ? (
        <span
          class={`chip chip--siege chip--siege-${c.attacker === "you" ? "yours" : others ? "others" : "theirs"}${att ? ` pl-${asSlot(att.colour)}` : ""}`}
          data-tip={others && att ? `${att.name} ${c.stage === "hold" ? "occupies" : "blockades"} this world` : undefined}
        >
          <Glyph name={c.stage === "hold" ? "hold" : "blockade"} size={12} />
          {others && att && isTable(frame) ? <Mark slot={asSlot(att.colour)} size={8} /> : null}
          {c.attacker === "you" ? (c.stage === "hold" ? "Your hold" : "Your blockade") : c.stage === "hold" ? "Occupied" : "Blockaded"}
        </span>
      ) : null}
    </>
  );
}

// ------------------------------------------------------------------ contest

/**
 * A siege at one world, from any side: the stage it is at as a short
 * timeline (orbit, surface, capture), who holds what with what, the time
 * left on a hold, and what the player can do about it.
 *
 * Three parties at a table: the besieger (in orbit, `attacker_id`), the
 * world's holder (on the surface, `owner_id`, or no one on a remnant), and
 * you, watching or about to arrive. The sim's rule for a newcomer: it fights
 * whoever holds orbit first, then the holder's garrison and defences.
 */
export function ContestBlock({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  const c = body.contest;
  if (!c) return null;
  const yours = c.attacker === "you";
  const underYou = !yours && body.owner === "you";
  // a siege between two others (or on a remnant): you are the third party
  const others = !yours && !underYou;
  const hold = c.stage === "hold";
  const remaining = hold && c.remaining_ticks !== null ? left(game, frame, c.remaining_ticks) : null;
  const length = c.hold_ticks ?? game.holds.value.get(body.id) ?? null;
  const share = holdProgress({ ...c, remaining_ticks: remaining }, length);
  const table = isTable(frame);
  const att = yours ? null : playerOf(frame, c.attacker_id) ?? playerOf(frame, frame.rival?.id);
  const holder = body.owner === "rival" ? playerOf(frame, body.owner_id) ?? playerOf(frame, frame.rival?.id) : null;
  const attName = yours ? "You" : att?.name ?? "The rival";
  const holderName = body.owner === "you" ? "You" : body.owner === "rival" ? holder?.name ?? "The rival" : null;
  // the world's own forces are the holder's: yours when they besiege you, theirs (as seen) when you or a third party besiege them
  const defender = body.forces;
  const canAct = !frame.match.outcome;
  const reliefFrom = origins(frame).filter((o) => !o.besieging && o.body.id !== body.id && o.forces.ships > 0);
  const stage = (key: "orbit" | "surface" | "capture", name: string) => {
    const state =
      key === "orbit" ? "taken" : key === "surface" ? (hold ? "taken" : "open") : hold ? "running" : "open";
    return (
      <li class={`siege__step siege__step--${state}`} key={key}>
        <span class="siege__dot" aria-hidden="true" />
        <span class="siege__name">{name}</span>
        <span class="siege__who">
          {key === "orbit"
            ? `${attName} ${yours ? "hold" : "holds"} it`
            : key === "surface"
              ? hold
                ? `${yours ? "Your" : others && table ? `${attName}'s` : "Their"} troops are down`
                : holderName
                  ? `${holderName} ${holderName === "You" ? "hold" : "holds"} it`
                  : "No one holds it"
              : hold && remaining !== null
                ? `in ${fmtEta(remaining)}`
                : "after a hold"}
        </span>
      </li>
    );
  };
  const title = yours ? (hold ? "Your hold" : "Your blockade") : others ? (hold ? `Occupied by ${attName}` : `Blockaded by ${attName}`) : hold ? "Occupied" : "Blockaded";
  const side = (who: "attacker" | "holder") => {
    const p = who === "attacker" ? att : holder;
    const mine = who === "attacker" ? yours : underYou;
    const forces = who === "attacker" ? c.forces : defender;
    const seen = who === "attacker" ? !!forces && hasForces(forces) : !!forces && known(forces.ships);
    const label = mine ? "Yours" : who === "attacker" ? attName : holderName ?? "Remnant";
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
    <div
      class={`siege siege--${yours ? "yours" : others ? "others" : "theirs"} siege--${c.stage}${others && att ? ` pl-${asSlot(att.colour)}` : ""}`}
      role="group"
      aria-label={yours ? "Your siege" : others ? `${title} siege` : "Under siege"}
    >
      <div class="siege__head">
        <Label class="section-label">
          {others && table && att ? <Mark slot={asSlot(att.colour)} size={10} /> : <Glyph name={hold ? "hold" : "blockade"} size={12} class="siege__mark" />}
          {title}
        </Label>
        {remaining !== null ? (
          <Ring value={share ?? 0} size={44} stroke={3} tone={yours ? "empire" : others ? "player" : "alert"}>
            <span class="num siege__clock">{fmtEta(remaining)}</span>
          </Ring>
        ) : null}
      </div>
      <ol class="siege__steps">
        {stage("orbit", "Orbit")}
        {stage("surface", "Surface")}
        {stage("capture", "Capture")}
      </ol>
      <div class="siege__sides">
        {side("attacker")}
        {side("holder")}
      </div>
      <p class="siege__line">
        {yours
          ? hold
            ? holderName
              ? `The world is yours when the hold runs out, unless ${holderName} wins back orbit and then the surface.`
              : "The world is yours when the hold runs out, unless another fleet takes orbit from you."
            : "The relay below is cut while you hold orbit. Land ground forces to begin a hold."
          : underYou
            ? hold
              ? "Win back orbit, then the surface, before the hold runs out, or the world changes hands."
              : "The relay is cut while they hold orbit. Win orbit back to lift the blockade."
            : hold
              ? `${attName} takes ${body.name}${holderName ? ` from ${holderName}` : ""} when the hold runs out, unless someone wins orbit back first.`
              : `${attName} holds orbit${holderName ? `, cutting ${holderName}'s relay here` : ""}.`}
      </p>
      {others ? (
        <p class="siege__line siege__line--third">
          A fleet you send fights {attName} for orbit first, then {holderName ? `${holderName}'s garrison and defences` : "whatever holds the surface"}.
        </p>
      ) : null}
      {canAct ? (
        <div class="siege__actions">
          {yours ? (
            <>
              <button class="btn btn--small btn--quiet" onClick={() => game.openComposer({ origin: body.id })}>
                <Glyph name="fleet" size={13} />
                Withdraw…
              </button>
              {reliefFrom.length ? (
                <button class="btn btn--small btn--quiet" onClick={() => game.openComposer({ target: body.id, origin: reliefFrom[0]!.body.id })}>
                  <Glyph name="plus" size={13} />
                  Reinforce the siege…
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
    </div>
  );
}

// ------------------------------------------------------------------ forces

/** Forces at one of your worlds: what is stationed, what can be built, the queue, and the way out ("send from here"). */
export function ForcesBlock({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  const f = body.forces;
  const units = body.units ?? [];
  const over = !!frame.match.outcome;
  const others = over ? [] : origins(frame).filter((o) => !o.besieging && o.body.id !== body.id);
  const reinforce = others.length > 0 && !body.contest;
  if (!hasForces(f) && units.length === 0 && !reinforce) return null;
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
          <span class="unit__total">
            {!isFree(cost) ? <Cost cost={cost} have={purseFor(frame, body.id).have} /> : null}
            <span class="infra__time">
              <Glyph name="clock" size={11} />
              <span class="num">{fmtDuration(ticks)}</span>
            </span>
          </span>
          <button
            type="button"
            class="btn btn--small"
            aria-disabled={!enabled}
            onClick={() => {
              if (enabled) game.command({ type: "build_unit", body: body.id, unit: u.unit, count: n });
            }}
          >
            Build
          </button>
        </div>
      ) : null}
      {n > 1 ? (
        <p class="unit__each muted small">
          each <Cost cost={u.cost} /> · <span class="num">{fmtDuration(u.ticks)}</span>
        </p>
      ) : null}
      {!over && !enabled && reason ? <p class="reason">{reason}</p> : null}
    </li>
  );
}

// ------------------------------------------------------------------ orbit

/**
 * Orbital slots as objects: one berth per slot, taken ones carrying their
 * installation's glyph, free ones dashed. "Two of three berths taken."
 */
export function Berths({ body, rows }: { body: Body; rows: Infra[] }) {
  const s = body.orbital_slots;
  if (!s || !known(s.total)) return null;
  const built = rows.filter((r) => r.orbital && r.level > 0);
  const tiles = Array.from({ length: Math.max(s.total, s.used) }, (_, i) => built[i] ?? (i < s.used ? null : undefined));
  const full = s.used >= s.total;
  const words = ["none", "one", "two", "three", "four", "five", "six"];
  const say = (n: number) => words[n] ?? String(n);
  return (
    <div class={`berths${full ? " berths--full" : ""}`} role="img" aria-label={`${say(s.total)} berths, ${say(s.used)} taken`}>
      {tiles.map((t, i) => (
        <span key={i} class={`berth${t === undefined ? " berth--free" : " berth--taken"}`} data-tip={t ? INFRA_NAME[t.kind] : t === null ? "Taken" : "Free berth"}>
          {t ? <Glyph name={t.kind} size={13} /> : t === null ? <Glyph name="berth" size={13} /> : null}
        </span>
      ))}
      <span class="berths__say">
        {say(s.total).replace(/^./, (m) => m.toUpperCase())} {s.total === 1 ? "berth" : "berths"}, {say(s.used)} taken
      </span>
    </div>
  );
}

// ------------------------------------------------------------------ capital

/** Move the capital here: cost, time, held to confirm. While it is under way, its progress. */
export function RelocateBlock({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  const opt = body.relocate;
  const rel = game.relocation.value;
  const moving = rel && rel.body === body.id ? rel : null;
  if (!opt && !moving) return null;
  if (moving && moving.ticks > 0) {
    const done = Math.max(0, Math.min(1, (game.clock.value - moving.from) / moving.ticks));
    const rest = Math.max(0, moving.ticks - (game.clock.value - moving.from));
    return (
      <div class="relocate relocate--moving">
        <Label class="section-label">
          <Glyph name="relocate" size={12} />
          The capital is moving here
        </Label>
        <Bar value={done} tone="empire" />
        <p class="small">
          Seated in <span class="num">{fmtEta(rest)}</span>.
        </p>
      </div>
    );
  }
  if (!opt || frame.match.outcome) return null;
  const urgent = !!frame.collapse;
  return (
    <div class={`relocate${urgent ? " relocate--urgent" : ""}`}>
      <Label class="section-label">
        <Glyph name="relocate" size={12} />
        Move the capital here
      </Label>
      <div class="action__row">
        <span class="infra__cost">
          <Cost cost={opt.cost} have={frame.stockpiles} />
          <span class="infra__time">
            <Glyph name="clock" size={11} />
            <span class="num">{fmtDuration(opt.ticks)}</span>
          </span>
        </span>
        <HoldConfirm
          class={`btn btn--small ${urgent ? "btn--alert" : "btn--empire"}`}
          onGo={() => game.command({ type: "relocate_capital", body: body.id })}
          note="The sovereign nexus moves; the order cannot be undone."
          id={`relocate-${body.id}`}
          enabled={opt.enabled}
        >
          <Glyph name="capital" size={13} />
          Relocate
        </HoldConfirm>
      </div>
      {!opt.enabled && opt.reason ? <p class="reason">{opt.reason}</p> : null}
    </div>
  );
}

// ------------------------------------------------------------------ hostile cards

/** A raid: its strength against the target's orbital defence, and how long the relay stays cut if it lands. */
export function RaidVersus({ option }: { option: RaidOption }) {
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
      <ForecastView forecast={forecast} purpose="attack" fleet={fleet} compact sides={sides} />
      {!game.over ? (
        <button class="btn btn--small btn--quiet assault-plan__adjust" onClick={() => game.openComposer({ target: body.id, origin: option.origin, forces: fleet })}>
          <Glyph name="fleet" size={13} />
          Adjust the fleet…
        </button>
      ) : null}
    </div>
  );
}
