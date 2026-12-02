import { useEffect, useRef } from "preact/hooks";
import type { Body, ExpeditionOption, Frame, Infra, Transit } from "../sim/contract";
import type { Game } from "../game/game";
import {
  CONDITION_NAME,
  INFRA_NAME,
  INTEL_NAME,
  KIND_NAME,
  LEVEL3_NAME,
  STAT_NAME,
  fmtDuration,
  fmtEta,
  fmtInt,
  fmtRate,
} from "../lib/format";
import { HAZARD_LINE, REMNANT_LINE, TRAIT_NAME, traitMeaning, verdict } from "../lib/text";
import { projectAction, type PreviewAction } from "../lib/previewMath";
import { ActionReason, PreviewButton } from "./PreviewButton";
import { Glyph } from "./Glyph";
import { Bar, Cost, Label, LevelPips, Pips, Term } from "./bits";

export function WorldPanel({ game }: { game: Game }) {
  const f = game.frame.value;
  const id = game.selected.value;
  if (!f) return null;
  const body = id === null ? null : f.bodies.find((b) => b.id === id) ?? null;
  if (!body) return <SystemDirectory game={game} frame={f} />;
  return (
    <section class="panel world" aria-labelledby="world-title" key={body.id}>
      <BodyHeader game={game} frame={f} body={body} />
      <div class="panel__body">
        {body.intel === "obscured" ? <ObscuredView game={game} frame={f} body={body} /> : null}
        {body.intel === "surveyed" ? <SurveyedView game={game} frame={f} body={body} /> : null}
        {body.intel === "owned" ? <OwnedView game={game} frame={f} body={body} /> : null}
      </div>
    </section>
  );
}

function parentName(frame: Frame, body: Body): string | null {
  if (body.orbit.parent === null) return null;
  return frame.bodies.find((b) => b.id === body.orbit.parent)?.name ?? null;
}

function BodyHeader({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  const parent = parentName(frame, body);
  const status = body.is_home ? "Homeworld" : INTEL_NAME[body.intel];
  return (
    <header class={`panel__head world__head world__head--${body.intel}`}>
      <div class="world__kicker">
        <span class="world__class">
          <Glyph name={body.kind} size={14} />
          {KIND_NAME[body.kind]}
          {parent ? <span class="muted"> of {parent}</span> : null}
        </span>
        <button class="icon-btn" onClick={() => game.select(null)} aria-label="Close world panel" data-tip="Close (Esc)">
          <Glyph name="close" size={14} />
        </button>
      </div>
      <h2 id="world-title" class="world__name">
        {body.name}
      </h2>
      <div class="world__status">
        {body.intel === "owned" ? (
          <span class="chip chip--empire">
            <Glyph name="mark" size={12} />
            {status}
          </span>
        ) : (
          <span class={`chip chip--${body.intel}`}>
            {body.intel === "obscured" ? <Term k="obscured" /> : <Term k="surveyed" />}
          </span>
        )}
        {body.intel === "owned" ? (
          body.connected ? (
            <span class="world__link">
              <Glyph name="relay" size={13} />
              <Term k="relay">Relay</Term> connected
            </span>
          ) : (
            <span class="world__link world__link--off">
              <Glyph name="relay" size={13} />
              Disconnected: local only
            </span>
          )
        ) : null}
      </div>
    </header>
  );
}

// ---------------------------------------------------------------- obscured

function ObscuredView({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  const inbound = frame.transits.find((t) => t.destination === body.id && t.kind === "survey");
  return (
    <>
      <p class="lede">
        Known only by its orbit and class. A survey reveals its deposits, energy potential, build capacity and hazards.
      </p>
      <dl class="unknowns" aria-label="Unknown traits">
        {(["richness", "energy_potential", "build_capacity"] as const).map((k) => (
          <div key={k}>
            <dt>{TRAIT_NAME[k]}</dt>
            <dd>unknown</dd>
          </div>
        ))}
      </dl>
      {inbound ? (
        <TransitCard game={game} frame={frame} transit={inbound} />
      ) : body.survey ? (
        <ExpeditionCard
          bodyId={body.id}
          frame={frame}
          option={body.survey}
          kind="survey"
          title="Survey probe"
          note="Reveals this world's traits on arrival. Permanent."
          action="Send survey probe"
          onGo={() => game.command({ type: "survey", target: body.id })}
        />
      ) : (
        <p class="reason">No probe can reach it from your worlds right now.</p>
      )}
    </>
  );
}

// ---------------------------------------------------------------- surveyed

function Traits({ body, compact }: { body: Body; compact?: boolean }) {
  const t = body.traits;
  if (!t) return null;
  return (
    <ul class={`traits${compact ? " traits--compact" : ""}`}>
      {(["energy_potential", "build_capacity", "richness"] as const).map((k) => (
        <li key={k} class={`trait trait--${k}`} data-tip={compact ? traitMeaning(k, t[k]) : undefined}>
          <span class="trait__name">{TRAIT_NAME[k]}</span>
          <LevelPips level={t[k]} />
          <span class={`trait__level trait__level--${t[k]}`}>{LEVEL3_NAME[t[k]]}</span>
          {compact ? null : <span class="trait__meaning">{traitMeaning(k, t[k])}</span>}
        </li>
      ))}
      {t.hazard ? (
        <li class="trait trait--flag trait--hazard">
          <Glyph name="hazard" size={13} />
          <span class="trait__meaning">{HAZARD_LINE}</span>
        </li>
      ) : null}
      {t.remnant ? (
        <li class="trait trait--flag trait--remnant">
          <Glyph name="remnant" size={13} />
          <span class="trait__meaning">{REMNANT_LINE}</span>
        </li>
      ) : null}
    </ul>
  );
}

function SurveyedView({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  const inbound = frame.transits.find((t) => t.destination === body.id && t.kind === "claim");
  return (
    <>
      {body.traits ? <p class="verdict-line">{verdict(body.traits)}</p> : null}
      <Traits body={body} />
      {inbound ? (
        <TransitCard game={game} frame={frame} transit={inbound} />
      ) : body.claim ? (
        <ExpeditionCard
          bodyId={body.id}
          frame={frame}
          option={body.claim}
          kind="claim"
          title="Colony package"
          note="Claims the world and links it to your relay network on arrival."
          action={`Claim ${body.name}`}
          onGo={() => game.command({ type: "claim", target: body.id })}
        />
      ) : null}
    </>
  );
}

// ----------------------------------------------------------- expeditions

function ExpeditionCard(props: {
  bodyId: number;
  frame: Frame;
  option: ExpeditionOption;
  kind: "survey" | "claim";
  title: string;
  note: string;
  action: string;
  onGo: () => void;
}) {
  const { frame, option, kind, bodyId } = props;
  const action: PreviewAction = { bodyId, kind, option };
  const origin = frame.bodies.find((b) => b.id === option.origin)?.name ?? "your world";
  return (
    <div class={`action action--${kind}`} id={`action-${kind}`}>
      <div class="action__head">
        <Label>{props.title}</Label>
        <span class="action__time">
          <Glyph name="clock" size={12} />
          <span class="num">{fmtDuration(option.ticks)}</span> from {origin}
        </span>
      </div>
      <p class="action__note">{props.note}</p>
      <div class="action__row">
        <Cost cost={option.cost} have={frame.stockpiles} />
        <PreviewButton frame={frame} action={action} class={`btn ${kind === "claim" ? "btn--empire" : "btn--primary"}`} onGo={props.onGo}>
          <Glyph name={kind === "claim" ? "colony" : "probe"} size={14} />
          {props.action}
        </PreviewButton>
      </div>
      <ActionReason frame={frame} action={action} />
    </div>
  );
}

function TransitCard({ game, frame, transit }: { game: Game; frame: Frame; transit: Transit }) {
  const t = game.clock.value;
  const span = Math.max(1, transit.arrive_tick - transit.depart_tick);
  const p = (t - transit.depart_tick) / span;
  const origin = frame.bodies.find((b) => b.id === transit.origin)?.name ?? "home";
  return (
    <div class={`action action--transit action--${transit.kind}`}>
      <div class="action__head">
        <Label>{transit.kind === "survey" ? "Probe en route" : "Colony package en route"}</Label>
        <span class="action__time">
          arrives in <span class="num">{fmtEta(transit.arrive_tick - t)}</span>
        </span>
      </div>
      <Bar value={p} tone={transit.kind === "claim" ? "empire" : undefined} />
      <p class="action__note">
        Launched from {origin}. {transit.kind === "survey" ? "Traits will be revealed on arrival." : "The relay link lights when it lands."}
      </p>
    </div>
  );
}

// ------------------------------------------------------------------- owned

function OwnedView({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  const out = body.output;
  const rows = body.infrastructure ?? [];
  const active = rows.filter((r) => r.upgrade || r.repair || r.project);
  const passive = rows.filter((r) => !(r.upgrade || r.repair || r.project));
  return (
    <>
      {out ? (
        <div class="output" aria-label="This world's contribution per second">
          <span class="output__item t-energy" data-tip="Energy from this world">
            <Glyph name="energy" size={13} />
            <span class="num">{fmtInt(out.energy)}</span>
          </span>
          <span class="output__item t-capacity" data-tip="Datacenter capacity on this world">
            <Glyph name="capacity" size={13} />
            <span class="num">{fmtInt(out.capacity)}</span>
          </span>
          {(["common", "volatiles", "rare"] as const).map((m) =>
            out.income[m] !== 0 ? (
              <span key={m} class={`output__item t-${m}`} data-tip={`${STAT_NAME[m]} per second`}>
                <Glyph name={m} size={13} />
                <span class="num">{fmtRate(out.income[m])}</span>
              </span>
            ) : null,
          )}
        </div>
      ) : null}
      <Traits body={body} compact />
      <Label class="section-label">Infrastructure</Label>
      <ul class="infra-list">
        {active.map((inf) => (
          <InfraRow key={inf.kind} game={game} frame={frame} body={body} infra={inf} />
        ))}
      </ul>
      {passive.length ? (
        <ul class="infra-list infra-list--passive">
          {passive.map((inf) => (
            <InfraRow key={inf.kind} game={game} frame={frame} body={body} infra={inf} />
          ))}
        </ul>
      ) : null}
    </>
  );
}

function statClass(stat: string): string {
  return `t-${stat}`;
}

function InfraRow({ game, frame, body, infra }: { game: Game; frame: Frame; body: Body; infra: Infra }) {
  const ref = useRef<HTMLLIElement>(null);
  const hl = game.highlight.value;
  const lit = !!hl && hl.body === body.id && hl.infra === infra.kind && performance.now() - hl.at < 4000;
  useEffect(() => {
    if (lit) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [lit, hl?.at]);

  const passive = !infra.upgrade && !infra.repair && !infra.project;
  const cond = infra.condition;
  const eff = infra.effect;
  const built = infra.level > 0;
  const action = projectAction(body, infra);
  const isRepair = !!infra.repair;
  return (
    <li
      ref={ref}
      class={`infra${passive ? " infra--passive" : ""}${!built ? " infra--unbuilt" : ""}${cond && cond !== "operational" ? ` infra--${cond}` : ""}${lit ? " infra--lit" : ""}`}
      id={`infra-${body.id}-${infra.kind}`}
    >
      <div class="infra__head">
        <span class={`infra__glyph ${eff ? statClass(eff.stat) : ""}`}>
          <Glyph name={infra.kind} size={15} />
        </span>
        <span class="infra__name">{INFRA_NAME[infra.kind]}</span>
        {cond && cond !== "operational" ? <span class={`chip chip--${cond}`}>{CONDITION_NAME[cond]}</span> : null}
        <Pips value={infra.level} max={infra.max_level} class="pips--level" />
      </div>
      {eff ? (
        <div class="infra__effect">
          <span class={statClass(eff.stat)}>{STAT_NAME[eff.stat]}</span>
          <span class="num">{fmtInt(eff.current)}</span>
          {eff.next !== eff.current && !passive ? (
            <>
              <Glyph name="arrow" size={12} class="infra__arrow" />
              <span class={`num ${statClass(eff.stat)}`}>{fmtInt(eff.next)}</span>
              <span class="muted">at level {infra.level + 1}</span>
            </>
          ) : null}
        </div>
      ) : !built ? (
        <div class="infra__effect muted">Not built</div>
      ) : null}
      {cond === "degraded" || cond === "offline" ? (
        <div class={`infra__warn infra__warn--${cond}`}>
          {cond === "offline" ? "Offline: producing nothing until repaired." : "Degraded: output reduced until repaired."}
        </div>
      ) : null}
      {infra.project ? (
        <ProjectProgress game={game} frame={frame} infra={infra} />
      ) : action ? (
        <div class="infra__action">
          <span class="infra__cost">
            <Cost cost={action.option.cost} have={frame.stockpiles} />
            <span class="infra__time">
              <Glyph name="clock" size={11} />
              <span class="num">{fmtDuration(action.option.ticks)}</span>
            </span>
          </span>
          <PreviewButton
            frame={frame}
            action={action}
            class={`btn btn--small${isRepair ? " btn--alert" : ""}`}
            onGo={() => game.command({ type: isRepair ? "repair" : "upgrade", body: body.id, infra: infra.kind })}
          >
            {isRepair ? "Repair" : built ? "Upgrade" : "Build"}
          </PreviewButton>
        </div>
      ) : null}
      {action ? <ActionReason frame={frame} action={action} /> : null}
    </li>
  );
}

function ProjectProgress({ game, frame, infra }: { game: Game; frame: Frame; infra: Infra }) {
  const p = infra.project!;
  const t = game.clock.value;
  const frac = Math.max(0, Math.min(1, t - frame.tick));
  const remaining = p.remaining_ticks - frac;
  const value = 1 - remaining / Math.max(1, p.total_ticks);
  const label =
    p.kind === "repair" ? "Repairing" : infra.level === 0 ? "Building" : `Upgrading to level ${infra.level + 1}`;
  return (
    <div class="project">
      <div class="project__head">
        <span>{label}</span>
        <span class="num">{fmtEta(remaining)}</span>
      </div>
      <Bar value={value} tone={p.kind === "repair" ? "alert" : undefined} />
    </div>
  );
}

// ------------------------------------------------------------- directory

function SystemDirectory({ game, frame }: { game: Game; frame: Frame }) {
  const groups: Array<{ key: string; title: string; bodies: Body[] }> = [
    { key: "owned", title: "Your worlds", bodies: frame.bodies.filter((b) => b.intel === "owned") },
    { key: "surveyed", title: "Surveyed", bodies: frame.bodies.filter((b) => b.intel === "surveyed") },
    { key: "obscured", title: "Obscured", bodies: frame.bodies.filter((b) => b.intel === "obscured") },
  ];
  const transitTo = new Map<number, Transit>();
  for (const t of frame.transits) transitTo.set(t.destination, t);
  return (
    <section class="panel world world--directory" aria-labelledby="dir-title">
      <header class="panel__head">
        <Label>The system</Label>
        <h2 id="dir-title" class="world__name">
          {frame.bodies.length} bodies
        </h2>
        <p class="muted small">Select a world on the map or below.</p>
      </header>
      <div class="panel__body">
        {groups.map((g) =>
          g.bodies.length ? (
            <div class={`dir dir--${g.key}`} key={g.key}>
              <Label class="section-label">
                {g.title} <span class="num muted">{g.bodies.length}</span>
              </Label>
              <ul>
                {g.bodies.map((b) => {
                  const tr = transitTo.get(b.id);
                  return (
                    <li key={b.id}>
                      <button class="dir__row" onClick={() => game.focus(b.id)}>
                        <Glyph name={b.kind} size={14} />
                        <span class="dir__name">{b.name}</span>
                        <span class="dir__meta">
                          {tr ? (
                            <span class="t-ivory">
                              {tr.kind === "survey" ? "probe" : "colony"} en route
                            </span>
                          ) : b.is_home ? (
                            "home"
                          ) : (
                            KIND_NAME[b.kind].toLowerCase()
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null,
        )}
      </div>
    </section>
  );
}

