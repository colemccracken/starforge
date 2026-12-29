import type { Frame, Player, TierStep } from "../sim/contract";
import { asSlot, isSolo, isTable, playerOf, standing } from "../lib/players";
import { Mark } from "./Mark";
import type { Game } from "../game/game";
import { fmtDuration, fmtEta, fmtInt, fmtPercent } from "../lib/format";
import { isMatch } from "../lib/mode";
import { treeLink } from "../lib/treeRoute";
import { TIER_LINE, tierName } from "../lib/text";
import { costBlocked, findMindAction, largestPreviewRail, payment, type ActionPreview } from "../lib/previewMath";
import { currentPreview } from "./preview";
import { CouplingGauge } from "./CouplingGauge";
import { Glyph } from "./Glyph";
import { HoldConfirm, PreviewButton } from "./PreviewButton";
import { Sigil } from "./Sigil";
import { Cost, Label, Ring, Term } from "./bits";

export function ModelPanel({ game }: { game: Game }) {
  const f = game.frame.value;
  if (!f) return null;
  const { compute, training, training_option: opt } = f;
  const need = training
    ? compute.upkeep + training.required_throughput
    : opt
      ? compute.throughput - opt.available_throughput + opt.required_throughput
      : null;
  const preview = currentPreview(f);
  const target = training?.target_name ?? opt?.target_name ?? null;
  const match = isMatch(f.match.mode);
  const grants = match ? f.model.benefits.join(" ") : "";
  // the last tier, as the engine states it (the opening's is Analytical)
  const top = f.match.winning_tier;
  const t = game.clock.value;
  const runProgress = training
    ? Math.min(1, (training.progress_ticks + (training.stalled ? 0 : Math.max(0, Math.min(1, t - f.tick)))) / Math.max(1, training.required_ticks))
    : null;

  return (
    <section class={`panel model${match ? " model--match" : ""}`} aria-labelledby="model-title">
      <header class="panel__head">
        <div class="model__heading">
          <Label><span class="model__prefix">Model · </span><Term k="tier">tier</Term> {f.model.tier} of {top}</Label>
          {game.rules.value && (
            <a class="tree-link" {...treeLink(game, f.research ? "research" : "upgrades")}>
              <Glyph name="research" size={13} /> Tech tree
            </a>
          )}
        </div>
        <div class="model__title">
          {match ? (
            <Sigil
              tier={f.model.tier}
              size={30}
              next={training ? { tier: training.target_tier, progress: runProgress } : null}
              class="model__sigil"
              title={`${f.model.tier_name} sigil`}
            />
          ) : null}
          <h2 id="model-title" class="model__tier"
            tabIndex={grants ? 0 : undefined}
            data-tip={grants || undefined}
            data-tip-title={`${f.model.tier_name} grants`}
            aria-description={grants || undefined}>
            {f.model.tier_name}
          </h2>
          {match ? null : <TierRings tier={f.model.tier} top={top} training={!!training} />}
        </div>
        {grants ? (
          <p class="model__grants" data-tip={grants} data-tip-title={`${f.model.tier_name} grants`}>
            {grants}
          </p>
        ) : null}
      </header>
      {match ? <RacePath game={game} f={f} /> : null}
      <CouplingGauge
        frame={f}
        largestRail={largestPreviewRail(f)}
        preview={preview}
        need={need}
        needLabel={need !== null && target ? `${target} ${fmtInt(need)}` : null}
        onOpen={(tab) => game.openMind(tab, true)}
      />
      <TrainingSection game={game} frame={f} preview={preview} />
    </section>
  );
}

function TierRings({ tier, top, training }: { tier: number; top: number; training: boolean }) {
  const items = [];
  for (let i = 1; i <= top; i++) {
    const cls = i <= tier ? "on" : i === tier + 1 && training ? "next" : "";
    items.push(<i key={i} class={cls} />);
  }
  return (
    <span class="tier-rings" aria-hidden="true">
      {items}
    </span>
  );
}

function TrainingSection({ game, frame, preview }: { game: Game; frame: Frame; preview: ActionPreview | null }) {
  const { training, training_option: opt, compute } = frame;
  const match = isMatch(frame.match.mode);
  if (training) return <TrainingRun game={game} frame={frame} />;
  if (!opt) {
    return (
      <div class="training training--done">
        <Label>Training</Label>
        <p class="muted small">
          {frame.match.outcome
            ? isSolo(frame)
              ? "The game is won."
              : "The match is decided."
            : frame.model.tier >= frame.match.winning_tier
              ? "The model is at its final tier."
              : "No further training run is offered yet."}
        </p>
      </div>
    );
  }
  const ascension = opt.kind === "ascension";
  const freeOk = opt.available_throughput >= opt.required_throughput;
  const worldsOk = opt.owned_worlds >= opt.required_worlds;
  const action = findMindAction(frame, "train", "next");
  const paid = payment(frame.stockpiles, frame.income, opt.cost);
  const costOk = paid.wait === 0;
  const site = opt.site !== null ? frame.bodies.find((b) => b.id === opt.site) ?? null : null;
  const adds = frame.model.next_benefits;
  const label = ascension ? (
    <>
      Begin <Term k="ascension">ascension</Term>
    </>
  ) : (
    <>
      Next <Term k="training">training run</Term>
    </>
  );
  return (
    <div class={`training${opt.enabled ? " training--ready" : ""}${ascension ? " training--ascension" : ""}`} id="training-card">
      <div class="training__head">
        <Label>{label}</Label>
        <span class="training__dur">
          <Glyph name="clock" size={12} /> {fmtDuration(opt.required_ticks)}
        </span>
      </div>
      <div class="training__target">
        <span class="training__line">
          {match ? <Sigil tier={opt.target_tier} size={20} class="training__sigil" /> : null}
          <span class="training__name"
            data-tip={match ? adds.join(" ") : TIER_LINE[opt.target_tier] ?? undefined}
            data-tip-title={match ? `What ${opt.target_name} adds` : undefined}
            tabIndex={match && adds.length ? 0 : undefined}
            aria-description={match && adds.length ? adds.join(" ") : undefined}>
            {opt.target_name}
          </span>
        </span>
        {match ? <RunStakes frame={frame} target={opt.target_tier} /> : null}
      </div>
      {match && adds.length ? (
        <ul class="adds" aria-label={`What ${opt.target_name} adds`}>
          {adds.map((a, i) => (
            <li key={i}>{a}</li>
          ))}
        </ul>
      ) : null}
      {ascension ? (
        <p class="training__site">
          <Glyph name="ascension_complex" size={13} />
          {site ? (
            <span>
              Channels through{" "}
              <button class="linkish" onClick={() => game.focus(site.id, { infra: "ascension_complex" })}>
                {site.name}
              </button>
              . Its site becomes public when it begins.
            </span>
          ) : (
            <span class="muted">No ascension complex is connected yet.</span>
          )}
        </p>
      ) : null}
      <ul class="reqs">
        <li class={freeOk ? "ok" : ""}>
          <Glyph name={freeOk ? "check" : "throughput"} size={13} />
          <span>
            <Term k="free">Free throughput</Term>
          </span>
          <span class="num">
            {fmtInt(opt.available_throughput)}
            {preview?.change.throughput ? <span class="req-ghost req-ghost--throughput"> → {fmtInt(preview.compute.free)}</span> : null}
            {" / "}{fmtInt(opt.required_throughput)}
          </span>
        </li>
        <li class={worldsOk ? "ok" : ""}>
          <Glyph name={worldsOk ? "check" : "relay"} size={13} />
          <span>
            Connected <Term k="relay">worlds</Term>
          </span>
          <span class="num">
            {fmtInt(opt.owned_worlds)}
            {preview?.worlds ? <span class="req-ghost req-ghost--worlds"> → {fmtInt(preview.worlds.after)}</span> : null}
            {" / "}{fmtInt(opt.required_worlds)}
          </span>
        </li>
        {match ? (
          <li class={`reqs__cost${costOk ? " ok" : ""}`}>
            <Glyph name={costOk ? "check" : "common"} size={13} />
            <span>
              <span class={costOk ? "" : "sr-only"}>Setup</span>
              {paid.wait === null ? <span class="action-wait">No income</span>
                : paid.wait > 0 ? <span class="action-wait num">In {fmtEta(paid.wait)}</span> : null}
            </span>
            <span class="reqs__price">
              <Cost cost={opt.cost} have={frame.stockpiles} />
            </span>
          </li>
        ) : null}
      </ul>
      {action ? (
        <PreviewButton
          frame={frame}
          action={action}
          class="btn btn--commit btn--block"
          hold={ascension}
          onGo={() => game.command({ type: "start_training" })}
        >
          <Glyph name="throughput" size={15} />
          {ascension ? "Begin ascension" : "Begin training"} · reserve {fmtInt(opt.required_throughput)}
        </PreviewButton>
      ) : null}
      {!opt.enabled && opt.blockers.length > 0 ? (
        <ul class="reason reason--list" id={action ? `action-preview-mind-next-train-reason` : undefined}>
          {opt.blockers.map((b, i) => (
            <li key={i}>
              {b}
              {costBlocked({ enabled: false, reason: b }) && paid.wait ? <span class="action-wait num"> · in {fmtDuration(paid.wait)}</span> : null}
            </li>
          ))}
        </ul>
      ) : opt.enabled ? (
        <p class="reason reason--ok">
          {ascension
            ? `Reserves ${fmtInt(opt.required_throughput)} throughput until it completes. It stops while the site is cut or throughput is short, and ends if the site is taken.`
            : `Reserves ${fmtInt(opt.required_throughput)} throughput until it completes. Keep it there or progress freezes.`}
        </p>
      ) : null}
      {!opt.enabled && compute.limiter !== "balanced" && opt.owned_worlds >= opt.required_worlds && !freeOk ? (
        <p class="hint">
          Throughput is held by <strong class={`t-${compute.limiter}`}>{compute.limiter}</strong>. Raise it first.
        </p>
      ) : null}
    </div>
  );
}

function TrainingRun({ game, frame }: { game: Game; frame: Frame }) {
  const run = frame.training!;
  const t = game.clock.value;
  const frac = run.stalled ? 0 : Math.max(0, Math.min(1, t - frame.tick));
  const progress = Math.min(run.required_ticks, run.progress_ticks + frac) / Math.max(1, run.required_ticks);
  const remaining = run.required_ticks - run.progress_ticks - frac;
  const need = frame.compute.upkeep + run.required_throughput;
  const match = isMatch(frame.match.mode);
  const ascension = run.kind === "ascension";
  const site = run.site !== null ? frame.bodies.find((b) => b.id === run.site) ?? null : null;
  const siteCut = site?.relay?.status === "cut";
  // held: it keeps its reservation but cannot progress (its site or worlds), not a throughput shortfall
  const held = run.stalled && frame.compute.training >= run.required_throughput;
  const cut = frame.bodies.find((b) => b.intel === "owned" && b.relay?.status === "cut") ?? null;
  const word = ascension ? (run.stalled ? "Ascension interrupted" : "Ascension") : run.stalled ? "Training stalled" : "Training";
  return (
    <div class={`training training--run${run.stalled ? " training--stalled" : ""}${ascension ? " training--ascension" : ""}`} aria-live="polite">
      <div class="run">
        <Ring value={progress} size={78} stroke={3} tone={run.stalled ? "alert" : "throughput"}>
          <span class="run__pct num">{fmtPercent(progress)}</span>
        </Ring>
        <div class="run__text">
          <Label>{word}</Label>
          <div class="training__name">
            {ascension && site ? `On ${site.name}` : run.target_name}
            {match ? <RunStakes frame={frame} target={run.target_tier} /> : null}
          </div>
          {run.stalled && ascension && siteCut && site ? (
            <p class="reason reason--alert">
              {site.name}&rsquo;s relay is cut. Progress is frozen until it reconnects
              {site.relay?.restore_ticks != null ? <> in <span class="num">{fmtEta(site.relay.restore_ticks)}</span></> : null}.
            </p>
          ) : run.stalled && held ? (
            <p class="reason reason--alert">Its reservation holds, but it cannot progress. Progress is frozen.</p>
          ) : run.stalled ? (
            <p class="reason reason--alert">
              Throughput {fmtInt(frame.compute.throughput)} of {fmtInt(need)} needed. Progress is frozen until it recovers.
            </p>
          ) : (
            <p class="run__meta">
              <span class="num">{fmtEta(remaining)}</span> remaining · reserving{" "}
              <span class="num t-throughput">{fmtInt(run.required_throughput)}</span>
            </p>
          )}
        </div>
      </div>
      {run.stalled && !held && cut ? (
        <p class="hint">
          <strong class="t-alert">{cut.name}</strong>&rsquo;s relay is cut, so its compute is out of the pool
          {cut.relay?.restore_ticks != null ? <> for <span class="num">{fmtEta(cut.relay.restore_ticks)}</span></> : null}. Raise
          throughput elsewhere, or wait for it.
        </p>
      ) : run.stalled && !held ? (
        <p class="hint">
          Restore <strong class={`t-${frame.compute.limiter === "capacity" ? "capacity" : "energy"}`}>{frame.compute.limiter === "capacity" ? "capacity" : "energy"}</strong>: repair or build on any connected world.
        </p>
      ) : null}
      {match && !frame.match.outcome ? (
        <div class="run__abandon">
          <HoldConfirm
            id="abandon-run"
            class="btn btn--quiet btn--small btn--danger"
            note="Progress is lost and its materials are not refunded."
            onGo={() => game.command({ type: "cancel_training" })}
          >
            {ascension ? "Abandon ascension" : "Abandon run"}
          </HoldConfirm>
          <span class="run__abandon-note">Progress is lost; materials are not refunded.</span>
        </div>
      ) : null}
    </div>
  );
}

/** What this run means in the match: it wins, or it is one step on the way. */
function RunStakes({ frame, target }: { frame: Frame; target: number }) {
  const goal = frame.match.winning_tier;
  if (target >= goal) return <span class="stakes stakes--wins">{isSolo(frame) ? "wins the game" : "wins the match"}</span>;
  const left = goal - target;
  return (
    <span class="stakes">
      then {tierName(target + 1)}
      {left > 1 ? ` and ${left - 1} more` : ""}
    </span>
  );
}

/**
 * The race on one line: tier stations from the first to the winning one,
 * you above the line in brass, the rival below in its colour. Positions
 * come from the frame: tiers reached, plus a run's progress where known.
 * Alone (an empty table) it is your path only: no one below the line, no
 * legend, nothing to compare.
 *
 * At a table the line below belongs to the opponent closest to winning
 * (`frame.rival`, the one the top bar follows): its run bar and its mark, in
 * its colour. Every other opponent still standing is a small mark at its own
 * position, without a bar, so the race stays one line however many play;
 * the legend names the leader and counts the rest.
 */
function RacePath({ game, f }: { game: Game; f: Frame }) {
  const goal = Math.max(2, f.match.winning_tier);
  const span = goal - 1;
  const t = game.clock.value;
  const run = f.training;
  const frac = run && !run.stalled ? Math.max(0, Math.min(1, t - f.tick)) : 0;
  const you = Math.min(span, f.model.tier - 1 + (run ? Math.min(1, (run.progress_ticks + frac) / Math.max(1, run.required_ticks)) : 0));
  const alone = isSolo(f);
  const r = alone ? null : f.rival;
  const table = isTable(f);
  const lead = table ? playerOf(f, r?.id) : null;
  const leadSlot = lead ? asSlot(lead.colour) : null;
  const pl = leadSlot !== null ? ` pl-${leadSlot}` : "";
  const rest = table ? standing(f).filter((p) => p.id !== lead?.id) : [];
  const rr = r?.training ?? null;
  const known = !!rr && rr.progress_ticks !== null && rr.required_ticks !== null;
  const rivalBase = (r?.model.tier ?? 1) - 1;
  const them = Math.min(span, rivalBase + (known ? rr!.progress_ticks! / Math.max(1, rr!.required_ticks!) : 0));
  const pct = (x: number) => `${(x / span) * 100}%`;
  // a long path (the full match) marks its stations with tier sigils, naming only the goal
  const long = goal > 3;
  const full = f.match.mode === "full";
  const stations = [];
  for (let i = 1; i <= goal; i++) {
    const cls = `path__station${i === goal ? " path__station--goal" : ""}${i <= f.model.tier ? " is-reached" : ""}`;
    const step = f.path.find((p) => p.tier === i);
    stations.push(
      <span key={i} class={cls} style={{ left: pct(i - 1) }} data-tip={step ? stepLine(step) : tierName(i)}>
        <i />
        {long ? <Sigil tier={i} size={13} side={i <= f.model.tier ? "you" : "plain"} class="path__sigil" /> : null}
        {!long || i === goal ? <span class="path__name">{full && i === goal ? "Ascension" : tierName(i)}</span> : null}
      </span>,
    );
  }
  // the step after the next run: the panel already shows the next one in full
  const later = f.path.filter((p) => p.tier > f.model.tier + 1);
  const yours = `To win: ${tierName(goal)}. You: ${f.model.tier_name}${run ? `, training for ${run.target_name}` : ""}.`;
  const tip = alone
    ? yours
    : `${yours} ${r?.name ?? "Rival"}${table ? " (closest to winning)" : ""}: ${r?.model.tier_name ?? "unknown"}${rr ? `, training for ${rr.target_name}${known ? "" : " (progress unknown)"}` : ""}.${rest.map((p) => ` ${raceLine(p)}`).join("")}`;
  const posOf = (p: Player) => {
    const t = p.training;
    const k = !!t && t.progress_ticks !== null && t.required_ticks !== null;
    return Math.min(span, p.model.tier - 1 + (k ? t!.progress_ticks! / Math.max(1, t!.required_ticks!) : 0));
  };
  return (
    <div class={`path${long ? " path--long" : ""}`} data-tip={tip} role="img" aria-label={tip}>
      <div class="path__head">
        <span class="label">Path to win</span>
        {alone ? null : table ? (
          <span class="path__legend">
            <span class="path__key path__key--you">you</span>
            {lead && leadSlot !== null ? (
              <span class={`path__key path__key--lead${pl}`}>
                <Mark slot={leadSlot} size={8} /> {lead.name}
              </span>
            ) : null}
            {rest.length ? (
              <span class="path__key path__key--rest" data-tip={rest.map(raceLine).join(" ")}>
                {rest.map((p) => (
                  <Mark key={p.id} slot={asSlot(p.colour)} size={7} />
                ))}{" "}
                +{rest.length}
              </span>
            ) : null}
          </span>
        ) : (
          <span class="path__legend">
            <span class="path__key path__key--you">you</span>
            <span class="path__key path__key--rival">{r?.name ?? "rival"}</span>
          </span>
        )}
      </div>
      <div class="path__track">
        <i class="path__line" />
        <i class="path__run path__run--you" style={{ width: pct(you) }} />
        {r ? <i class={`path__run path__run--rival${pl}`} style={{ width: pct(them) }} /> : null}
        {r && rr && !known ? (
          <i class={`path__run path__run--unknown${pl}`} style={{ left: pct(rivalBase), width: pct(Math.min(1, span - rivalBase)) }} />
        ) : null}
        {stations}
        <i class="path__dot path__dot--you" style={{ left: pct(you) }} />
        {rest.map((p) => (
          <span key={p.id} class={`path__mark path__mark--rest pl-${asSlot(p.colour)}`} style={{ left: pct(posOf(p)) }} aria-hidden="true">
            <Mark slot={asSlot(p.colour)} size={7} />
          </span>
        ))}
        {r && table && leadSlot !== null ? (
          <span class={`path__mark path__mark--lead${pl}`} style={{ left: pct(them) }} aria-hidden="true">
            <Mark slot={leadSlot} size={9} />
          </span>
        ) : r ? (
          <i class="path__dot path__dot--rival" style={{ left: pct(them) }} />
        ) : null}
      </div>
      <p class="path__ahead">
        {later[0] && <>
          Then <span class="path__ahead-name">{later[0].kind === "ascension" ? "the ascension" : later[0].name}</span>:{" "}
          <span class="num">{fmtInt(later[0].required_throughput)}</span> for <span class="num">{fmtDuration(later[0].required_ticks)}</span>
          {later[0].required_worlds > 0 ? (
            <>
              , <span class="num">{later[0].required_worlds}</span> worlds
            </>
          ) : null}
          {later.length > 1 ? <span class="muted"> · {later.length - 1} more after</span> : null}
        </>}
      </p>
    </div>
  );
}

/** Another opponent's place in the race, for the legend's tooltip. */
function raceLine(p: Player): string {
  const t = p.training;
  const known = !!t && t.progress_ticks !== null && t.required_ticks !== null;
  return `${p.name}: ${p.model.name}${t ? `, training for ${t.target_name}${known ? "" : " (progress unknown)"}` : ""}.`;
}

/** One step ahead, in full, for its station's tooltip. */
function stepLine(p: TierStep): string {
  const parts = [`${p.kind === "ascension" ? "Ascension" : p.name}: ${fmtInt(p.required_throughput)} throughput for ${fmtDuration(p.required_ticks)}`];
  if (p.required_worlds > 0) parts.push(`${p.required_worlds} worlds`);
  const cost = (["common", "volatiles", "rare"] as const).filter((m) => p.cost[m] > 0).map((m) => `${fmtInt(p.cost[m])} ${m}`);
  if (cost.length) parts.push(`costs ${cost.join(", ")}`);
  return `${parts.join("; ")}.${p.requirements.length ? ` ${p.requirements.join(" ")}` : ""}`;
}
