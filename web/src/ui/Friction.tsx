/**
 * Friction: incidents, and worlds cut off from the network that run on
 * their own stock. Every sentence about what an answer does is the sim's; this file arranges them and keeps the clocks running.
 */
import type { Body, Frame, Incident, IncidentResponse } from "../sim/contract";
import type { Game } from "../game/game";
import { INFRA_NAME, MATERIALS, fmtDuration, fmtEta, fmtInt, fmtRate, isFree } from "../lib/format";
import { anyStock, defaultResponse, incidentLeft, openIncident, purseFor, responsesInOrder } from "../lib/friction";
import type { InfraKind } from "../sim/contract";
import { Glyph } from "./Glyph";
import { Cost, Label, MaterialAmount, Term } from "./bits";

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
      <div class="local__head" data-tip={stock && anyStock(stock) ? "What is left joins your pool when it reconnects; if it is captured, the captor takes it." : undefined}>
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
          <p class="local__line small">
            Orders here are paid from this stock, not your pool.
            {income && (income.common || income.volatiles || income.rare) ? (
              <span class="muted">
                {" "}
                It banks{" "}
                {MATERIALS.filter((m) => income[m] > 0).map((m, i, all) => (
                  <span key={m}>
                    <span class={`num t-${m}`}>{fmtRate(income[m])}</span> {m}
                    {i < all.length - 1 ? ", " : ""}
                  </span>
                ))}{" "}
                a second.
              </span>
            ) : null}
          </p>
        </>
      ) : (
        <p class="local__line small">Its output is out of your network until it reconnects.</p>
      )}
      {builds.length || units.length ? (
        <ul class="local__work">
          {builds.map((i) => (
            <li key={i.kind}>
              <Glyph name={i.kind} size={12} />
              {i.project!.kind === "recycle" ? "Recycling" : i.project!.kind === "repair" ? "Repairing" : i.level === 0 ? "Building" : "Upgrading"} {INFRA_NAME[i.kind].toLowerCase()}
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

