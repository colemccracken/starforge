/**
 * The skirmish's one quiet line, where the opening has its guidance thread.
 * Left: the race, your tiers against the rival's toward the winning tier.
 * Right: what wins, or at most one concrete observation from the frame
 * (lib/advisor.ts picks it and keeps it still). It never repeats itself
 * every tick: advice is said, then rests.
 */
import type { ComponentChildren } from "preact";
import type { Game } from "../game/game";
import type { Frame, InfraKind } from "../sim/contract";
import { Advisor as Picker, type Observation } from "../lib/advisor";
import { INFRA_NAME, KIND_NAME, MATERIAL_LONG, fmtDuration, fmtEta, fmtInt } from "../lib/format";
import { tierName } from "../lib/text";
import { Glyph } from "./Glyph";
import { Term } from "./bits";
import { isMatch } from "../lib/mode";
import { Sigil } from "./Sigil";
import type { Counter } from "../lib/ascension";

const picker = new Picker();
const HIDE_RUN: ReadonlySet<Observation["kind"]> = new Set(["rival_run"]);
const NONE: ReadonlySet<Observation["kind"]> = new Set();
let session: { seed: number; tick: number } | null = null;

interface Line {
  text: ComponentChildren;
  tone?: "alert" | "rival";
  action?: { label: string; run: () => void };
}

const CRAFT: Record<string, string> = {
  survey: "probe",
  claim: "colony package",
  pacify: "force",
  raid: "raid",
  assault: "assault force",
};

function lineFor(game: Game, f: Frame, o: Observation): Line {
  // countdowns step with the sim, from the frame's own tick
  const t = f.tick;
  const show = (id: number, label: string, infra?: InfraKind) => ({
    label,
    run: () => game.focus(id, infra === undefined ? {} : { infra }),
  });
  const rival = f.rival?.name ?? "The rival";
  switch (o.kind) {
    case "inbound": {
      const eta = fmtEta(o.transit.arrive_tick - t);
      const what = CRAFT[o.transit.kind] ?? o.transit.kind;
      const defence = o.target.garrison;
      return {
        tone: "alert",
        text: (
          <>
            {rival}&rsquo;s {what} reaches <strong>{o.target.name}</strong> in <span class="num">{eta}</span>.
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
            .{o.stalled ? (f.training?.kind === "ascension" ? " The ascension is interrupted." : " Training has stalled.") : null}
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
            {rival} is training for <strong>{o.targetName}</strong>
            {o.wins ? ", which wins the match" : null}
            {o.stalled ? (
              <>: stalled.</>
            ) : left ? (
              <>
                : <span class="num">{left}</span> left.
              </>
            ) : (
              <>. Its progress is unknown{home ? ` until you survey ${home.name}` : ""}.</>
            )}
          </>
        ),
        action: home ? show(home.id, `Show ${home.name}`) : undefined,
      };
    }
    case "stalled":
      return {
        tone: "alert",
        text: (
          <>
            {f.training?.kind === "ascension" ? "The ascension has" : "Training has"} stalled: throughput fell short. Raise{" "}
            <strong class={`t-${o.side}`}>{o.side}</strong> and it resumes.
          </>
        ),
        action: o.focus ? show(o.focus.body.id, "Show", o.focus.infra) : undefined,
      };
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
    case "scarce": {
      const kind = o.source ? KIND_NAME[o.source.kind].toLowerCase() : null;
      return {
        text: o.source ? (
          <>
            No {MATERIAL_LONG[o.material].toLowerCase()} coming in. <strong>{o.source.name}</strong>, {article(kind!)} {kind}, is
            the nearest source nobody holds.
          </>
        ) : (
          <>No {MATERIAL_LONG[o.material].toLowerCase()} coming in, and no unheld world of the kind that yields it.</>
        ),
        action: o.source ? show(o.source.id, `Show ${o.source.name}`) : undefined,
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

function article(word: string): string {
  return /^[aeiou]/i.test(word) ? "an" : "a";
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** What wins, when there is nothing more pressing to say. */
function objective(f: Frame): ComponentChildren {
  const goal = tierName(f.match.winning_tier);
  const home = f.rival?.home != null ? f.bodies.find((b) => b.id === f.rival!.home) ?? null : null;
  const take = home ? <strong>{home.name}</strong> : "the rival's homeworld";
  if (f.match.mode === "full") {
    return (
      <>
        First to complete the <Term k="ascension">ascension</Term> wins, or take {take}.
      </>
    );
  }
  return (
    <>
      First to <strong>{goal}</strong> wins, or take {take}.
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
  const o = picker.pick(f, f.tick, plate?.side === "rival" && plate.kind === "training" ? HIDE_RUN : NONE);
  const line = o ? lineFor(game, f, o) : null;
  return (
    <div
      class={`guide advisor${line?.tone ? ` guide--${line.tone === "rival" ? "rival" : "alert"}` : ""}`}
      role="status"
      aria-live="polite"
    >
      <Race f={f} />
      <p class="guide__text" key={o?.key ?? "objective"}>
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

/** Both sides' tier sigils, side by side; a run's strokes fill as it progresses. */
function Race({ f }: { f: Frame }) {
  const goal = f.match.winning_tier;
  const you = f.model.tier;
  const them = f.rival?.model.tier ?? 1;
  const mine = f.training;
  const theirs = f.rival?.training ?? null;
  const theirKnown = !!theirs && theirs.progress_ticks !== null && theirs.required_ticks !== null;
  const tip = `You: ${tierName(you)}. ${f.rival?.name ?? "Rival"}: ${tierName(them)}. ${tierName(goal)} wins.`;
  return (
    <span class="race" data-tip={tip} aria-label={tip} role="img">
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
