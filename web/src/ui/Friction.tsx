/**
 * Friction: incidents, overdrive, and worlds cut off from the network that
 * run on their own stock. Every sentence about what an answer or a switch
 * does is the sim's; this file arranges them and keeps the clocks running.
 */
import type { Body, Frame, Incident, IncidentResponse } from "../sim/contract";
import type { Game } from "../game/game";
import { INFRA_NAME, MATERIALS, fmtDuration, fmtEta, fmtInt, fmtRate, isFree } from "../lib/format";
import { anyStock, defaultResponse, incidentLeft, openIncident, purseFor, responsesInOrder } from "../lib/friction";
import type { InfraKind } from "../sim/contract";
import { Glyph } from "./Glyph";
import { Cost, Label, MaterialAmount, Term } from "./bits";
import { useLayoutEffect, useState } from "preact/hooks";
import { overdriveAction } from "../lib/previewMath";
import { enterPreview, leavePreview } from "./preview";

/** The sim's infra name, when the incident names a family the contract knows. */
function infraName(infra: string | null): string | null {
  if (!infra) return null;
  return infra in INFRA_NAME ? INFRA_NAME[infra as InfraKind] : null;
}

// ------------------------------------------------------------------ incidents

/**
 * The open incident, as a card at the foot of the map: it arrives quietly,
 * but its clock is always in sight. The cause and every answer are the
 * sim's; the answer that applies if nobody acts is marked. When an agent
 * will answer, the card says so and calms. It never moves the camera and
 * works beside the composer and the mind drawer.
 */
export function IncidentCard({ game }: { game: Game }) {
  const f = game.frame.value;
  if (!f || f.match.outcome) return null;
  const inc = openIncident(f);
  if (!inc) return null;
  return <Card game={game} f={f} inc={inc} more={f.incidents.length - 1} key={inc.id} />;
}

function Card({ game, f, inc, more }: { game: Game; f: Frame; inc: Incident; more: number }) {
  const body = f.bodies.find((b) => b.id === inc.body) ?? null;
  const left = incidentLeft(inc, f.tick, game.clock.value);
  const total = Math.max(left, inc.remaining_ticks, 1);
  const lapse = defaultResponse(inc);
  const agent = !!inc.agent_note;
  const name = infraName(inc.infra);
  const purse = purseFor(f, inc.body);
  const urgent = !agent && left <= 8;
  return (
    <section class={`incident${agent ? " incident--agent" : ""}${urgent ? " incident--urgent" : ""}`} role="alert" aria-labelledby={`incident-${inc.id}`}>
      <header class="incident__head">
        <Glyph name={agent ? "agent" : "incident"} size={15} class="incident__mark" />
        <div class="incident__titles">
          <Label>
            <Term k="incident">Incident</Term>
            {body ? <> · {body.name}</> : null}
            {name ? <> · {name}</> : null}
          </Label>
          <h3 class="incident__title" id={`incident-${inc.id}`}>
            {inc.title}
          </h3>
        </div>
        <span class="incident__clock" aria-label={`${fmtEta(left)} to answer`}>
          <span class="num">{fmtEta(left)}</span>
        </span>
      </header>
      <div class="incident__bar" aria-hidden="true">
        <i style={{ transform: `scaleX(${Math.max(0, Math.min(1, left / total))})` }} />
      </div>
      <p class="incident__cause">{inc.text}</p>
      {agent ? (
        <p class="incident__agent">
          <Glyph name="agent" size={12} />
          {inc.agent_note}
          {inc.agent_response_ticks !== null && inc.agent_response_ticks !== undefined ? (
            <span class="incident__agent-clock">
              {" · "}
              answers in <span class="num">{fmtEta(Math.max(0, inc.agent_response_ticks - (game.clock.value - f.tick)))}</span>
            </span>
          ) : null}
        </p>
      ) : null}
      <ul class="incident__answers">
        {responsesInOrder(inc).map((r) => (
          <Answer key={r.id} game={game} inc={inc} r={r} lapse={r.id === lapse?.id} have={purse.have} />
        ))}
      </ul>
      <footer class="incident__foot">
        {lapse ? (
          <span class="muted small">
            {agent ? "If the agent cannot act, " : "If nobody answers in time, "}
            <span class="incident__lapse">{lapse.label.toLowerCase()}</span> applies.
          </span>
        ) : (
          <span />
        )}
        {more > 0 ? <span class="muted small">+{more} more</span> : null}
        {body ? (
          <button class="btn btn--quiet btn--small" onClick={() => game.focus(body.id, name ? { infra: inc.infra as InfraKind } : {})}>
            Show
            <Glyph name="arrow" size={12} />
          </button>
        ) : null}
      </footer>
    </section>
  );
}

function Answer({ game, inc, r, lapse, have }: { game: Game; inc: Incident; r: IncidentResponse; lapse: boolean; have: Frame["stockpiles"] }) {
  const id = `incident-${inc.id}-${r.id}`;
  return (
    <li class={`incident__answer${lapse ? " is-default" : ""}${r.enabled ? "" : " is-off"}`} data-tip={r.effect}>
      <p class="incident__effect">{r.effect}</p>
      {!r.enabled && r.reason ? (
        <p class="reason" id={`${id}-reason`}>
          {r.reason}
        </p>
      ) : null}
      <div class="incident__row">
        {isFree(r.cost) ? <span class="cost cost--free">No cost</span> : <Cost cost={r.cost} have={have} />}
        {r.outage_ticks ? (
          <span class="incident__outage" data-tip="How long this answer takes the installation offline">
            <Glyph name="clock" size={11} /> offline <span class="num">{fmtDuration(r.outage_ticks)}</span>
          </span>
        ) : null}
        {lapse ? <span class="chip chip--quiet">if nothing is done</span> : null}
        <button
          type="button"
          class={`btn btn--small${lapse ? " btn--quiet" : ""}`}
          aria-disabled={!r.enabled}
          aria-describedby={!r.enabled && r.reason ? `${id}-reason` : undefined}
          onClick={() => {
            if (r.enabled) game.command({ type: "respond_incident", incident: inc.id, response: r.id });
          }}
        >
          {r.label}
        </button>
      </div>
    </li>
  );
}

// ------------------------------------------------------------------ overdrive

/**
 * Overdrive on an owned world: a switch that states the bargain, in the sim's
 * words, before it is flipped (on hover and focus, and always while on). The
 * way back is the same switch, named for what it does.
 */
export function OverdriveBlock({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  const o = body.overdrive;
  const [peek, setPeek] = useState(false);
  // the sim's numbers for flipping it now: hovering the switch redraws the gauge with them
  const action = overdriveAction(body);
  const key = action ? `${body.id}:${action.on}` : "";
  useLayoutEffect(() => () => {
    if (!action) return;
    leavePreview(action, "pointer");
    leavePreview(action, "focus");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!o || frame.match.outcome) return null;
  const id = `overdrive-${body.id}`;
  const showing = o.on || peek;
  const d = o.delta;
  const changes = !!d && (d.energy !== 0 || d.capacity !== 0 || d.throughput !== 0);
  return (
    <div class={`overdrive${o.on ? " overdrive--on" : ""}${peek && !o.on ? " overdrive--peek" : ""}`}>
      <div class="overdrive__row">
        <span class="overdrive__name">
          <Glyph name="overdrive" size={14} />
          <Term k="overdrive">Overdrive</Term>
          <span class={`chip ${o.on ? "chip--overdrive" : "chip--quiet"}`}>{o.on ? "on" : "off"}</span>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={o.on}
          class={`btn btn--small ${o.on ? "btn--overdrive-off" : "btn--overdrive"}`}
          aria-disabled={!o.enabled}
          aria-describedby={`${id}-effect${!o.enabled && o.reason ? ` ${id}-reason` : ""}`}
          onPointerEnter={(e) => {
            if (e.pointerType === "touch") return;
            setPeek(true);
            if (action) enterPreview(action, "pointer");
          }}
          onPointerLeave={() => {
            setPeek(false);
            if (action) leavePreview(action, "pointer");
          }}
          onFocus={(e) => {
            setPeek(true);
            if (action && e.currentTarget.matches(":focus-visible")) enterPreview(action, "focus");
          }}
          onBlur={() => {
            setPeek(false);
            if (action) leavePreview(action, "focus");
          }}
          onClick={() => {
            if (o.enabled) game.command({ type: "set_overdrive", body: body.id, on: !o.on });
          }}
        >
          {o.on ? "Return to normal" : "Overdrive"}
        </button>
      </div>
      <p class={`overdrive__effect${showing ? "" : " is-quiet"}`} id={`${id}-effect`}>
        {o.effect}
      </p>
      {d && changes ? (
        <p class={`overdrive__delta${showing ? "" : " is-quiet"}`} aria-label={`${o.on ? "Returning to normal" : "Switching on"} would change throughput by ${d.throughput}`}>
          <span class="muted">{o.on ? "Back to normal" : "Switched on"}:</span>
          <DeltaNum label="energy" n={d.energy} />
          <DeltaNum label="capacity" n={d.capacity} />
          <DeltaNum label="throughput" n={d.throughput} strong />
          {o.would_unstall && !o.on ? <span class="overdrive__unstall">restarts the stalled run</span> : null}
        </p>
      ) : null}
      {!o.enabled && o.reason ? (
        <p class="reason" id={`${id}-reason`}>
          {o.reason}
        </p>
      ) : null}
    </div>
  );
}

function DeltaNum({ label, n, strong }: { label: string; n: number; strong?: boolean }) {
  if (n === 0) return null;
  return (
    <span class={`overdrive__d${strong ? " overdrive__d--main" : ""}${n < 0 ? " overdrive__d--neg" : ""}`}>
      <span class="num">
        {n > 0 ? "+" : "−"}
        {fmtInt(Math.abs(n))}
      </span>{" "}
      {label}
    </span>
  );
}

// ------------------------------------------------------------------ cut off

/**
 * A world of yours cut off from the network, running on its own: what it
 * holds, what it banks, what it is still building, and that its orders are
 * paid from that stock. What reaches the pool on reconnection is what is
 * left; the sim says how much when it happens.
 */
export function LocalStockBlock({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  if (body.owner !== "you" || !body.disconnected) return null;
  const stock = body.local_stock;
  const income = body.output?.income ?? null;
  const builds = (body.infrastructure ?? []).filter((i) => i.project);
  const units = (body.units ?? []).filter((u) => u.queued > 0);
  const t = game.clock.value - frame.tick;
  return (
    <div class="local" aria-label="Running on its own stock">
      <div class="local__head">
        <Glyph name="isolated" size={14} />
        <Label>
          <Term k="cutoff">Cut off</Term>: running on its own stock
        </Label>
      </div>
      {stock ? (
        <>
          <div class="local__stock">
            {MATERIALS.map((m) => (
              <MaterialAmount key={m} m={m} n={stock[m]} />
            ))}
          </div>
          {income && (income.common || income.volatiles || income.rare) ? (
            <p class="local__line muted small">
              Banks{" "}
              {MATERIALS.filter((m) => income[m] > 0).map((m, i, all) => (
                <span key={m}>
                  <span class={`num t-${m}`}>{fmtRate(income[m])}</span> {m}
                  {i < all.length - 1 ? ", " : ""}
                </span>
              ))}{" "}
              a second from its own extraction.
            </p>
          ) : null}
          <p class="local__line small">Orders here are paid from this stock, not your pool.</p>
          {anyStock(stock) ? (
            <p class="local__line muted small">What is left joins your pool when it reconnects; if it is captured, the captor takes it.</p>
          ) : null}
        </>
      ) : (
        <p class="local__line small">Its output is out of your network until it reconnects.</p>
      )}
      {builds.length || units.length ? (
        <ul class="local__work">
          {builds.map((i) => (
            <li key={i.kind}>
              <Glyph name={i.kind} size={12} />
              {i.project!.kind === "repair" ? "Repairing" : i.level === 0 ? "Building" : "Upgrading"} {INFRA_NAME[i.kind].toLowerCase()}
              <span class="num">{fmtEta(Math.max(0, i.project!.remaining_ticks - t))}</span>
            </li>
          ))}
          {units.map((u) => (
            <li key={u.unit}>
              <Glyph name={u.unit} size={12} />
              <span class="num">{fmtInt(u.queued)}</span> {u.name.toLowerCase()} queued
              {u.remaining_ticks !== null ? <span class="num">{fmtEta(Math.max(0, u.remaining_ticks - t))}</span> : null}
            </li>
          ))}
        </ul>
      ) : stock ? (
        <p class="local__line muted small">Nothing under construction here.</p>
      ) : null}
    </div>
  );
}

/** A rival world cut off from its owner's network, as far as you can see (your blockade, or a raid). */
export function RivalCutLine({ body }: { body: Body }) {
  if (body.owner !== "rival" || !body.disconnected) return null;
  return (
    <p class="local__rival small">
      <Glyph name="isolated" size={13} />
      Cut off from their network: its output does not reach their pool.
    </p>
  );
}

