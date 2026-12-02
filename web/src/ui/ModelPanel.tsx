import type { Frame } from "../sim/contract";
import type { Game } from "../game/game";
import { fmtDuration, fmtEta, fmtInt, fmtPercent } from "../lib/format";
import { TIER_LINE, tierName } from "../lib/text";
import { largestPreviewRail, type ActionPreview } from "../lib/previewMath";
import { currentPreview } from "./preview";
import { CouplingGauge } from "./CouplingGauge";
import { Glyph } from "./Glyph";
import { Label, Ring, Term } from "./bits";

const MAX_TIER = 4;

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

  return (
    <section class="panel model" aria-labelledby="model-title">
      <header class="panel__head">
        <Label>
          Sovereign model · <Term k="tier">tier</Term> {f.model.tier} of {MAX_TIER}
        </Label>
        <div class="model__title">
          <h2 id="model-title" class="model__tier">{f.model.tier_name}</h2>
          <TierRings tier={f.model.tier} training={!!training} />
        </div>
      </header>
      {f.match.mode === "skirmish" ? <RacePath game={game} f={f} /> : null}
      <CouplingGauge
        compute={compute}
        largestRail={largestPreviewRail(f)}
        preview={preview}
        need={need}
        needLabel={need !== null && target ? `${target} ${fmtInt(need)}` : null}
        stalled={!!training?.stalled}
      />
      <TrainingSection game={game} frame={f} preview={preview} />
    </section>
  );
}

function TierRings({ tier, training }: { tier: number; training: boolean }) {
  const items = [];
  for (let i = 1; i <= MAX_TIER; i++) {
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
  if (training) return <TrainingRun game={game} frame={frame} />;
  if (!opt) {
    return (
      <div class="training training--done">
        <Label>Training</Label>
        <p class="muted small">
          {frame.match.outcome
            ? "The match is decided."
            : frame.model.tier >= MAX_TIER
              ? "The model is at its final tier."
              : "No further training run is offered yet."}
        </p>
      </div>
    );
  }
  const freeOk = opt.available_throughput >= opt.required_throughput;
  const worldsOk = opt.owned_worlds >= opt.required_worlds;
  return (
    <div class={`training${opt.enabled ? " training--ready" : ""}`} id="training-card">
      <div class="training__head">
        <Label>
          Next <Term k="training">training run</Term>
        </Label>
        <span class="training__dur">
          <Glyph name="clock" size={12} /> {fmtDuration(opt.required_ticks)}
        </span>
      </div>
      <div class="training__target">
        <span class="training__name" data-tip={TIER_LINE[opt.target_tier] ?? undefined}>
          {opt.target_name}
        </span>
        {frame.match.mode === "skirmish" ? <RunStakes frame={frame} target={opt.target_tier} /> : null}
      </div>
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
      </ul>
      <button
        class="btn btn--commit btn--block"
        disabled={!opt.enabled}
        onClick={() => game.command({ type: "start_training" })}
      >
        <Glyph name="throughput" size={15} />
        Begin training · commit {fmtInt(opt.required_throughput)}
      </button>
      {!opt.enabled && opt.blockers.length > 0 ? (
        <ul class="reason reason--list">
          {opt.blockers.map((b, i) => (
            <li key={i}>{b}</li>
          ))}
        </ul>
      ) : opt.enabled ? (
        <p class="reason reason--ok">
          Reserves {fmtInt(opt.required_throughput)} throughput until it completes. Keep it there or progress freezes.
        </p>
      ) : null}
      {!opt.enabled && compute.limiter !== "balanced" && opt.owned_worlds >= opt.required_worlds ? (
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
  const cut = frame.bodies.find((b) => b.intel === "owned" && b.relay?.status === "cut") ?? null;
  return (
    <div class={`training training--run${run.stalled ? " training--stalled" : ""}`} aria-live="polite">
      <div class="run">
        <Ring value={progress} size={78} stroke={3} tone={run.stalled ? "alert" : "throughput"}>
          <span class="run__pct num">{fmtPercent(progress)}</span>
        </Ring>
        <div class="run__text">
          <Label>{run.stalled ? "Training stalled" : "Training"}</Label>
          <div class="training__name">
            {run.target_name}
            {frame.match.mode === "skirmish" ? <RunStakes frame={frame} target={run.target_tier} /> : null}
          </div>
          {run.stalled ? (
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
      {run.stalled && cut ? (
        <p class="hint">
          <strong class="t-alert">{cut.name}</strong>&rsquo;s relay is cut, so its compute is out of the pool
          {cut.relay?.restore_ticks != null ? <> for <span class="num">{fmtEta(cut.relay.restore_ticks)}</span></> : null}. Raise
          throughput elsewhere, or wait for it.
        </p>
      ) : run.stalled ? (
        <p class="hint">
          Restore <strong class={`t-${frame.compute.limiter === "capacity" ? "capacity" : "energy"}`}>{frame.compute.limiter === "capacity" ? "capacity" : "energy"}</strong>: repair or build on any connected world.
        </p>
      ) : null}
    </div>
  );
}

/** What this run means in the match: it wins, or it is one step on the way. */
function RunStakes({ frame, target }: { frame: Frame; target: number }) {
  const goal = frame.match.winning_tier;
  if (target >= goal) return <span class="stakes stakes--wins">wins the match</span>;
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
 */
function RacePath({ game, f }: { game: Game; f: Frame }) {
  const goal = Math.max(2, f.match.winning_tier);
  const span = goal - 1;
  const t = game.clock.value;
  const run = f.training;
  const frac = run && !run.stalled ? Math.max(0, Math.min(1, t - f.tick)) : 0;
  const you = Math.min(span, f.model.tier - 1 + (run ? Math.min(1, (run.progress_ticks + frac) / Math.max(1, run.required_ticks)) : 0));
  const r = f.rival;
  const rr = r?.training ?? null;
  const known = !!rr && rr.progress_ticks !== null && rr.required_ticks !== null;
  const rivalBase = (r?.model.tier ?? 1) - 1;
  const them = Math.min(span, rivalBase + (known ? rr!.progress_ticks! / Math.max(1, rr!.required_ticks!) : 0));
  const pct = (x: number) => `${(x / span) * 100}%`;
  const stations = [];
  for (let i = 1; i <= goal; i++) {
    const cls = `path__station${i === goal ? " path__station--goal" : ""}`;
    stations.push(
      <span key={i} class={cls} style={{ left: pct(i - 1) }}>
        <i />
        <span class="path__name">{tierName(i)}</span>
      </span>,
    );
  }
  const tip = `To win: ${tierName(goal)}. You: ${f.model.tier_name}${run ? `, training for ${run.target_name}` : ""}. ${r?.name ?? "Rival"}: ${r?.model.tier_name ?? "unknown"}${rr ? `, training for ${rr.target_name}${known ? "" : " (progress unknown)"}` : ""}.`;
  return (
    <div class="path" data-tip={tip} role="img" aria-label={tip}>
      <div class="path__head">
        <span class="label">Path to win</span>
        <span class="path__legend">
          <span class="path__key path__key--you">you</span>
          <span class="path__key path__key--rival">{r?.name ?? "rival"}</span>
        </span>
      </div>
      <div class="path__track">
        <i class="path__line" />
        <i class="path__run path__run--you" style={{ width: pct(you) }} />
        <i class="path__run path__run--rival" style={{ width: pct(them) }} />
        {rr && !known ? (
          <i class="path__run path__run--unknown" style={{ left: pct(rivalBase), width: pct(Math.min(1, span - rivalBase)) }} />
        ) : null}
        {stations}
        <i class="path__dot path__dot--you" style={{ left: pct(you) }} />
        <i class="path__dot path__dot--rival" style={{ left: pct(them) }} />
      </div>
    </div>
  );
}
