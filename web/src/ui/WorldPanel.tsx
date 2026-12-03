import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import type { AssaultOption, Body, ExpeditionOption, Frame, Infra, InfraKind, RaidOption, Transit } from "../sim/contract";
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
import { HAZARD_LINE, REMNANT_LINE, REMNANT_LINE_SKIRMISH, SITE_LINE, SITE_NAME, TRAIT_NAME, traitMeaning, verdict } from "../lib/text";
import { HOSTILE, assaultVerdict, projectAction, type ExpeditionKind, type PreviewAction } from "../lib/previewMath";
import { INFRA_PURPOSE, ROLE, capsLine, familyCaps } from "../lib/roles";
import { fmtWindow } from "../lib/format";
import { ActionReason, PreviewButton } from "./PreviewButton";
import { Glyph } from "./Glyph";
import { Bar, Cost, Label, LevelPips, Pips, Term } from "./bits";
import { isMatch } from "../lib/mode";
import { ascensionOf } from "../lib/ascension";
import { defenceIntel, hasForces, known, purposeOf, type Purpose } from "../lib/war";
import { asSlot, holderOf, isSolo, isTable, opponents, playerOf } from "../lib/players";
import { Mark } from "./Mark";
import { ForcesInline } from "./Forecast";
import { AssaultPlan, Berths, ContestBlock, ForcesBlock, RaidVersus, RelocateBlock, WarChips } from "./War";
import { ArsenalBlock, DeadView, InterceptionLine, LastSalvo, StrikeBlock } from "./Strike";
import { LocalStockBlock, OverdriveBlock, RivalCutLine } from "./Friction";
import { isOutage, purseFor } from "../lib/friction";
import { YIELD_NAME } from "../lib/strike";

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
        {isMatch(f.match.mode) ? <RoleBlock frame={f} body={body} /> : null}
        <ContestBlock game={game} frame={f} body={body} />
        {body.site ? <SiteBlock body={body} /> : null}
        {body.intel === "obscured" ? <ObscuredView game={game} frame={f} body={body} /> : null}
        {body.intel === "surveyed" ? <SurveyedView game={game} frame={f} body={body} /> : null}
        {body.intel === "owned" ? <OwnedView game={game} frame={f} body={body} /> : null}
      </div>
    </section>
  );
}

// ------------------------------------------------------------------ roles

/** What the world is for (copy), and its rules as the frame states them (numbers). */
function RoleBlock({ frame, body }: { frame: Frame; body: Body }) {
  const role = ROLE[body.kind];
  const caps = body.intel === "owned" ? familyCaps(body) : null;
  const claim = body.claim;
  return (
    <div class="role">
      <p class="role__line">
        <span class="role__name">{role.name}.</span> {role.line}
      </p>
      {caps ? (
        <p class="role__rule">{capsLine(caps, INFRA_NAME)}</p>
      ) : claim && !frame.match.outcome ? (
        <p class="role__rule">
          Claim costs <Cost cost={claim.cost} />
        </p>
      ) : null}
    </div>
  );
}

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

function parentName(frame: Frame, body: Body): string | null {
  if (body.orbit.parent === null) return null;
  return frame.bodies.find((b) => b.id === body.orbit.parent)?.name ?? null;
}

function BodyHeader({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  const parent = parentName(frame, body);
  const status = body.is_home ? "Homeworld" : INTEL_NAME[body.intel];
  const skirmish = isMatch(frame.match.mode);
  const theirs = body.owner === "rival";
  const table = isTable(frame);
  // at a table, which opponent: their name, mark and colour on the chip
  const holder = theirs && table ? holderOf(frame, body) : null;
  const theirHome = theirs && (holder ? holder.home === body.id : frame.rival?.home === body.id);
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
        {body.destroyed ? (
          <span class="chip chip--dead">
            <Glyph name="dead" size={12} />
            Destroyed
          </span>
        ) : body.intel === "owned" ? (
          <span class="chip chip--empire">
            <Glyph name="mark" size={12} />
            {status}
          </span>
        ) : (
          <>
            {theirs && holder ? (
              <span class={`chip chip--rival pl-${asSlot(holder.colour)}`}>
                <Mark slot={asSlot(holder.colour)} size={9} />
                {theirHome ? `${holder.name}'s capital` : holder.name}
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
        <DefenceChip game={game} frame={frame} body={body} />
        {body.crippled && !body.destroyed ? (
          <span class="chip chip--crippled" data-tip={body.owner === "you" ? "A cripple strike knocked buildings offline here. Crippled until every one of them is repaired." : "A cripple strike knocked buildings offline here, not all repaired when last seen."}>
            <Glyph name="salvo" size={12} />
            Crippled
          </span>
        ) : null}
        {body.overdrive?.on ? (
          <span class="chip chip--overdrive" data-tip={body.overdrive.effect}>
            <Glyph name="overdrive" size={12} />
            Overdrive
          </span>
        ) : null}
        {body.destroyed ? null : body.relay?.status === "cut" ? (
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
        ) : theirs && body.relay ? (
          <span class="world__link world__link--theirs">
            <Glyph name="relay" size={13} />
            Relay online
          </span>
        ) : body.intel === "owned" ? (
          body.connected ? (
            <span class="world__link">
              <Glyph name="relay" size={13} />
              <Term k="relay">Relay</Term> connected
            </span>
          ) : body.disconnected ? (
            <span class="world__link world__link--off">
              <Glyph name="isolated" size={13} />
              <Term k="cutoff">Cut off</Term>: on its own stock
            </span>
          ) : (
            <span class="world__link world__link--off">
              <Glyph name="relay" size={13} />
              Disconnected: local only
            </span>
          )
        ) : null}
        {skirmish && body.intel !== "owned" && !body.in_sensor_range ? (
          <span class="world__link world__link--dark" data-tip="Outside your sensor range: what you see here is as last seen.">
            <Glyph name="sensor" size={13} />
            Out of sensor range
          </span>
        ) : null}
      </div>
    </header>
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
        {(["richness", "energy_potential", "build_capacity"] as const).map((k) => (
          <div key={k}>
            <dt>{TRAIT_NAME[k]}</dt>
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

function Traits({ body, compact, skirmish }: { body: Body; compact?: boolean; skirmish?: boolean }) {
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
      <Traits body={body} skirmish={skirmish} />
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
    note: () => "Claims the world and links it to your relay network on arrival.",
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
      <ActionReason frame={frame} action={action} />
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
  claim: "The relay link lights when it lands.",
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

function OwnedView({ game, frame, body }: { game: Game; frame: Frame; body: Body }) {
  const out = body.output;
  const rows = body.infrastructure ?? [];
  const active = rows.filter((r) => r.upgrade || r.repair || r.project || featured(r));
  const passive = rows.filter((r) => !(r.upgrade || r.repair || r.project || featured(r)));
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
      <LocalStockBlock game={game} frame={frame} body={body} />
      <Traits body={body} compact skirmish={isMatch(frame.match.mode)} />
      {body.pacifying_ticks !== null ? (
        <p class="settling">
          <Glyph name="pacify" size={13} />
          <span>
            Taken recently and still settling: underproductive and vulnerable for{" "}
            <span class="num">{fmtEta(Math.max(0, body.pacifying_ticks - (game.clock.value - frame.tick)))}</span>.
          </span>
        </p>
      ) : null}
      <Actions game={game} frame={frame} body={body} acts={actionsFor(frame, body)} />
      <OverdriveBlock game={game} frame={frame} body={body} />
      {/* alone there is nothing to strike and nothing that strikes: the arsenal and interception stay folded away */}
      {isSolo(frame) ? null : <ArsenalBlock game={game} frame={frame} body={body} />}
      {isSolo(frame) ? null : <InterceptionLine frame={frame} body={body} />}
      <LastSalvo frame={frame} body={body} />
      <ForcesBlock game={game} frame={frame} body={body} />
      <RelocateBlock game={game} frame={frame} body={body} />
      <InfraLists game={game} frame={frame} body={body} active={active} passive={passive} />
    </>
  );
}

/**
 * Infrastructure, split where the engine says a building sits: orbit (on
 * berths, as many as the world has slots) and the surface. An engine with no
 * orbital rules keeps one list.
 */
function InfraLists({ game, frame, body, active, passive }: { game: Game; frame: Frame; body: Body; active: Infra[]; passive: Infra[] }) {
  const all = [...active, ...passive];
  const split = !!body.orbital_slots || all.some((r) => r.orbital);
  // families the sim keeps for later (a tier or a research to reach first) stay one quiet line each, at the foot
  const later = active.filter(isLater);
  // alone, families that only answer another player fold away below everything (still there, still buildable)
  const alone = isSolo(frame);
  const guard = alone ? active.filter((r) => !isLater(r) && foldsAlone(r)) : [];
  const now = active.filter((r) => !isLater(r) && !guard.includes(r));
  const quiet = alone ? passive.filter(foldsAlone) : [];
  const still = quiet.length ? passive.filter((r) => !quiet.includes(r)) : passive;
  const list = (rows: Infra[], cls: string) =>
    rows.length ? (
      <ul class={cls}>
        {rows.map((inf) => (
          <InfraRow key={inf.kind} game={game} frame={frame} body={body} infra={inf} />
        ))}
      </ul>
    ) : null;
  const laterList = later.length ? (
    <>
      <Label class="section-label">Later</Label>
      <ul class="infra-later">
        {later.map((inf) => (
          <li key={inf.kind} class="infra-later__row" id={`infra-${body.id}-${inf.kind}`}>
            <span class="infra-later__glyph" aria-hidden="true">
              <Glyph name={inf.kind} size={13} />
            </span>
            <span class="infra-later__name">{INFRA_NAME[inf.kind]}</span>
            <span class="infra-later__why">{inf.upgrade?.reason}</span>
          </li>
        ))}
      </ul>
    </>
  ) : null;
  const folded = guard.length + quiet.length ? (
    <details class="infra-fold">
      <summary class="infra-fold__head label">
        <Glyph name="ground_defense_site" size={12} />
        Defences <span class="num">{guard.length + quiet.length}</span>
        <span class="infra-fold__why">no one else is here to attack</span>
      </summary>
      {list(guard, "infra-list")}
      {list(quiet, "infra-list infra-list--passive")}
    </details>
  ) : null;
  if (!split) {
    return (
      <>
        <Label class="section-label">Infrastructure</Label>
        {list(now, "infra-list")}
        {list(still, "infra-list infra-list--passive")}
        {laterList}
        {folded}
      </>
    );
  }
  const orbit = (r: Infra) => r.orbital;
  const ground = (r: Infra) => !r.orbital;
  return (
    <>
      <Label class="section-label section-label--orbit">
        <Glyph name="orbit" size={12} />
        Orbit
      </Label>
      <Berths body={body} rows={all} />
      {list(now.filter(orbit), "infra-list")}
      {list(still.filter(orbit), "infra-list infra-list--passive")}
      <Label class="section-label">Surface</Label>
      {list(now.filter(ground), "infra-list")}
      {list(still.filter(ground), "infra-list infra-list--passive")}
      {laterList}
      {folded}
    </>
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

  const passive = !infra.upgrade && !infra.repair && !infra.project && !featured(infra);
  const channel = infra.kind === "ascension_complex" ? ascensionOf(frame, "you") : null;
  const here = channel && channel.site?.id === body.id ? channel : null;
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
      ) : (infra.description || INFRA_PURPOSE[infra.kind]) && isMatch(frame.match.mode) && !isOutage(infra.description) ? (
        <div class="infra__effect infra__purpose muted">
          {!built ? "Not built. " : null}
          {infra.description || INFRA_PURPOSE[infra.kind]}
        </div>
      ) : !built ? (
        <div class="infra__effect muted">Not built</div>
      ) : null}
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
      {infra.kind === "relay_uplink" && body.relay?.status === "cut" ? (
        <div class="infra__warn infra__warn--offline">
          Cut by a raid. It comes back by itself
          {body.relay.restore_ticks !== null ? <> in <span class="num">{fmtEta(body.relay.restore_ticks)}</span></> : null}
          {infra.repair ? ", or can be repaired now." : "."}
        </div>
      ) : cond === "offline" && (isOutage(infra.description) || (infra.outage_ticks ?? null) !== null) ? (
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
      {infra.project ? (
        <ProjectProgress game={game} frame={frame} infra={infra} />
      ) : action && !frame.match.outcome ? (
        <div class="infra__action">
          <span class="infra__cost">
            <Cost cost={action.option.cost} have={purseFor(frame, body.id).have} />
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
      {action && !frame.match.outcome ? <ActionReason frame={frame} action={action} /> : null}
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

const CRAFT: Record<Transit["kind"], string> = {
  survey: "probe",
  claim: "colony",
  pacify: "pacify",
  raid: "raid",
  assault: "assault",
  fleet: "fleet",
  strike: "salvo",
};

function SystemDirectory({ game, frame }: { game: Game; frame: Frame }) {
  const skirmish = isMatch(frame.match.mode);
  const unheld = (b: Body) => b.owner !== "rival" && b.intel !== "owned";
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
        <p class="muted small">Select a world on the map or below.</p>
      </header>
      <div class="panel__body">
        {groups.map((g) =>
          g.bodies.length ? (
            <div class={`dir ${g.cls ?? `dir--${g.key}`}`} key={g.key}>
              <Label class="section-label">
                {g.title} <span class="num muted">{g.bodies.length}</span>
              </Label>
              <ul>
                {g.bodies.map((b) => {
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
                            "home"
                          ) : (b.owner === "rival" && playerOf(frame, b.owner_id)?.home === b.id) || frame.rival?.home === b.id ? (
                            b.owner === "you" ? "taken" : b.is_capital ? "capital" : "their home"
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
