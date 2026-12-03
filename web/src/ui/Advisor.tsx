/**
 * The game's one quiet line. Left: the race, your tiers against the rival's
 * toward the winning tier. Right: what wins, or at most one concrete
 * observation from the frame (lib/advisor.ts picks it and keeps it still).
 * It never repeats itself every tick: advice is said, then rests.
 *
 * Through the first minutes, until the model is Analytical, the line teaches
 * what the opening once taught (lib/firstSteps.ts: survey, claim, raise
 * throughput, start training, see it through), with the five steps as dots.
 * Only what is urgent interrupts it, and a mine switch that would unblock
 * something you asked for; advice about later things (launch windows, the
 * exchange, scarce materials, a rival's ordinary run, which the plate and the
 * top bar already say) waits until the steps are done.
 */
import type { ComponentChildren } from "preact";
import type { Game } from "../game/game";
import type { Body, Frame, InfraKind } from "../sim/contract";
import { aboutTime, battleOutlook, hasForces, lowerYou, manifest, origins } from "../lib/war";
import { asSlot, isSolo, isTable, playerOf, standing } from "../lib/players";
import { Mark } from "./Mark";
import { Advisor as Picker, type Observation } from "../lib/advisor";
import { INFRA_NAME, LEVEL3_NAME, MATERIAL_LONG, MATERIAL_WORD, fmtDuration, fmtEta, fmtInt } from "../lib/format";
import { tierName } from "../lib/text";
import { Glyph } from "./Glyph";
import { Term } from "./bits";
import { isMatch } from "../lib/mode";
import { Sigil } from "./Sigil";
import type { Counter } from "../lib/ascension";
import { firstSteps } from "../lib/firstSteps";
import { StepDots, stepLine } from "./Guidance";

const picker = new Picker();
const HIDE_RUN: ReadonlySet<Observation["kind"]> = new Set(["rival_run"]);
const HIDE_SALVO: ReadonlySet<Observation["kind"]> = new Set(["salvo"]);
const NONE: ReadonlySet<Observation["kind"]> = new Set();
/** What waits while the first steps are taught: advice about later things, and the stall the step line itself says. */
const EARLY: ReadonlySet<Observation["kind"]> = new Set(["window", "exchange", "scarce", "limiter", "rival_run", "stalled"]);
let session: { seed: number; tick: number } | null = null;

interface Line {
  text: ComponentChildren;
  tone?: "alert" | "rival" | "ready";
  action?: { label: string; run: () => void };
}

const CRAFT: Record<string, string> = {
  survey: "probe",
  claim: "colony package",
  pacify: "force",
  raid: "raid",
  assault: "assault force",
  fleet: "fleet",
};

function lineFor(game: Game, f: Frame, o: Observation): Line {
  // countdowns step with the sim, from the frame's own tick
  const t = f.tick;
  const show = (id: number, label: string, infra?: InfraKind) => ({
    label,
    run: () => game.focus(id, infra === undefined ? {} : { infra }),
  });
  const rival = f.rival?.name ?? "The rival";
  // the opponent an observation is about, by id: at a table always named
  const nameOf = (id: number | null | undefined) => playerOf(f, id)?.name ?? rival;
  switch (o.kind) {
    case "salvo": {
      const eta = fmtEta(Math.max(0, o.transit.arrive_tick - t));
      const { landing, coming, stops } = o.odds;
      return {
        tone: "alert",
        text: (
          <>
            {nameOf(o.transit.owner_id)}&rsquo;s salvo reaches <strong>{o.target.name}</strong> in <span class="num">{eta}</span>.{" "}
            {landing === 0 ? (
              <>Its defences stop all of it as they stand.</>
            ) : landing !== null && coming !== null && stops !== null ? (
              <>
                <span class="num">{landing}</span> of <span class="num">{coming}</span> would get through its defences as they stand: raise its{" "}
                <Term k="interception">interception</Term> before it lands.
              </>
            ) : (
              <>What gets through is not known.</>
            )}
          </>
        ),
        action: { label: "Defend…", run: () => game.showSalvo(o.transit.id) },
      };
    }
    case "battle": {
      const c = o.body.contest;
      const e = c?.engagement;
      if (!c || !e) return { text: <>{o.body.name}</>, action: show(o.body.id, "Show the battle") };
      const names = { attacker: playerOf(f, e.attacker.id)?.name ?? "the rival", defender: playerOf(f, e.defender.id)?.name ?? "the rival" };
      const look = battleOutlook(e, o.role, o.relief, names);
      const when = Number.isFinite(look.ticks) ? <> {aboutTime(look.ticks)}</> : null;
      const verdict = (
        <>
          {lowerYou(look.text)}
          {when}
        </>
      );
      const fight = e.stage === "orbit" ? "orbit" : "the surface";
      const hold = c.remaining_ticks !== null ? Math.max(0, c.remaining_ticks) : null;
      const yours = o.body.owner === "you";
      return {
        tone: look.win === false || (yours && o.role === "defender") ? "alert" : undefined,
        text:
          o.role === "defender" ? (
            <>
              {yours ? (
                <>
                  <strong>{o.body.name}</strong> is under attack
                </>
              ) : (
                <>
                  Your siege of <strong>{o.body.name}</strong> is under attack
                </>
              )}
              , a battle for {fight}: {verdict}.
            </>
          ) : o.relief ? (
            <>
              Your relief fights for {fight} at <strong>{o.body.name}</strong>: {verdict}
              {hold !== null ? (
                <>
                  ; the hold runs out in <span class="num">{fmtEta(hold)}</span>
                </>
              ) : null}
              .
            </>
          ) : (
            <>
              Your {e.stage === "orbit" ? "fleet fights" : "troops fight"} for {fight} at <strong>{o.body.name}</strong>: {verdict}.
            </>
          ),
        action: show(o.body.id, "Show the battle"),
      };
    }
    case "besieged": {
      // a free reserve first; failing that, a fleet that would have to lift its own siege to come
      const able = origins(f).filter((x) => x.body.id !== o.body.id && x.forces.ships > 0);
      const from = able.find((x) => !x.besieging) ?? able[0] ?? null;
      // a relief already in flight: say when it lands, not offer another
      const relief = f.transits.find((tr) => tr.owner === "you" && tr.kind === "fleet" && tr.destination === o.body.id) ?? null;
      if (relief) {
        return {
          tone: "alert",
          text: (
            <>
              <strong>{o.body.name}</strong> is {o.stage === "hold" ? "occupied" : "blockaded"}. Your relief lands in{" "}
              <span class="num">{fmtEta(Math.max(0, relief.arrive_tick - t))}</span>
              {relief.forces && hasForces(relief.forces) ? <> with {manifest(relief.forces)}</> : null}.
            </>
          ),
          action: show(o.body.id, `Show ${o.body.name}`),
        };
      }
      return {
        tone: "alert",
        text:
          o.stage === "hold" ? (
            <>
              <strong>{o.body.name}</strong> is occupied{isTable(f) && o.body.contest ? <> by {nameOf(o.body.contest.attacker_id)}</> : null}: it changes hands
              {o.remaining !== null ? (
                <>
                  {" "}
                  in <span class="num">{fmtEta(o.remaining)}</span>
                </>
              ) : null}{" "}
              unless you win back orbit and then the surface.
            </>
          ) : (
            <>
              <strong>{o.body.name}</strong> is blockaded{isTable(f) && o.body.contest ? <> by {nameOf(o.body.contest.attacker_id)}</> : null}: its{" "}
              <Term k="relay">relay</Term> is cut while they hold orbit.
              {o.body.local_stock ? <> It runs on its own stock.</> : null}
            </>
          ),
        action: from ? { label: "Relieve…", run: () => game.openComposer({ target: o.body.id, origin: from.body.id }) } : show(o.body.id, `Show ${o.body.name}`),
      };
    }
    case "siege":
      return {
        text:
          o.stage === "hold" ? (
            <>
              Your hold on <strong>{o.body.name}</strong>
              {o.remaining !== null ? (
                <>
                  : <span class="num">{fmtEta(o.remaining)}</span> until it is yours
                </>
              ) : null}
              . Keep orbit.
            </>
          ) : (
            o.body.contest?.options?.land ? (
              <>
                Your troops wait aboard at <strong>{o.body.name}</strong> after a failed landing: land them when you choose.
              </>
            ) : (
              <>
                Your fleet blockades <strong>{o.body.name}</strong>. Land ground forces to begin the hold.
              </>
            )
          ),
        action: show(o.body.id, `Show ${o.body.name}`),
      };
    case "inbound": {
      if (o.transit.kind === "fleet") return fleetLine(game, f, o.transit, o.target);
      const eta = fmtEta(o.transit.arrive_tick - t);
      const what = CRAFT[o.transit.kind] ?? o.transit.kind;
      const defence = o.target.garrison;
      return {
        tone: "alert",
        text: (
          <>
            {nameOf(o.transit.owner_id)}&rsquo;s {what} reaches <strong>{o.target.name}</strong> in <span class="num">{eta}</span>.
            {/* the frame does not carry the raid's strength: certain only against an empty garrison */}
            {o.transit.kind === "raid" ? (defence ? " If it gets past the garrison, the relay is cut." : " Its relay will be cut.") : null}
            {o.transit.kind === "assault" && defence !== null ? (
              <>
                {" "}
                <Term k="garrison">Defence</Term> <span class="num">{fmtInt(defence)}</span>.
              </>
            ) : null}
          </>
        ),
        action: show(o.target.id, `Show ${o.target.name}`),
      };
    }
    case "rival_ascension": {
      const site = o.site;
      const first = o.counters.find((c) => c.option.enabled) ?? o.counters[0] ?? null;
      return {
        tone: "alert",
        text: (
          <>
            {isTable(f) ? <>{nameOf(o.player)} is ascending. </> : null}
            {site && site.relay?.status === "cut" ? (
              <>
                <strong>{site.name}</strong>&rsquo;s <Term k="relay">relay</Term> is cut: the ascension is frozen
                {site.relay.restore_ticks !== null ? (
                  <>
                    {" "}
                    for <span class="num">{fmtEta(site.relay.restore_ticks)}</span>
                  </>
                ) : null}
                . Take {site.name} and it is lost.
              </>
            ) : site ? (
              <>
                Cut <strong>{site.name}</strong>&rsquo;s <Term k="relay">relay</Term> and the ascension freezes; take{" "}
                {site.name} and it is lost.
              </>
            ) : (
              <>Cut the site&rsquo;s relay and the ascension freezes; take the site and it is lost.</>
            )}{" "}
            {first ? <CounterNote c={first} /> : <>Nothing you hold can reach it yet.</>}
          </>
        ),
        action: first ? show(first.body.id, `Show ${first.body.name}`) : site ? show(site.id, `Show ${site.name}`) : undefined,
      };
    }
    case "relay_cut":
      return {
        tone: "alert",
        text: (
          <>
            <strong>{o.body.name}</strong>&rsquo;s <Term k="relay">relay</Term> is cut: it adds nothing to your compute
            {o.restore !== null ? (
              <>
                {" "}
                for <span class="num">{fmtEta(o.restore)}</span>
              </>
            ) : null}
            .{o.body.local_stock ? " It runs on its own stock." : null}
            {o.stalled ? (f.training?.kind === "ascension" ? " The ascension is interrupted." : " Training has stalled.") : null}
          </>
        ),
        action: show(o.body.id, `Show ${o.body.name}`),
      };
    case "rival_run": {
      const left = o.remaining !== null ? fmtEta(o.remaining) : null;
      const home = o.home;
      return {
        tone: o.wins ? "alert" : "rival",
        text: (
          <>
            {nameOf(o.player)} is training for <strong>{o.targetName}</strong>
            {o.wins ? ", which wins the match" : null}
            {o.stalled ? (
              <>: stalled.</>
            ) : left ? (
              <>
                : <span class="num">{left}</span> left.
              </>
            ) : (
              <>. Its progress is unknown until you survey one of its worlds.</>
            )}
          </>
        ),
        action: home ? show(home.id, `Show ${home.name}`) : undefined,
      };
    }
    case "stalled": {
      const why = f.training?.interruption ?? null;
      // the sim's reason, when it gives one; raising a side only helps when compute is what is short
      const short = !why || /compute|throughput/i.test(why);
      return {
        tone: "alert",
        text: (
          <>
            {f.training?.kind === "ascension" ? "The ascension has" : "Training has"} stalled: {why ? lower(why.replace(/\.$/, "")) : "throughput fell short"}.
            {short ? (
              <>
                {" "}
                Raise <strong class={`t-${o.side}`}>{o.side}</strong> and it resumes.
              </>
            ) : null}
          </>
        ),
        action: o.focus && short ? show(o.focus.body.id, "Show", o.focus.infra) : undefined,
      };
    }
    case "window": {
      const verb = o.action === "survey" ? "probe" : o.action === "claim" ? "colony package" : "pacification force";
      return {
        text: (
          <>
            <Term k="window">Launch window</Term>: a {verb} to <strong>{o.body.name}</strong> takes{" "}
            <span class="num">{fmtDuration(o.best)}</span> if sent in <span class="num">{fmtDuration(o.wait)}</span>,{" "}
            <span class="num">{fmtDuration(o.now)}</span> now.
          </>
        ),
        action: show(o.body.id, `Show ${o.body.name}`),
      };
    }
    case "mine": {
      const { sw, stuck } = o;
      return {
        text: (
          <>
            {cap(stuck.what)} needs <span class="num">{fmtInt(stuck.short)}</span> more {MATERIAL_LONG[o.material].toLowerCase()}, and none is coming in.
            Switch <strong>{sw.body.name}</strong>&rsquo;s mine from {MATERIAL_WORD[sw.from]} to {MATERIAL_WORD[o.material]}:{" "}
            <span class="num">+{fmtInt(sw.gain)}</span>/s
            {sw.option.retool_ticks > 0 ? (
              <>
                {" "}
                after <span class="num">{fmtDuration(sw.option.retool_ticks)}</span> retooling
              </>
            ) : null}
            .
          </>
        ),
        action: show(sw.body.id, `Show ${sw.body.name}`, "mining_site"),
      };
    }
    case "exchange": {
      const st = o.stuck;
      const rate = st.offer.rate;
      return {
        text: (
          <>
            {cap(st.what)} needs <span class="num">{fmtInt(st.short)}</span> more {MATERIAL_LONG[st.material].toLowerCase()}, and none is coming
            in. The <Term k="exchange">exchange</Term> sells it at <span class="num">{rate}</span> {st.offer.give} for{" "}
            <span class="num">1</span>.
          </>
        ),
        action: { label: "Exchange…", run: () => game.openExchange({ give: st.offer.give, get: st.material }) },
      };
    }
    case "scarce": {
      const what = MATERIAL_LONG[o.material].toLowerCase();
      if (o.sw) {
        return {
          text: (
            <>
              No {what} coming in. <strong>{o.sw.body.name}</strong>&rsquo;s mine would bring in <span class="num">+{fmtInt(o.sw.gain)}</span>/s of it,
              working {MATERIAL_WORD[o.material]} instead of {MATERIAL_WORD[o.sw.from]}.
            </>
          ),
          action: show(o.sw.body.id, `Show ${o.sw.body.name}`, "mining_site"),
        };
      }
      const src = o.source!;
      const level = src.traits?.yields[o.material];
      return {
        text: (
          <>
            No {what} coming in. <strong>{src.name}</strong>, which nobody holds, <Term k="yields">yields</Term> it
            {level ? <> {LEVEL3_NAME[level].toLowerCase()}</> : null}: the nearest such world.
          </>
        ),
        action: show(src.id, `Show ${src.name}`),
      };
    }
    case "limiter":
      return {
        text: (
          <>
            The next run needs <span class="num">{fmtInt(o.need)}</span> free <Term k="throughput">throughput</Term>; you
            have <span class="num">{fmtInt(o.have)}</span>. <strong class={`t-${o.side}`}>{cap(o.side)}</strong> is the{" "}
            <Term k="limiter">limiter</Term>.
          </>
        ),
        action: o.focus
          ? show(o.focus.body.id, `${o.focus.body.name} ${INFRA_NAME[o.focus.infra].toLowerCase()}`, o.focus.infra)
          : undefined,
      };
  }
}

/**
 * A rival fleet bound for one of your worlds, and the one thing the frame
 * says could meet it in time: a reinforcement that lands first, a unit
 * built there before it lands, or a defence raised there first. The times
 * are the sim's previews; nothing here is guessed.
 */
function fleetLine(game: Game, f: Frame, t: Frame["transits"][number], target: Body): Line {
  const eta = t.arrive_tick - f.tick;
  const show = (id: number, label: string, infra?: InfraKind) => ({ label, run: () => game.focus(id, infra === undefined ? {} : { infra }) });
  const lead = (
    <>
      {playerOf(f, t.owner_id)?.name ?? f.rival?.name ?? "The rival"}&rsquo;s fleet reaches <strong>{target.name}</strong> in <span class="num">{fmtEta(eta)}</span>
      {t.forces && hasForces(t.forces) ? <> with {manifest(t.forces)}</> : null}.
    </>
  );
  // 1. a reinforcement that lands before it
  let best: { body: Body; ticks: number; forces: { ships: number; troops: number } } | null = null;
  for (const o of origins(f)) {
    if (o.besieging || o.body.id === target.id || o.forces.ships < 1) continue;
    const res = game.previewCommand({ type: "send_fleet", origin: o.body.id, target: target.id, ships: o.forces.ships, troops: o.forces.troops });
    if (!res.ok || !res.preview.enabled || res.preview.ticks === null || res.preview.ticks >= eta) continue;
    if (!best || res.preview.ticks < best.ticks) best = { body: o.body, ticks: res.preview.ticks, forces: o.forces };
  }
  if (best) {
    const b = best;
    return {
      tone: "alert",
      text: (
        <>
          {lead} {manifest(b.forces)} from {b.body.name} would land first, in <span class="num">{fmtEta(b.ticks)}</span>.
        </>
      ),
      action: { label: "Reinforce…", run: () => game.openComposer({ target: target.id, origin: b.body.id, forces: b.forces }) },
    };
  }
  // 2. a unit built there in time
  for (const u of target.units ?? []) {
    if (!u.enabled) continue;
    const res = game.previewCommand({ type: "build_unit", body: target.id, unit: u.unit, count: 1 });
    const ticks = res.ok && res.preview.enabled ? res.preview.ticks : null;
    if (ticks === null || ticks >= eta) continue;
    return {
      tone: "alert",
      text: (
        <>
          {lead} A {u.name.toLowerCase()} built there would be ready in <span class="num">{fmtEta(ticks)}</span>.
        </>
      ),
      action: show(target.id, `Show ${target.name}`),
    };
  }
  // 3. a defence raised there in time
  for (const kind of ["defense_lattice", "ground_defense_site"] as const) {
    const inf = target.infrastructure?.find((i) => i.kind === kind);
    const up = inf?.upgrade;
    if (!inf || !up || !up.enabled || up.ticks >= eta) continue;
    return {
      tone: "alert",
      text: (
        <>
          {lead} {inf.level > 0 ? `Another level of ${INFRA_NAME[kind].toLowerCase()}` : `A ${INFRA_NAME[kind].toLowerCase()}`} there would be up in{" "}
          <span class="num">{fmtEta(up.ticks)}</span>.
        </>
      ),
      action: show(target.id, `${INFRA_NAME[kind]}`, kind),
    };
  }
  return {
    tone: "alert",
    text: (
      <>
        {lead} Nothing of yours can reach it or be raised there before it lands.
      </>
    ),
    action: show(target.id, `Show ${target.name}`),
  };
}

/** One option against the rival's ascension, from the frame: what, from where, and whether it can go. */
function CounterNote({ c }: { c: Counter }) {
  const what = c.kind === "raid" ? "A raid" : "An assault";
  const on = c.atSite ? "" : ` on ${c.body.name}, which feeds its compute,`;
  if (!c.option.enabled) {
    return (
      <>
        {what}
        {on} cannot go yet: {lower(c.option.reason ?? "not available")}
      </>
    );
  }
  return (
    <>
      {what}
      {on} can launch now: <span class="num">{fmtDuration(c.option.ticks)}</span>
      {c.strength !== null ? (
        <>
          , strength <span class="num">{fmtInt(c.strength)}</span>
        </>
      ) : null}
      {c.body.garrison !== null ? (
        <>
          {" "}
          against <Term k="garrison">garrison</Term> <span class="num">{fmtInt(c.body.garrison)}</span>
        </>
      ) : null}
      .
    </>
  );
}

function lower(s: string): string {
  const t = s.charAt(0).toLowerCase() + s.slice(1);
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** What wins, when there is nothing more pressing to say. */
function objective(f: Frame): ComponentChildren {
  const goal = tierName(f.match.winning_tier);
  // alone: nothing to be first against, and nobody to outlast
  if (isSolo(f)) {
    return f.match.mode === "full" ? (
      <>
        Complete the <Term k="ascension">ascension</Term> to win; the clock keeps the score.
      </>
    ) : (
      <>
        Reach <strong>{goal}</strong> to win; the clock keeps the score.
      </>
    );
  }
  if (isTable(f)) {
    // at a table conquest is being the last sovereign holding any world
    const left = standing(f).length;
    return (
      <>
        {f.match.mode === "full" ? (
          <>
            First to complete the <Term k="ascension">ascension</Term> wins
          </>
        ) : (
          <>
            First to <strong>{goal}</strong> wins
          </>
        )}
        , or be the last sovereign standing{left > 0 ? <> ({left === 1 ? "one rival" : `${left} rivals`} left)</> : null}.
      </>
    );
  }
  // a player is out the moment they hold no worlds: conquest is taking every world they hold
  const take = <>take every world {f.rival?.name ?? "the rival"} holds</>;
  if (f.match.mode === "full") {
    return (
      <>
        First to complete the <Term k="ascension">ascension</Term> wins, or {take}.
      </>
    );
  }
  return (
    <>
      First to <strong>{goal}</strong> wins, or {take}.
    </>
  );
}

export function Advisor({ game }: { game: Game }) {
  const f = game.frame.value;
  if (!f || !isMatch(f.match.mode) || f.match.outcome) return null;
  // a new match (or a load) starts the line afresh
  if (!session || session.seed !== f.seed || f.tick < session.tick) picker.reset();
  session = { seed: f.seed, tick: f.tick };
  // what the plate is already saying, the line does not repeat
  const plate = game.announcement.value;
  const shown = plate?.side === "rival" && plate.kind === "training" ? HIDE_RUN : plate?.kind === "salvo" ? HIDE_SALVO : NONE;
  // the first minutes: the opening's steps, interrupted only by what is urgent
  const first = firstSteps(f);
  const hide = first ? new Set([...shown, ...EARLY]) : shown;
  const o = picker.pick(f, f.tick, hide);
  const step = !o && first ? stepLine(game, f, first.current) : null;
  const line: Line | null = o ? lineFor(game, f, o) : step;
  const key = o?.key ?? (step && first ? `step:${first.current ?? ""}` : "objective");
  return (
    <div class={`guide advisor${line?.tone ? ` guide--${line.tone}` : ""}`} role="status" aria-live="polite">
      <Race f={f} />
      {step && first ? <StepDots progress={first} /> : null}
      <p class="guide__text" key={key}>
        {line ? line.text : objective(f)}
      </p>
      {line?.action ? (
        <button class="btn btn--quiet btn--small guide__go" onClick={line.action.run}>
          {line.action.label}
          <Glyph name="arrow" size={12} />
        </button>
      ) : null}
    </div>
  );
}

/**
 * Both sides' tier sigils, side by side; a run's strokes fill as it
 * progresses. At a table the second sigil is the opponent closest to winning
 * (`frame.rival`), in its colour and with its mark; the rest are on the table.
 * Alone, your sigil only.
 */
function Race({ f }: { f: Frame }) {
  const goal = f.match.winning_tier;
  const you = f.model.tier;
  const mineRun = f.training;
  if (isSolo(f)) {
    const tip = `You: ${tierName(you)}. ${f.match.mode === "full" ? "The ascension" : tierName(goal)} wins.`;
    return (
      <span class="race race--alone" data-tip={tip} aria-label={tip} role="img">
        <Sigil tier={you} size={18} next={mineRun ? { tier: mineRun.target_tier, progress: mineRun.progress_ticks / Math.max(1, mineRun.required_ticks) } : null} />
      </span>
    );
  }
  const them = f.rival?.model.tier ?? 1;
  const mine = f.training;
  const theirs = f.rival?.training ?? null;
  const theirKnown = !!theirs && theirs.progress_ticks !== null && theirs.required_ticks !== null;
  const table = isTable(f);
  const lead = table ? playerOf(f, f.rival?.id) : null;
  const more = table ? Math.max(0, standing(f).length - (lead ? 1 : 0)) : 0;
  const tip = `You: ${tierName(you)}. ${f.rival?.name ?? "Rival"}: ${tierName(them)}${table ? ", the closest to winning" : ""}. ${tierName(goal)} wins.${
    more ? ` ${more} more on the table.` : ""
  }`;
  return (
    <span class={`race${lead ? ` pl-${asSlot(lead.colour)}` : ""}`} data-tip={tip} aria-label={tip} role="img">
      {lead ? <Mark slot={asSlot(lead.colour)} size={8} /> : null}
      <Sigil tier={you} size={18} next={mine ? { tier: mine.target_tier, progress: mine.progress_ticks / Math.max(1, mine.required_ticks) } : null} />
      <Sigil
        tier={them}
        size={18}
        side="rival"
        next={theirs ? { tier: theirs.target_tier, progress: theirKnown ? theirs.progress_ticks! / Math.max(1, theirs.required_ticks!) : null } : null}
      />
    </span>
  );
}
