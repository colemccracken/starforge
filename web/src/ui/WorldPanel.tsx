import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { signal } from "@preact/signals";
import type { AssaultOption, Body, ExpeditionOption, Frame, Infra, InfraKind, Material, MiningOption, RaidOption, RecycleOption, Transit } from "../sim/contract";
import type { Game } from "../game/game";
import {
  CONDITION_NAME,
  INFRA_NAME,
  KIND_NAME,
  LEVEL3_NAME,
  MATERIALS,
  MATERIAL_NAME,
  MATERIAL_WORD,
  STAT_NAME,
  fmtDuration,
  fmtEta,
  fmtInt,
  fmtRate,
  fmtWindow,
} from "../lib/format";
import { HAZARD_LINE, REMNANT_LINE, REMNANT_LINE_SKIRMISH, SITE_LINE, SITE_NAME, TRAIT_NAME, traitMeaning, verdict, yieldMeaning, yieldsLine, POTENTIAL_NAME } from "../lib/text";
import { HOSTILE, assaultVerdict, costBlocked, payment, projectAction, type ExpeditionKind, type PreviewAction } from "../lib/previewMath";
import { INFRA_PURPOSE, ROLE, capsLine, familyCaps } from "../lib/roles";
import { ActionReason, PreviewButton, reasonId } from "./PreviewButton";
import { Glyph } from "./Glyph";
import { Bar, Cost, Label, LevelPips, Pips, Term } from "./bits";
import { isMatch } from "../lib/mode";
import { ascensionOf } from "../lib/ascension";
import { defenceIntel, hasForces, known, purposeOf, type Purpose } from "../lib/war";
import { asSlot, holderOf, isSolo, isTable, opponents, playerOf } from "../lib/players";
import { Mark } from "./Mark";
import { ForcesInline } from "./Forecast";
import { AssaultPlan, ContestBlock, ForcesBlock, RaidVersus, WarChips, forcesShown } from "./War";
import { ArsenalBlock, DeadView, InterceptionLine, LastSalvo, StrikeBlock } from "./Strike";
import { LocalStockBlock, RivalCutLine } from "./Friction";
import { isOutage, purseFor } from "../lib/friction";
import { YIELD_NAME, strikesExist } from "../lib/strike";
import { activeMaterial, shortOf, yieldRank } from "../lib/mining";
import { MaterialFix } from "./MaterialFix";
import { Portrait } from "./Portrait";
import { UpgradeImpact } from "./UpgradeImpact";

export function WorldPanel({ game }: { game: Game }) {
  const f = game.frame.value;
  const id = game.selected.value;
  if (!f) return null;
  const body = id === null ? null : f.bodies.find((b) => b.id === id) ?? null;
  if (!body) return <SystemDirectory game={game} frame={f} />;
  const holder = body.owner ?? (body.intel === "owned" ? "you" : null);
  if (body.destroyed) {
    // a dead world: still selectable, to read what it was; nothing to order
    return (
      <section class="panel world world--dead" aria-labelledby="world-title" key={body.id}>
        <BodyHeader game={game} frame={f} body={body} />
        <div class="panel__body">
          <DeadView game={game} frame={f} body={body} />
          <Traits body={body} skirmish />
        </div>
      </section>
    );
  }
  return (
    <section class={`panel world${holder === "rival" ? " world--rival" : ""}`} aria-labelledby="world-title" key={body.id}>
      <BodyHeader game={game} frame={f} body={body} />
      <div class="panel__body">
        {body.intel === "owned" ? (
          <OwnedView game={game} frame={f} body={body} />
        ) : (
          <>
            <ContestBlock game={game} frame={f} body={body} />
            {body.site ? <SiteBlock body={body} /> : null}
            {body.intel === "obscured" ? <ObscuredView game={game} frame={f} body={body} /> : null}
            {body.intel === "surveyed" ? <SurveyedView game={game} frame={f} body={body} /> : null}
          </>
        )}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ head

function SiteBlock({ body }: { body: Body }) {
  const site = body.site!;
  return (
    <div class={`site site--${site.kind}`}>
      <div class="site__head">
        <Glyph name="site" size={14} />
        <span class="site__name">{SITE_NAME[site.kind]}</span>
        <span class="label site__tag">Singular site</span>
      </div>
      <p class="site__line">{SITE_LINE[site.kind]}</p>
      {site.output_pct !== null ? (
        <p class="site__out">
          <Glyph name="energy" size={12} class="t-energy" />
          Output now <span class="num t-energy">{fmtInt(site.output_pct)}%</span> of nominal
        </p>
      ) : null}
    </div>
  );
}

/** A world's role in a match, on the kicker's hover: what its kind is for, and (yours) the families it allows. */
function roleTip(body: Body): string {
  const role = ROLE[body.kind];
  const caps = body.intel === "owned" ? familyCaps(body) : null;
  return `${role.name}. ${role.line}${caps ? ` ${capsLine(caps, INFRA_NAME)}` : ""}`;
}

function parentName(frame: Frame, body: Body): string | null {
  if (body.orbit.parent === null) return null;
  return frame.bodies.find((b) => b.id === body.orbit.parent)?.name ?? null;
}

/**
 * The card's head: the world's portrait beside its name and standing, then
 * what it brings in. The relay is quiet while it holds (it is built in) and
 * loud only when cut or cut off.
 */
function BodyHeader({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  const parent = parentName(frame, body);
  const skirmish = isMatch(frame.match.mode);
  const theirs = body.owner === "rival";
  const owned = body.intel === "owned";
  const table = isTable(frame);
  // at a table, which opponent: their name, mark and colour on the chip
  const holder = theirs && table ? holderOf(frame, body) : null;
  const theirHome = theirs && (holder ? holder.home === body.id : frame.rival?.home === body.id);
  const link = body.destroyed ? null : body.relay?.status === "cut" ? (
    <span class="world__link world__link--cut">
      <Glyph name="relay_cut" size={13} />
      <Term k="relay">Relay</Term> cut
      {body.relay.restore_ticks !== null ? (
        <>
          {" "}
          · back in <span class="num">{fmtEta(body.relay.restore_ticks - (game.clock.value - frame.tick))}</span>
        </>
      ) : null}
    </span>
  ) : owned && body.disconnected ? (
    <span class="world__link world__link--off">
      <Glyph name="isolated" size={13} />
      <Term k="cutoff">Cut off</Term>: on its own stock
    </span>
  ) : owned && !body.connected ? (
    <span class="world__link world__link--off">
      <Glyph name="relay" size={13} />
      Disconnected: local only
    </span>
  ) : null;
  const dark = skirmish && !owned && !body.in_sensor_range;
  // your own world's defence reads with its forces (the Forces tab); anyone else's stays in sight
  const defence = owned ? null : <DefenceChip game={game} frame={frame} body={body} />;
  return (
    <header class={`panel__head world__head world__head--${body.intel}`}>
      <div class="world__top">
        <Portrait game={game} bodyId={body.id} />
        <div class="world__id">
          <div class="world__kicker">
            <span class="world__class" data-tip={skirmish ? roleTip(body) : undefined}>
              <Glyph name={body.kind} size={13} />
              {KIND_NAME[body.kind]}
              {parent ? <span class="muted"> of {parent}</span> : null}
            </span>
            <span class="world__tools">
              <button class="icon-btn" onClick={() => game.showOnMap(body.id)} aria-label={`Show ${body.name} on the map`} data-tip="Show on map">
                <Glyph name="recentre" size={14} />
              </button>
              <button class="icon-btn" onClick={() => game.select(null)} aria-label="Close world panel" data-tip="Close (Esc)">
                <Glyph name="close" size={14} />
              </button>
            </span>
          </div>
          <h2 id="world-title" class="world__name">
            {body.name}
          </h2>
          <div class="world__status">
            {body.destroyed ? (
              <span class="chip chip--dead">
                <Glyph name="dead" size={12} />
                Destroyed
              </span>
            ) : owned ? (
              <span class="chip chip--empire" data-tip={body.is_home && frame.match.players > 1 ? "Defend this world. Losing it ends your game." : body.connected ? "Yours, on your relay network." : undefined}>
                <Glyph name="mark" size={12} />
                {body.is_home ? "Homeworld" : "Yours"}
              </span>
            ) : (
              <>
                {theirs && holder ? (
                  <span class={`chip chip--rival pl-${asSlot(holder.colour)}`}>
                    <Mark slot={asSlot(holder.colour)} size={9} />
                    {theirHome ? `${holder.name}'s homeworld` : holder.name}
                  </span>
                ) : theirs ? (
                  <span class="chip chip--rival">
                    <Glyph name="rival" size={12} />
                    {theirHome ? "Their homeworld" : frame.rival?.name ?? "Rival"}
                  </span>
                ) : null}
                <span class={`chip chip--${body.intel}`}>
                  {body.intel === "obscured" ? <Term k="obscured" /> : <Term k="surveyed" />}
                </span>
              </>
            )}
            <WarChips game={game} frame={frame} body={body} />
            {body.traits?.remnant ? (
              <span class="chip chip--remnant">
                <Glyph name="remnant" size={12} />
                <Term k="remnant">Remnant</Term>
              </span>
            ) : null}
            {body.crippled && !body.destroyed ? (
              <span class="chip chip--crippled" data-tip={body.owner === "you" ? "A cripple strike knocked buildings offline here. Crippled until every one of them is repaired." : "A cripple strike knocked buildings offline here, not all repaired when last seen."}>
                <Glyph name="salvo" size={12} />
                Crippled
              </span>
            ) : null}
          </div>
        </div>
      </div>
      {link || defence || dark ? (
        <div class="world__more">
          {link}
          {defence}
          {dark ? (
            <span class="world__link world__link--dark" data-tip="Outside your sensor range: what you see here is as last seen.">
              <Glyph name="sensor" size={13} />
              Out of sensor range
            </span>
          ) : null}
        </div>
      ) : null}
      {owned && body.output && !body.destroyed ? <Output body={body} /> : null}
    </header>
  );
}

/** What this world adds per second: energy, capacity, and what its mine and platforms bring in. */
function Output({ body }: { body: Body }) {
  const out = body.output!;
  const mined = activeMaterial(body);
  return (
    <div class="output" aria-label="This world's contribution per second">
      <span class="output__item t-energy" data-tip="Energy from this world">
        <Glyph name="energy" size={13} />
        <span class="num">{fmtInt(out.energy)}</span>
      </span>
      <span class="output__item t-capacity" data-tip="Datacenter capacity on this world">
        <Glyph name="capacity" size={13} />
        <span class="num">{fmtInt(out.capacity)}</span>
      </span>
      {MATERIALS.map((m) =>
        out.income[m] !== 0 ? (
          <span key={m} class={`output__item t-${m}${mined === m ? " is-mined" : ""}`} data-tip={`${STAT_NAME[m]} per second${mined === m ? ": the mine works it" : ""}`}>
            <Glyph name={m} size={13} />
            <span class="num">{fmtRate(out.income[m])}</span>
          </span>
        ) : null,
      )}
    </div>
  );
}

/**
 * What an attacker would have to beat here: your own worlds exactly, anyone
 * else's as last seen and dated ("seen 2:10 ago"), or unknown until surveyed.
 * Older engines that do not date it keep the garrison figure.
 */
function DefenceChip({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  const d = defenceIntel(body, frame.tick);
  if (!d) return null;
  // alone nothing attacks your worlds; elsewhere a defence matters only where a remnant holds out (pacification beats it)
  if (isSolo(frame) && !soloDefenceMatters(body, d)) return null;
  if (d.kind === "legacy")
    return (
      <span class="world__garrison" data-tip="Defence against an assault, as last seen.">
        <Glyph name="ground_defense_site" size={13} />
        <Term k="garrison">Garrison</Term> <span class="num">{fmtInt(d.garrison)}</span>
      </span>
    );
  if (d.kind === "unknown")
    return (
      <span class="world__garrison world__defence--unknown" data-tip="Never observed. A survey, or a world of yours in sensor range, shows it.">
        <Glyph name="ground_defense_site" size={13} />
        Defence unknown
      </span>
    );
  // a dated reading ages with the clock between frames
  const ago = d.kind === "seen" ? d.ago + Math.max(0, game.clock.value - frame.tick) : 0;
  const tip =
    d.kind === "own"
      ? "What an attacker must beat here: orbital defence against a fleet, surface defence against a landing."
      : d.kind === "live"
        ? "In view now: what an attacker must beat here, orbit then surface."
        : "As last seen: it may have changed since.";
  return (
    <span class={`world__garrison world__defence world__defence--${d.kind}`} data-tip={tip}>
      <Glyph name="ground_defense_site" size={13} />
      Defence <span class="world__defence-n">orbit <span class="num">{fmtInt(d.defence.orbital)}</span></span>
      <span class="world__defence-n">surface <span class="num">{fmtInt(d.defence.surface)}</span></span>
      {d.kind === "seen" ? (
        <span class="world__defence-age">
          seen <span class="num">{fmtEta(ago)}</span> ago
        </span>
      ) : d.kind === "live" ? (
        <span class="world__defence-age">in view</span>
      ) : null}
    </span>
  );
}

/** In a solo game, whether a world's defence is worth a chip: a neutral world that has one (a remnant), never your own. */
function soloDefenceMatters(body: Body, d: NonNullable<ReturnType<typeof defenceIntel>>): boolean {
  if (body.owner === "you" || body.intel === "owned") return false;
  if (d.kind === "legacy") return d.garrison > 0;
  if (d.kind === "unknown") return !!body.traits?.remnant;
  return d.defence.orbital + d.defence.surface > 0;
}

// ---------------------------------------------------------------- obscured

function ObscuredView({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  const acts = actionsFor(frame, body);
  return (
    <>
      <p class="lede">
        Known only by its orbit and class. A survey reveals its deposits, energy potential, build capacity and hazards.
      </p>
      <dl class="unknowns" aria-label="Unknown traits">
        {["Yields", TRAIT_NAME.energy_potential, TRAIT_NAME.build_capacity].map((k) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>unknown</dd>
          </div>
        ))}
      </dl>
      <Actions game={game} frame={frame} body={body} acts={acts} />
      {acts.length === 0 && !frame.match.outcome ? <p class="reason">No probe can reach it from your worlds right now.</p> : null}
    </>
  );
}

// ---------------------------------------------------------------- surveyed

/**
 * The world's nature, as the survey found it: energy potential and build
 * capacity, then its potential for each material (stage 10: every world
 * yields all three, a mine works one). Compact keeps each meaning on hover.
 */
function Traits({ body, compact, skirmish }: { body: Body; compact?: boolean; skirmish?: boolean }) {
  const t = body.traits;
  if (!t) return null;
  const mined = activeMaterial(body);
  return (
    <ul class={`traits${compact ? " traits--compact" : ""}`}>
      {(["energy_potential", "build_capacity"] as const).map((k) => (
        <li key={k} class={`trait trait--${k}`} data-tip={compact ? traitMeaning(k, t[k]) : undefined}>
          <span class="trait__name">{TRAIT_NAME[k]}</span>
          <LevelPips level={t[k]} />
          <span class={`trait__level trait__level--${t[k]}`}>{LEVEL3_NAME[t[k]]}</span>
          {compact ? null : <span class="trait__meaning">{traitMeaning(k, t[k])}</span>}
        </li>
      ))}
      {MATERIALS.map((m) => (
        <li key={m} class={`trait trait--yield trait--${m}`} data-tip={compact ? yieldMeaning(m, t.yields[m]) : undefined}>
          <span class="trait__name">
            {POTENTIAL_NAME[m]}
            {mined === m ? <span class={`trait__mined t-${m}`}> · mined</span> : null}
          </span>
          <LevelPips level={t.yields[m]} />
          <span class={`trait__level trait__level--${t.yields[m]}`}>{LEVEL3_NAME[t.yields[m]]}</span>
          {compact ? null : <span class="trait__meaning">{yieldMeaning(m, t.yields[m])}</span>}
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
          <span class="trait__meaning">{skirmish ? REMNANT_LINE_SKIRMISH : REMNANT_LINE}</span>
        </li>
      ) : null}
    </ul>
  );
}

function SurveyedView({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  const skirmish = isMatch(frame.match.mode);
  return (
    <>
      {body.traits ? <p class="verdict-line">{verdict(body.traits)}</p> : null}
      <Traits body={body} compact skirmish={skirmish} />
      {body.owner === "rival" && body.forces && known(body.forces.ships) ? (
        <p class={`seen-forces${body.in_sensor_range ? "" : " seen-forces--stale"}`}>
          <span class="label">Forces here</span>
          <ForcesInline forces={body.forces} class="forces--rival" />
          <span class="muted small">{body.in_sensor_range ? "in sensor range" : "as last seen"}</span>
        </p>
      ) : null}
      {body.owner === "rival" ? <InterceptionLine frame={frame} body={body} /> : null}
      <LastSalvo frame={frame} body={body} />
      <RivalCutLine body={body} />
      <Actions
        game={game}
        frame={frame}
        body={body}
        acts={actionsFor(frame, body)}
        strike={body.strike && !frame.match.outcome && !isSolo(frame) ? <StrikeBlock game={game} frame={frame} body={body} /> : null}
      />
    </>
  );
}

// ----------------------------------------------------------- expeditions

interface ExpCopy {
  title: string;
  note: (b: Body) => string;
  action: (b: Body) => string;
  glyph: "probe" | "colony" | "pacify" | "raid" | "assault";
  btn: string;
}

const EXP: Record<ExpeditionKind, ExpCopy> = {
  survey: {
    title: "Survey probe",
    note: () => "Reveals this world's traits on arrival. Permanent.",
    action: () => "Send survey probe",
    glyph: "probe",
    btn: "btn--primary",
  },
  claim: {
    title: "Colony package",
    note: () => "Claims the world on arrival.",
    action: (b) => `Claim ${b.name}`,
    glyph: "colony",
    btn: "btn--empire",
  },
  pacify: {
    title: "Pacification force",
    note: () => "Clears the remnant on arrival. The world can then be claimed.",
    action: (b) => `Pacify ${b.name}`,
    glyph: "pacify",
    btn: "btn--primary",
  },
  raid: {
    title: "Raid",
    note: (b) => `Cuts ${b.name}'s relay on arrival. While it is down, the world adds nothing to their compute.`,
    action: (b) => `Raid ${b.name}`,
    glyph: "raid",
    btn: "btn--hostile",
  },
  assault: {
    title: "Assault",
    note: (b) => `Takes ${b.name} if your strength beats its defence when the force lands.`,
    action: (b) => `Assault ${b.name}`,
    glyph: "assault",
    btn: "btn--hostile btn--assault",
  },
};

/** Expeditions in the order the panel offers them: making a world yours first, hostile acts last. */
const ORDER: readonly ExpeditionKind[] = ["pacify", "claim", "survey", "raid", "assault"];

type Act = { kind: "transit"; transit: Transit } | { kind: "option"; exp: ExpeditionKind; option: ExpeditionOption };

/**
 * Everything the frame says can be done to this world, or is on its way to
 * it: your transits, the rival's, then each expedition option the sim offers.
 * Nothing is offered once the match is decided.
 */
function actionsFor(frame: Frame, body: Body): Act[] {
  const out: Act[] = [];
  const mine = frame.transits.filter((t) => t.destination === body.id && t.owner === "you");
  const theirs = frame.transits.filter((t) => t.destination === body.id && t.owner === "rival");
  for (const t of [...theirs, ...mine]) out.push({ kind: "transit", transit: t });
  if (frame.match.outcome) return out;
  for (const exp of ORDER) {
    const option = body[exp];
    if (!option) continue;
    if (mine.some((t) => t.kind === exp)) continue;
    out.push({ kind: "option", exp, option });
  }
  return out;
}

function Actions({ game, frame, body, acts, strike }: { game: Game; frame: Frame; body: Body; acts: Act[]; strike?: ComponentChildren }) {
  if (!acts.length && !strike) return null;
  const hostile = acts.filter((a) => a.kind === "option" && HOSTILE.has(a.exp));
  const rest = acts.filter((a) => !(a.kind === "option" && HOSTILE.has(a.exp)));
  const card = (a: Act) =>
    a.kind === "transit" ? (
      <TransitCard key={`t${a.transit.id}`} game={game} frame={frame} transit={a.transit} />
    ) : (
      <ExpeditionCard
        key={a.exp}
        game={game}
        frame={frame}
        body={body}
        kind={a.exp}
        option={a.option}
        onGo={() => game.command({ type: a.exp, target: body.id })}
      />
    );
  return (
    <div class="actions">
      {rest.map(card)}
      {hostile.length || strike ? (
        <>
          <Label class="section-label section-label--hostile">Hostile</Label>
          {hostile.map(card)}
          {strike}
        </>
      ) : null}
    </div>
  );
}

function ExpeditionCard(props: { game: Game; frame: Frame; body: Body; option: ExpeditionOption; kind: ExpeditionKind; onGo: () => void }) {
  const { frame, option, kind, body } = props;
  const copy = EXP[kind];
  const action: PreviewAction = { bodyId: body.id, kind, option };
  const origin = frame.bodies.find((b) => b.id === option.origin)?.name ?? "your world";
  const hostile = HOSTILE.has(kind);
  const assault = kind === "assault" && "strength" in option ? (option as AssaultOption) : null;
  const raid = kind === "raid" && "cut_ticks" in option ? (option as RaidOption) : null;
  const planned = assault && "forecast" in assault && !!assault.forecast && (!!assault.forecast.orbit || !!assault.forecast.surface || !!assault.forecast.summary);
  return (
    <div class={`action action--${kind}${hostile ? " action--hostile" : ""}`} id={`action-${kind}`}>
      <div class="action__head">
        <Label>
          {hostile ? <Glyph name={copy.glyph} size={12} class="action__mark" /> : null}
          {copy.title}
        </Label>
        <span class="action__time" aria-label={`Travel ${fmtWindow(option.ticks, option.window)}`}>
          <Glyph name="clock" size={12} />
          <span class="num">{fmtDuration(option.ticks)}</span>
        </span>
      </div>
      <p class="action__from muted small">
        from {origin}
        {option.window ? (
          <span class="action__window">
            {" · "}
            <Term k="window">window</Term>: <span class="num">{fmtDuration(option.window.best_ticks)}</span> if sent in{" "}
            <span class="num">{fmtEta(option.window.wait_ticks)}</span>
          </span>
        ) : null}
      </p>
      <p class="action__note">{copy.note(body)}</p>
      {raid ? <RaidVersus option={raid} /> : null}
      {assault && planned ? <AssaultPlan game={props.game} body={body} option={assault} /> : assault ? <Versus option={assault} /> : null}
      <div class="action__row">
        <Cost cost={option.cost} have={frame.stockpiles} />
        <PreviewButton frame={frame} action={action} class={`btn ${copy.btn}`} onGo={props.onGo} hold={hostile}>
          <Glyph name={copy.glyph} size={14} />
          {copy.action(body)}
        </PreviewButton>
      </div>
      <ActionReason game={props.game} frame={frame} action={action} />
    </div>
  );
}

/** Strength against defence on one track: exact numbers, the comparison drawn. */
function Versus({ option }: { option: AssaultOption }) {
  const top = Math.max(1, option.strength, option.defence) * 1.12;
  const enough = option.strength > option.defence;
  return (
    <div class={`versus${enough ? " versus--enough" : ""}`} role="img" aria-label={assaultVerdict(option)}>
      <div class="versus__nums">
        <span>
          <span class="label">Strength</span> <span class="num versus__you">{fmtInt(option.strength)}</span>
        </span>
        <span>
          <span class="label">
            <Term k="garrison">Defence</Term>
          </span>{" "}
          <span class="num versus__them">{fmtInt(option.defence)}</span>
        </span>
      </div>
      <div class="versus__track">
        <i class="versus__fill" style={{ width: `${(option.strength / top) * 100}%` }} />
        <b class="versus__mark" style={{ left: `${(option.defence / top) * 100}%` }} />
      </div>
      <p class="versus__verdict">{assaultVerdict(option)}</p>
    </div>
  );
}

const TRANSIT_TITLE: Record<Transit["kind"], string> = {
  survey: "Probe en route",
  claim: "Colony package en route",
  pacify: "Pacification force en route",
  raid: "Raid en route",
  assault: "Assault force en route",
  fleet: "Fleet en route",
  strike: "Salvo in flight",
};

const TRANSIT_NOTE: Record<Transit["kind"], string> = {
  survey: "Traits will be revealed on arrival.",
  claim: "The world is yours when it lands.",
  pacify: "The remnant is cleared when it lands.",
  raid: "The relay is cut when it lands.",
  assault: "Strength meets defence when it lands.",
  fleet: "It joins the forces there when it arrives.",
  strike: "Its warheads meet the world's interception when it arrives.",
};

/** What your fleet does on arrival, by what waits there. */
const FLEET_NOTE: Record<Purpose, string> = {
  attack: "It fights for orbit, then the surface, when it arrives.",
  relief: "It fights the force holding this world when it arrives.",
  reinforce: "It joins the forces there when it arrives.",
  withdraw: "It joins the forces there when it arrives.",
  flyby: "It surveys the world as it passes, then turns for home.",
};

const RIVAL_TITLE: Record<Transit["kind"], string> = {
  survey: "Rival probe inbound",
  claim: "Rival colony package inbound",
  pacify: "Rival force inbound",
  raid: "Rival raid inbound",
  assault: "Rival assault inbound",
  fleet: "Rival fleet inbound",
  strike: "Rival salvo inbound",
};

function TransitCard({ game, frame, transit }: { game: Game; frame: Frame; transit: Transit }) {
  const t = game.clock.value;
  const span = Math.max(1, transit.arrive_tick - transit.depart_tick);
  const p = (t - transit.depart_tick) / span;
  const origin = frame.bodies.find((b) => b.id === transit.origin)?.name ?? "home";
  const theirs = transit.owner === "rival";
  const dest = frame.bodies.find((b) => b.id === transit.destination);
  const threat = theirs && dest?.owner === "you" && (HOSTILE.has(transit.kind) || transit.kind === "fleet");
  // at a table, whose craft: their mark and name in place of "Rival"
  const who = theirs && isTable(frame) ? playerOf(frame, transit.owner_id) : null;
  return (
    <div
      class={`action action--transit action--${transit.kind}${theirs ? " action--theirs" : ""}${threat ? " action--threat" : ""}${who ? ` pl-${asSlot(who.colour)}` : ""}`}
    >
      <div class="action__head">
        <Label>
          {who ? <Mark slot={asSlot(who.colour)} size={9} /> : theirs ? <Glyph name="inbound" size={12} class="action__mark" /> : null}
          {who ? RIVAL_TITLE[transit.kind].replace(/^Rival/, `${who.name}'s`) : theirs ? RIVAL_TITLE[transit.kind] : TRANSIT_TITLE[transit.kind]}
        </Label>
        <span class="action__time">
          arrives in <span class="num">{fmtEta(transit.arrive_tick - t)}</span>
        </span>
      </div>
      <Bar value={p} tone={threat ? "alert" : theirs ? "rival" : transit.kind === "claim" ? "empire" : HOSTILE.has(transit.kind) ? "alert" : undefined} />
      {transit.kind === "strike" && transit.strike ? (
        <p class="action__aboard small">
          <Glyph name="warhead" size={12} /> <span class="num">{transit.strike.warheads}</span> {transit.strike.warheads === 1 ? "warhead" : "warheads"},{" "}
          {YIELD_NAME[transit.strike.yield].toLowerCase()} yield
        </p>
      ) : transit.forces && hasForces(transit.forces) ? (
        <p class="action__aboard small">
          Aboard <ForcesInline forces={transit.forces} class={theirs ? "forces--rival" : "forces--you"} />
        </p>
      ) : transit.kind === "fleet" && theirs ? (
        <p class="action__aboard small muted">What it carries is not yet seen.</p>
      ) : null}
      <p class="action__note">
        {theirs
          ? `Launched by ${playerOf(frame, transit.owner_id)?.name ?? frame.rival?.name ?? "the rival"} from ${origin}.`
          : `Launched from ${origin}. ${transit.kind === "fleet" ? FLEET_NOTE[purposeOf(frame, null, transit.destination) ?? "reinforce"] : TRANSIT_NOTE[transit.kind]}`}
      </p>
    </div>
  );
}

// ------------------------------------------------------------------- owned

/**
 * The owned card (stage 10). Above the tabs, the world's nature (its
 * potentials) and what is happening to it (a siege, its own stock, craft on
 * the way); in them, what you can do with it: build on the surface, build in
 * orbit, its forces. Every order is one click from the first view.
 */
type CardTab = "build" | "orbit" | "forces";

/** The tab, kept from world to world: a player building keeps building. */
const cardTab = signal<CardTab>("build");

function OwnedView({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  const rows = body.infrastructure ?? [];
  const split = !!body.orbital_slots || rows.some((r) => r.orbital);
  const solo = isSolo(frame);
  const forces = forcesShown(frame, body) || (!solo && (!!body.arsenal || !!body.last_salvo || (known(body.interception) && strikesExist(frame))));
  const tabs: CardTab[] = ["build"];
  if (split) tabs.push("orbit");
  if (forces) tabs.push("forces");
  // a lit installation (a "Show" link, a log line) opens the tab it sits on
  const hl = game.highlight.value;
  useEffect(() => {
    if (!hl || hl.body !== body.id || !hl.infra || performance.now() - hl.at > 4000) return;
    const row = rows.find((r) => r.kind === hl.infra);
    if (row) cardTab.value = split && row.orbital ? "orbit" : "build";
  }, [hl?.at, body.id]);
  const tab = tabs.includes(cardTab.value) ? cardTab.value : "build";
  const surface = split ? rows.filter((r) => !r.orbital) : rows;
  const orbit = rows.filter((r) => r.orbital);
  return (
    <>
      <Traits body={body} compact skirmish={isMatch(frame.match.mode)} />
      {body.site ? <SiteBlock body={body} /> : null}
      <ContestBlock game={game} frame={frame} body={body} />
      <LocalStockBlock game={game} frame={frame} body={body} />
      <Actions game={game} frame={frame} body={body} acts={actionsFor(frame, body)} />
      <CardTabs tabs={tabs} tab={tab} split={split} body={body} frame={frame} />
      <div class="card-tab" role="tabpanel" id={`card-tab-${tab}`} aria-labelledby={`card-tab-${tab}-btn`}>
        {tab === "build" ? <BuildList game={game} frame={frame} body={body} rows={surface} orbit={false} /> : null}
        {tab === "orbit" ? <BuildList game={game} frame={frame} body={body} rows={orbit} orbit /> : null}
        {tab === "forces" ? (
          <>
            <DefenceChip game={game} frame={frame} body={body} />
            {/* alone there is nothing to strike and nothing that strikes: the arsenal and interception stay folded away */}
            {solo ? null : <InterceptionLine frame={frame} body={body} />}
            <LastSalvo frame={frame} body={body} />
            <ForcesBlock game={game} frame={frame} body={body} />
            {solo ? null : <ArsenalBlock game={game} frame={frame} body={body} />}
          </>
        ) : null}
      </div>
    </>
  );
}

const TAB_NAME: Record<CardTab, string> = { build: "Surface", orbit: "Orbit", forces: "Forces" };

/** Needs a look: something damaged or offline. Busy: work under way. */
function rowsState(rows: Infra[]): { alert: boolean; busy: boolean } {
  return {
    alert: rows.some((r) => r.condition === "degraded" || r.condition === "offline"),
    busy: rows.some((r) => !!r.project),
  };
}

function CardTabs({ tabs, tab, split, body, frame }: { tabs: CardTab[]; tab: CardTab; split: boolean; body: Body; frame: Frame }) {
  const rows = body.infrastructure ?? [];
  const slots = body.orbital_slots;
  const state: Partial<Record<CardTab, { alert: boolean; busy: boolean }>> = {
    build: rowsState(split ? rows.filter((r) => !r.orbital) : rows),
    orbit: rowsState(rows.filter((r) => r.orbital)),
    forces: { alert: !!body.contest || frame.transits.some((t) => t.destination === body.id && t.owner === "rival" && (HOSTILE.has(t.kind) || t.kind === "fleet")), busy: (body.units ?? []).some((u) => u.queued > 0) },
  };
  const move = (e: KeyboardEvent) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const i = tabs.indexOf(tab);
    const next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length]!;
    cardTab.value = next;
    (e.currentTarget as HTMLElement).parentElement?.querySelector<HTMLElement>(`#card-tab-${next}-btn`)?.focus();
  };
  return (
    <div class="card-tabs" role="tablist" aria-label="World card">
      {tabs.map((t) => {
        const st = state[t];
        return (
          <button
            key={t}
            type="button"
            role="tab"
            id={`card-tab-${t}-btn`}
            aria-selected={t === tab}
            aria-controls={`card-tab-${t}`}
            tabIndex={t === tab ? 0 : -1}
            class={`card-tabs__tab${t === tab ? " is-on" : ""}`}
            onClick={() => (cardTab.value = t)}
            onKeyDown={move}
          >
            {t === "build" && !split ? "Build" : TAB_NAME[t]}
            {t === "orbit" && slots && known(slots.total) ? (
              <span class="num card-tabs__count" aria-label={`${slots.used} of ${slots.total} berths taken`}>
                {slots.used}/{slots.total}
              </span>
            ) : null}
            {st?.alert ? <i class="card-tabs__dot card-tabs__dot--alert" aria-label="needs attention" /> : st?.busy ? <i class="card-tabs__dot" aria-label="work under way" /> : null}
          </button>
        );
      })}
    </div>
  );
}

/**
 * One tab's installations. Orbit leads with its berths. A refusal several
 * rows share is said once at the head; a row short of a material keeps its
 * marked cost and wait, and the head says where to get it.
 */
function BuildList({ game, frame, body, rows, orbit }: { game: Game; frame: Frame; body: Body; rows: Infra[]; orbit: boolean }) {
  const over = !!frame.match.outcome;
  const active = rows.filter((r) => r.upgrade || r.repair || r.project || r.recycle || featured(r));
  const passive = rows.filter((r) => !active.includes(r));
  // families the sim keeps for later (a tier or a research to reach first) stay one quiet line each, at the foot
  const later = active.filter(isLater);
  const hl = game.highlight.value;
  const reveal = hl?.body === body.id && performance.now() - hl.at < 4000 ? hl.infra : null;
  useEffect(() => {
    if (reveal && later.some((r) => r.kind === reveal)) {
      document.getElementById(`infra-${body.id}-${reveal}`)?.scrollIntoView({ block: "nearest" });
    }
  }, [hl?.at, body.id, orbit]);
  // alone, families that only answer another player fold away below everything (still there, still buildable)
  const alone = isSolo(frame);
  const guard = alone ? active.filter((r) => !isLater(r) && foldsAlone(r)) : [];
  const now = active.filter((r) => !isLater(r) && !guard.includes(r));
  const quiet = alone ? passive.filter(foldsAlone) : [];
  const still = quiet.length ? passive.filter((r) => !quiet.includes(r)) : passive;

  // refusals said once: the same sentence on two or more rows, and shortages by material
  const counts = new Map<string, number>();
  const short = new Map<Material, number>();
  for (const r of [...now, ...guard]) {
    const a = projectAction(body, r);
    const why = a && !a.option.enabled ? a.option.reason : null;
    if (!why || over) continue;
    const m = shortOf(why);
    if (m) short.set(m, (short.get(m) ?? 0) + 1);
    else counts.set(why, (counts.get(why) ?? 0) + 1);
  }
  const shared = new Set([...counts].filter(([, n]) => n >= 2).map(([w]) => w));
  const said = (why: string | null) => !!why && (shared.has(why) || shortOf(why) !== null);

  const list = (items: Infra[], cls: string) =>
    items.length ? (
      <ul class={cls}>
        {items.map((inf) => (
          <InfraRow key={inf.kind} game={game} frame={frame} body={body} infra={inf} said={said} />
        ))}
      </ul>
    ) : null;
  return (
    <>
      {orbit ? <BerthStrip game={game} body={body} rows={rows} /> : null}
      {shared.size || short.size ? (
        <div class="infra-notes">
          {[...shared].map((w) => (
            <p key={w} class="reason infra-note">
              {w}
              {/* a full orbit: the way out is a teardown */}
              {orbit && /orbital slot|berth/i.test(w) && rows.some((r) => r.recycle?.enabled) ? (
                <span class="infra-note__how">
                  {" "}
                  <Glyph name="recycle" size={11} /> Recycle one to free a berth.
                </span>
              ) : null}
            </p>
          ))}
          {[...short].map(([m, n]) => (
            <div key={m} class="infra-note infra-note--short">
              <p class="reason">
                Not enough {MATERIAL_WORD[m]} for {n === 1 ? "one build" : `${n} builds`} here.
              </p>
              <MaterialFix game={game} frame={frame} m={m} body={body} />
            </div>
          ))}
        </div>
      ) : null}
      {!rows.length ? <p class="muted small">Nothing to build {orbit ? "in orbit" : "here"}.</p> : null}
      {list(now, "infra-list")}
      {list(still, "infra-list infra-list--passive")}
      {later.length ? (
        <ul class="infra-later">
          {later.map((inf) => (
            <li key={inf.kind} class={`infra-later__row${reveal === inf.kind ? " infra--lit" : ""}`} id={`infra-${body.id}-${inf.kind}`}>
              <span class="infra-later__glyph" aria-hidden="true">
                <Glyph name={inf.kind} size={13} />
              </span>
              <InstallationName game={game} frame={frame} kind={inf.kind} later />
              <span class="infra-later__why">{inf.upgrade?.reason}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {guard.length + quiet.length ? (
        <details class="infra-fold">
          <summary class="infra-fold__head label">
            <Glyph name="ground_defense_site" size={12} />
            Defences <span class="num">{guard.length + quiet.length}</span>
            <span class="infra-fold__why">no one else is here to attack</span>
          </summary>
          {list(guard, "infra-list")}
          {list(quiet, "infra-list infra-list--passive")}
        </details>
      ) : null}
    </>
  );
}

/**
 * Orbital slots as objects: one berth per slot, taken ones carrying their
 * installation's glyph, one being recycled marked as freeing, free ones
 * dashed and inviting a build. "Four berths, one free."
 */
function BerthStrip({ game, body, rows }: { game: Game; body: Body; rows: Infra[] }) {
  const s = body.orbital_slots;
  if (!s || !known(s.total)) return null;
  const built = rows.filter((r) => r.level > 0);
  const tiles = Array.from({ length: Math.max(s.total, s.used) }, (_, i) => built[i] ?? (i < s.used ? null : undefined));
  const free = Math.max(0, s.total - s.used);
  const freeing = built.filter((r) => r.project?.kind === "recycle");
  // what a free berth invites: the first family not yet in orbit that can be built now, else any not yet built
  const unbuilt = rows.filter((r) => r.level === 0 && !r.project && r.upgrade && !isLater(r));
  const invite = unbuilt.find((r) => r.upgrade!.enabled) ?? unbuilt[0] ?? null;
  const words = ["no", "one", "two", "three", "four", "five", "six"];
  const say = (n: number) => words[n] ?? String(n);
  const light = () => {
    if (invite) game.highlight.value = { body: body.id, infra: invite.kind, at: performance.now() };
  };
  return (
    <div class={`berths${free === 0 ? " berths--full" : ""}`}>
      <span class="berths__tiles" role="img" aria-label={`${say(s.total)} berths, ${say(free)} free`}>
        {tiles.map((t, i) =>
          t === undefined ? (
            invite ? (
              <button key={i} type="button" class="berth berth--free berth--invite" onClick={light} data-tip={`Free berth: build ${INFRA_NAME[invite.kind].toLowerCase()} or another below`}>
                <Glyph name="plus" size={12} />
              </button>
            ) : (
              <span key={i} class="berth berth--free" data-tip="Free berth" />
            )
          ) : (
            <span
              key={i}
              class={`berth berth--taken${t?.project?.kind === "recycle" ? " berth--freeing" : ""}`}
              data-tip={t ? `${INFRA_NAME[t.kind]}${t.project?.kind === "recycle" ? ": being recycled, frees when done" : ""}` : "Taken"}
            >
              {t ? <Glyph name={t.project?.kind === "recycle" ? "recycle" : t.kind} size={13} /> : <Glyph name="berth" size={13} />}
            </span>
          ),
        )}
      </span>
      <span class="berths__say">
        <span class="num">{s.total}</span> {s.total === 1 ? "berth" : "berths"}, <span class="num">{free}</span> free
        {freeing.length ? (
          <span class="muted">
            {" "}
            · {freeing.length === 1 ? "one freeing" : `${freeing.length} freeing`}
          </span>
        ) : null}
      </span>
    </div>
  );
}

/**
 * Alone (an empty table), the families that exist only to answer another
 * player: the defence lattice, ground defences and the strategic arsenal.
 * They fold into one closed group at the foot unless work is under way on
 * one. Sensors stay (they still date what you know of a remnant), and so do
 * the shipyard and military works: pacifying a remnant takes a fleet.
 */
const ANSWERS_OTHERS: ReadonlySet<InfraKind> = new Set<InfraKind>(["defense_lattice", "ground_defense_site", "strategic_arsenal"]);

function foldsAlone(r: Infra): boolean {
  return ANSWERS_OTHERS.has(r.kind) && !r.project && !r.repair;
}

/**
 * A family not built here that the sim keeps for later: no project, and its
 * build refused for a tier or a research still to reach ("Reach Analytical
 * to build military production.", "Research Strategic Ordnance and…"), not
 * for materials or a busy family. Any other refusal keeps its full row.
 */
function isLater(r: Infra): boolean {
  const up = r.upgrade;
  return r.level === 0 && !r.project && !r.repair && !!up && !up.enabled && /^(Reach|Research) /.test(up.reason ?? "");
}

/** A built ascension complex always keeps its full row: it is the match's last landmark. */
function featured(r: Infra): boolean {
  return r.kind === "ascension_complex" && r.level > 0;
}

function InstallationName({ game, frame, kind, later, purpose }: { game: Game; frame: Frame; kind: InfraKind; later?: boolean; purpose?: string }) {
  const cls = later ? "infra-later__name" : "infra__name";
  const name = INFRA_NAME[kind];
  const available = game.rules.value?.unlocks.some((u) => u.kind === "installation" && u.id === kind && (u.solo || !isSolo(frame)));
  if (!available) return <span class={cls} data-tip={purpose}>{name}</span>;
  return (
    <button class={cls} aria-haspopup="dialog" aria-label={`${name} upgrade tree`}
      data-tip={purpose ? `${purpose} Click for upgrade levels.` : "View upgrade levels and prerequisites"}
      onClick={() => game.techTree.value = kind}>{name}</button>
  );
}

/**
 * One installation in two lines: what it is and does (its purpose on hover),
 * then its order with cost and time. A mine adds its choice of material; a
 * built installation can be recycled from here, after one confirming step
 * that says what comes back.
 */
function InfraRow({ game, frame, body, infra, said }: { game: Game; frame: Frame; body: Body; infra: Infra; said: (why: string | null) => boolean }) {
  const ref = useRef<HTMLLIElement>(null);
  const [confirming, setConfirming] = useState(false);
  const hl = game.highlight.value;
  const lit = !!hl && hl.body === body.id && hl.infra === infra.kind && performance.now() - hl.at < 4000;
  useEffect(() => {
    if (!lit) return;
    const fold = ref.current?.closest("details");
    if (fold) fold.open = true;
    ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [lit, hl?.at]);

  const over = !!frame.match.outcome;
  const passive = !infra.upgrade && !infra.repair && !infra.project && !infra.recycle && !featured(infra);
  const channel = infra.kind === "ascension_complex" ? ascensionOf(frame, "you") : null;
  const here = channel && channel.site?.id === body.id ? channel : null;
  const cond = infra.condition;
  const eff = infra.effect;
  const built = infra.level > 0;
  const action = projectAction(body, infra);
  const isRepair = !!infra.repair;
  const compare = !over && !confirming && !infra.project && !isRepair && !!infra.upgrade &&
    (!eff || !!eff.next_income);
  const purpose = infra.description && !isOutage(infra.description) ? infra.description : INFRA_PURPOSE[infra.kind];
  const why = action && !action.option.enabled ? action.option.reason : null;
  const quietWhy = said(why);
  const purse = purseFor(frame, body.id);
  const wait = action && quietWhy && costBlocked(action.option) ? payment(purse.have, purse.income, action.option.cost).wait : 0;
  const recycle = infra.recycle && !over && !infra.project ? infra.recycle : null;
  const mining = infra.kind === "mining_site" && built && body.mining && !over ? body.mining : null;
  return (
    <li
      ref={ref}
      class={`infra${passive ? " infra--passive" : ""}${!built ? " infra--unbuilt" : ""}${cond && cond !== "operational" ? ` infra--${cond}` : ""}${lit ? " infra--lit" : ""}${confirming ? " infra--confirming" : ""}`}
      id={`infra-${body.id}-${infra.kind}`}
    >
      <div class="infra__head">
        <span class={`infra__glyph ${eff ? `t-${eff.stat}` : ""}`}>
          <Glyph name={infra.kind} size={14} />
        </span>
        <InstallationName game={game} frame={frame} kind={infra.kind} purpose={purpose} />
        {cond && cond !== "operational" ? <span class={`chip chip--${cond}`}>{CONDITION_NAME[cond]}</span> : null}
        {eff && !compare && (built || eff.next !== eff.current) ? (
          <span
            class={`infra__effect t-${eff.stat}`}
            data-tip={`${STAT_NAME[eff.stat]} ${fmtInt(eff.current)}${eff.next !== eff.current ? `, ${fmtInt(eff.next)} at level ${infra.level + 1}` : ""}`}
          >
            <Glyph name={eff.stat} size={11} />
            <span class="num">{fmtInt(eff.current)}</span>
            {eff.next !== eff.current && !passive ? (
              <>
                <Glyph name="arrow" size={10} class="infra__arrow" />
                <span class="num">{fmtInt(eff.next)}</span>
              </>
            ) : null}
          </span>
        ) : null}
        {built ? <Pips value={infra.level} max={infra.max_level} class="pips--level" /> : <span class="infra__unbuilt">not built</span>}
        {recycle ? (
          <button
            type="button"
            class={`icon-btn infra__recycle${confirming ? " is-on" : ""}`}
            aria-expanded={confirming}
            aria-label={`Recycle ${INFRA_NAME[infra.kind]}`}
            data-tip={recycle.enabled ? "Recycle: tear it down for part of its cost back" : `Recycle: ${recycle.reason ?? "not now"}`}
            onClick={() => setConfirming(!confirming)}
          >
            <Glyph name="recycle" size={13} />
          </button>
        ) : null}
      </div>
      {compare && <UpgradeImpact body={body} infra={infra} rules={game.rules.value} strikes={strikesExist(frame)} />}
      {here ? (
        <div class={`infra__channel${here.stalled ? " is-stalled" : ""}`}>
          <Bar value={here.progress ?? 0} tone="throughput" />
          <span>
            {here.stalled ? "Interrupted" : "Channelling the ascension"}
            {here.remaining !== null && !here.stalled ? (
              <>
                {" "}
                · <span class="num">{fmtEta(here.remaining)}</span> left
              </>
            ) : null}
          </span>
        </div>
      ) : null}
      {cond === "offline" && (isOutage(infra.description) || (infra.outage_ticks ?? null) !== null) ? (
        <div class="infra__warn infra__warn--offline infra__warn--outage">
          <Glyph name="incident" size={12} /> {infra.description || "An incident took this installation offline."}
          {/* the sim's sentence leaves the time to the field: the clock runs here */}
          {infra.outage_ticks !== null && infra.outage_ticks !== undefined ? (
            <>
              {" "}
              Back in <span class="num">{fmtEta(Math.max(0, infra.outage_ticks - (game.clock.value - frame.tick)))}</span>.
            </>
          ) : null}
        </div>
      ) : cond === "degraded" || cond === "offline" ? (
        <div class={`infra__warn infra__warn--${cond}`}>
          {cond === "offline" ? "Offline: producing nothing until repaired." : "Degraded: output reduced until repaired."}
        </div>
      ) : null}
      {mining ? <MiningChoice game={game} body={body} options={mining} /> : null}
      {confirming && recycle ? (
        <RecycleConfirm game={game} body={body} infra={infra} option={recycle} onDone={() => setConfirming(false)} />
      ) : infra.project ? (
        <ProjectProgress game={game} frame={frame} infra={infra} />
      ) : action && !over ? (
        <div class="infra__action">
          <span class="infra__cost">
            <Cost cost={action.option.cost} have={purse.have} />
            <span class="infra__time">
              <Glyph name="clock" size={11} />
              <span class="num">{fmtDuration(action.option.ticks)}</span>
              {wait === null || wait > 0 ? <span class="action-wait">{wait === null ? "· no income" : `· in ${fmtInt(wait)} s`}</span> : null}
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
      {action && !over && !confirming ? (
        quietWhy ? (
          <span class="sr-only" id={reasonId(action)}>
            {why}
          </span>
        ) : (
          <ActionReason game={game} frame={frame} action={action} />
        )
      ) : null}
    </li>
  );
}

/**
 * The mine's material: three choices, each with what it would bring in (the
 * worked material in full, the other two as a trickle). Switching is a
 * decision at once, but (stage 12) the mine then retools and makes nothing
 * for `retool_ticks`: each other choice says so before the click, and while
 * it retools the row counts down and says why its income reads zero.
 */
function MiningChoice({ game, body, options }: { game: Game; body: Body; options: MiningOption[] }) {
  const y = body.traits?.yields ?? null;
  const f = game.frame.value;
  const retool = body.retooling_ticks !== null && f ? Math.max(0, body.retooling_ticks - (game.clock.value - f.tick)) : null;
  const harvest = (body.infrastructure ?? []).some((i) => i.kind === "harvest_platform" && i.level > 0);
  const working = options.find((o) => o.active)?.material ?? null;
  return (
    <>
      <div class="mine" role="radiogroup" aria-label={`What ${body.name}'s mine works`}>
        {options.map((o) => {
          const m = o.material;
          const rest = MATERIALS.filter((k) => k !== m && o.income[k] > 0).map((k) => `${MATERIAL_WORD[k]} +${fmtInt(o.income[k])}`);
          const cost = !o.active && o.retool_ticks > 0 ? o.retool_ticks : null;
          const tip =
            o.reason && !o.active
              ? o.reason
              : `${o.active ? "Working" : "Work"} ${MATERIAL_WORD[m]}: +${fmtInt(o.income[m])}/s${rest.length ? `, with ${rest.join(" and ")}` : ""}.${
                  cost !== null ? ` Switching retools the mine: ${fmtDuration(cost)} without output.` : ""
                }${y ? ` ${yieldMeaning(m, y[m])}` : ""}`;
          return (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={o.active}
              aria-disabled={!o.active && !o.enabled}
              class={`mine__opt mine__opt--${m}${o.active ? " is-on" : ""}${o.active && retool !== null ? " is-retooling" : ""}`}
              data-tip={tip}
              onClick={() => {
                if (!o.active && o.enabled) game.command({ type: "set_mining", body: body.id, material: m });
              }}
            >
              <Glyph name={m} size={12} />
              <span class="mine__name">{MATERIAL_NAME[m]}</span>
              <span class="num mine__rate">+{fmtInt(o.income[m])}/s</span>
              {cost !== null ? (
                <span class="mine__cost" aria-label={`${fmtDuration(cost)} without output`}>
                  <Glyph name="clock" size={9} />
                  <span class="num">{fmtDuration(cost)}</span> idle
                </span>
              ) : o.active && retool !== null ? (
                <span class="mine__cost mine__cost--now">
                  retooling <span class="num">{fmtEta(retool)}</span>
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {retool !== null ? (
        <p class="mine__retool" role="status">
          <Glyph name="clock" size={11} />
          <span>
            <Term k="retool">Retooling</Term>
            {working ? ` for ${MATERIAL_WORD[working]}` : ""}: <span class="num">{fmtEta(retool)}</span> left. The mine makes nothing meanwhile, so its income
            reads zero{harvest ? "; the harvest platform keeps producing" : ""}. Switching again starts the retool over.
          </span>
        </p>
      ) : null}
    </>
  );
}

/** The one confirming step before a teardown: what comes back, how long, what frees. No modal. */
function RecycleConfirm({ game, body, infra, option, onDone }: { game: Game; body: Body; infra: Infra; option: RecycleOption; onDone: () => void }) {
  const eff = infra.effect;
  return (
    <div class="recycle" role="group" aria-label={`Recycle ${INFRA_NAME[infra.kind]}`}>
      <p class="recycle__line">
        <Term k="recycle">Recycle</Term> {infra.level > 1 ? `all ${infra.level} levels` : "it"}: <Cost cost={option.refund} /> back
        {option.ticks > 0 ? (
          <>
            {" "}
            in <span class="num">{fmtDuration(option.ticks)}</span>
          </>
        ) : null}
        , and its {infra.orbital ? "berth" : "site"} frees{option.ticks > 0 ? " when it ends" : ""}.
        {eff && eff.current > 0 ? (
          <>
            {" "}
            Loses {STAT_NAME[eff.stat].toLowerCase()} <span class={`num t-${eff.stat}`}>{fmtInt(eff.current)}</span>.
          </>
        ) : null}
      </p>
      {!option.enabled && option.reason ? <p class="reason">{option.reason}</p> : null}
      <div class="recycle__row">
        <button type="button" class="btn btn--small btn--quiet" onClick={onDone}>
          Keep
        </button>
        <button
          type="button"
          class="btn btn--small btn--alert"
          aria-disabled={!option.enabled}
          onClick={() => {
            if (option.enabled && game.command({ type: "recycle", body: body.id, infra: infra.kind })) onDone();
          }}
        >
          <Glyph name="recycle" size={13} />
          Recycle
        </button>
      </div>
    </div>
  );
}

function ProjectProgress({ game, frame, infra }: { game: Game; frame: Frame; infra: Infra }) {
  const p = infra.project!;
  const t = game.clock.value;
  const frac = Math.max(0, Math.min(1, t - frame.tick));
  const remaining = p.remaining_ticks - frac;
  const value = 1 - remaining / Math.max(1, p.total_ticks);
  const label =
    p.kind === "recycle"
      ? `Recycling: its ${infra.orbital ? "berth" : "site"} frees in`
      : p.kind === "repair"
        ? "Repairing"
        : infra.level === 0
          ? "Building"
          : `Upgrading to level ${infra.level + 1}`;
  return (
    <div class={`project project--${p.kind}`}>
      <div class="project__head">
        <span>{label}</span>
        <span class="num">{fmtEta(remaining)}</span>
      </div>
      <Bar value={value} tone={p.kind === "repair" ? "alert" : undefined} />
    </div>
  );
}

// ------------------------------------------------------------- directory

const CRAFT: Record<Transit["kind"], string> = {
  survey: "probe",
  claim: "colony",
  pacify: "pacify",
  raid: "raid",
  assault: "assault",
  fleet: "fleet",
  strike: "salvo",
};

/** The directory's order: by what a world yields of one material, richest first (stage 10: "where can I get rare?"). */
const dirSort = signal<Material | null>(null);

/** Three small bars, one per material, as tall as the world yields it; the worked one underlined. */
function YieldMarks({ body, focus }: { body: Body; focus: Material | null }) {
  const y = body.traits?.yields;
  if (!y) return <span class="ymarks ymarks--unknown" aria-hidden="true" />;
  const mined = activeMaterial(body);
  return (
    <span class={`ymarks${focus ? " ymarks--focus" : ""}`} role="img" aria-label={`Yields: ${yieldsLine(y)}`} data-tip={yieldsLine(y)}>
      {MATERIALS.map((m) => (
        <i key={m} class={`ymarks__bar ymarks__bar--${m} ymarks__bar--${y[m]}${focus === m ? " is-focus" : ""}${mined === m ? " is-mined" : ""}`} />
      ))}
    </span>
  );
}

function SystemDirectory({ game, frame }: { game: Game; frame: Frame }) {
  const skirmish = isMatch(frame.match.mode);
  const sort = dirSort.value;
  const unheld = (b: Body) => b.owner !== "rival" && b.intel !== "owned";
  const order = (bodies: Body[]) => (sort ? [...bodies].sort((a, b) => yieldRank(b, sort) - yieldRank(a, sort)) : bodies);
  // at a table, one group per opponent, in seat order, with their mark
  const rivals: Array<{ key: string; title: ComponentChildren; bodies: Body[]; cls?: string }> = isTable(frame)
    ? opponents(frame).map((p) => ({
        key: `rival-${p.id}`,
        cls: `dir--rival pl-${asSlot(p.colour)}`,
        title: (
          <>
            <Mark slot={asSlot(p.colour)} size={9} defeated={p.defeated} /> {p.name}
          </>
        ),
        bodies: frame.bodies.filter((b) => b.owner === "rival" && b.owner_id === p.id),
      }))
    : [{ key: "rival", title: frame.rival?.name ?? "Rival", bodies: frame.bodies.filter((b) => b.owner === "rival") }];
  const groups: Array<{ key: string; title: ComponentChildren; bodies: Body[]; cls?: string }> = [
    { key: "owned", title: "Your worlds", bodies: frame.bodies.filter((b) => b.intel === "owned") },
    ...rivals,
    { key: "surveyed", title: "Surveyed", bodies: frame.bodies.filter((b) => b.intel === "surveyed" && unheld(b) && !b.destroyed) },
    { key: "obscured", title: "Obscured", bodies: frame.bodies.filter((b) => b.intel === "obscured" && unheld(b) && !b.destroyed) },
    { key: "dead", title: "Destroyed", bodies: frame.bodies.filter((b) => b.destroyed) },
  ];
  const mine = new Map<number, Transit>();
  const theirs = new Map<number, Transit>();
  for (const t of frame.transits) (t.owner === "rival" ? theirs : mine).set(t.destination, t);
  return (
    <section class="panel world world--directory" aria-labelledby="dir-title">
      <header class="panel__head">
        <Label>The system</Label>
        <h2 id="dir-title" class="world__name">
          {frame.bodies.length} bodies
        </h2>
        <div class="dir__sort" role="group" aria-label="Order by yield">
          <span class="muted small">Richest in</span>
          {MATERIALS.map((m) => (
            <button
              key={m}
              type="button"
              class={`dir__sortbtn t-${m}${sort === m ? " is-on" : ""}`}
              aria-pressed={sort === m}
              onClick={() => (dirSort.value = sort === m ? null : m)}
              data-tip={sort === m ? "Back to the usual order" : `Worlds that yield the most ${MATERIAL_WORD[m]} first`}
            >
              <Glyph name={m} size={12} />
              {MATERIAL_NAME[m]}
            </button>
          ))}
        </div>
      </header>
      <div class="panel__body">
        {groups.map((g) =>
          g.bodies.length ? (
            <div class={`dir ${g.cls ?? `dir--${g.key}`}`} key={g.key}>
              <Label class="section-label">
                {g.title} <span class="num muted">{g.bodies.length}</span>
              </Label>
              <ul>
                {order(g.bodies).map((b) => {
                  const tr = mine.get(b.id);
                  const inbound = theirs.get(b.id);
                  return (
                    <li key={b.id}>
                      <button class="dir__row" onClick={() => game.focus(b.id)}>
                        <Glyph name={b.kind} size={14} />
                        <span class="dir__name">
                          <span class="dir__text">{b.name}</span>
                          {b.site ? <Glyph name="site" size={11} class="dir__site" /> : null}
                        </span>
                        <YieldMarks body={b} focus={sort} />
                        <span class="dir__meta">
                          {b.destroyed ? (
                            <span class="t-dead">destroyed</span>
                          ) : inbound && b.owner === "you" && inbound.kind === "strike" ? (
                            <span class="t-alert">salvo inbound</span>
                          ) : inbound && b.owner === "you" && HOSTILE.has(inbound.kind) ? (
                            <span class="t-alert">rival {CRAFT[inbound.kind]} inbound</span>
                          ) : b.owner === "you" && b.disconnected ? (
                            <span class="t-alert">cut off</span>
                          ) : b.relay?.status === "cut" ? (
                            <span class="t-alert">relay cut</span>
                          ) : tr ? (
                            <span class="t-ivory">{CRAFT[tr.kind]} en route</span>
                          ) : b.is_home ? (
                            "homeworld"
                          ) : (b.owner === "rival" && playerOf(frame, b.owner_id)?.home === b.id) || frame.rival?.home === b.id ? (
                            b.owner === "you" ? "taken" : "their home"
                          ) : b.traits?.remnant ? (
                            "remnant"
                          ) : skirmish ? (
                            ROLE[b.kind].name.toLowerCase()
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
