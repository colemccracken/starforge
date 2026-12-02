/**
 * The guidance thread: one quiet line saying what to do next and why, through
 * the first minutes (survey, claim, raise throughput, start training, see it
 * through). It replaces a tutorial and goes once the model is Analytical.
 * A game's advisor speaks these lines from `firstSteps(frame)`; a save under
 * the opening's earlier rules drives them from `frame.opening`.
 */
import type { ComponentChildren } from "preact";
import type { Game } from "../game/game";
import type { Frame, Opening, OpeningStep } from "../sim/contract";
import { INFRA_NAME, fmtEta, fmtInt, fmtPercent } from "../lib/format";
import { bestClaimTarget, bestSurveyTarget, computeProject, raiseTarget, sideToRaise, transitOf } from "../lib/guide";
import { Glyph } from "./Glyph";
import { Term } from "./bits";

const STEPS: OpeningStep[] = ["survey_a_world", "claim_a_world", "raise_throughput", "start_training", "complete_training"];
const STEP_NAME: Record<OpeningStep, string> = {
  survey_a_world: "Survey a world",
  claim_a_world: "Claim a world",
  raise_throughput: "Raise throughput",
  start_training: "Start training",
  complete_training: "Complete training",
};

export interface StepLine {
  text: ComponentChildren;
  tone?: "alert" | "ready";
  action?: { label: string; run: () => void };
}

function pulseTraining(): void {
  const el = document.getElementById("training-card");
  if (!el) return;
  el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  el.classList.remove("is-pulsing");
  void el.offsetWidth;
  el.classList.add("is-pulsing");
}

function Side({ side }: { side: "energy" | "capacity" }) {
  return <strong class={`t-${side}`}>{side}</strong>;
}

/** Keep pointing at the same body while it stays a good answer, so the line does not flicker as orbits move. */
const sticky: { survey: number | null; claim: number | null } = { survey: null, claim: null };

/** The line for the step the player is on. */
export function stepLine(game: Game, f: Frame, step: OpeningStep | null): StepLine | null {
  const t = game.clock.peek();
  switch (step) {
    case null:
      return null;
    case "survey_a_world": {
      const tr = transitOf(f, "survey");
      if (tr) {
        const dest = f.bodies.find((b) => b.id === tr.destination);
        return {
          text: (
            <>
              Probe en route to <strong>{dest?.name}</strong>. Its traits are revealed on arrival, in{" "}
              <span class="num">{fmtEta(tr.arrive_tick - t)}</span>.
            </>
          ),
          action: dest ? { label: "Follow", run: () => game.focus(dest.id) } : undefined,
        };
      }
      const target = bestSurveyTarget(f, sticky.survey);
      sticky.survey = target?.id ?? null;
      return {
        text: (
          <>
            Survey a neighbour. Every other world is <Term k="obscured">obscured</Term>: you know its orbit and class, nothing
            more. Send a probe.
          </>
        ),
        action: target ? { label: `Show ${target.name}`, run: () => game.focus(target.id) } : undefined,
      };
    }
    case "claim_a_world": {
      const tr = transitOf(f, "claim");
      if (tr) {
        const dest = f.bodies.find((b) => b.id === tr.destination);
        return {
          text: (
            <>
              Colony package en route to <strong>{dest?.name}</strong>, <span class="num">{fmtEta(tr.arrive_tick - t)}</span>. When
              it lands, a <Term k="relay">relay</Term> link joins it to your empire.
            </>
          ),
          action: dest ? { label: "Follow", run: () => game.focus(dest.id) } : undefined,
        };
      }
      const target = bestClaimTarget(f, sticky.claim);
      sticky.claim = target?.id ?? null;
      const opt = f.training_option;
      // a run that needs more than one claim (a game's first needs three worlds): say how many, every time
      const left = opt ? opt.required_worlds - opt.owned_worlds : 0;
      const count =
        opt && opt.required_worlds > 2 ? (
          <>
            {" "}
            Training needs <span class="num">{opt.required_worlds}</span> <Term k="relay">relay</Term>-connected worlds; you have{" "}
            <span class="num">{opt.owned_worlds}</span>.
          </>
        ) : null;
      if (!target) {
        // a probe already out answers "survey another": follow it rather than send the player elsewhere
        const probe = transitOf(f, "survey");
        if (probe) {
          const dest = f.bodies.find((b) => b.id === probe.destination);
          return {
            text: (
              <>
                Probe en route to <strong>{dest?.name}</strong>, <span class="num">{fmtEta(probe.arrive_tick - t)}</span>. When its
                traits are in, see whether it can be claimed.{count}
              </>
            ),
            action: dest ? { label: "Follow", run: () => game.focus(dest.id) } : undefined,
          };
        }
        const next = bestSurveyTarget(f, sticky.survey);
        sticky.survey = next?.id ?? null;
        return {
          text: <>No surveyed world can be claimed yet. Survey another.{count}</>,
          action: next ? { label: `Show ${next.name}`, run: () => game.focus(next.id) } : undefined,
        };
      }
      return {
        text: count ? (
          <>
            {left > 1 ? "Claim worlds." : "Claim one more world."} <strong>{target.name}</strong> is surveyed: a colony package brings it into
            your empire.{count}
          </>
        ) : (
          <>
            Claim a world. <strong>{target.name}</strong> is surveyed: a colony package brings it into your{" "}
            <Term k="relay">relay network</Term>.
          </>
        ),
        action: { label: `Show ${target.name}`, run: () => game.focus(target.id) },
      };
    }
    case "raise_throughput": {
      const opt = f.training_option;
      const proj = computeProject(f);
      // level, with one side already being raised: the other is what to raise next; otherwise the limiter, wherever it can rise
      const working = proj ? (proj.infra === "energy_producer" ? "energy" : "capacity") : null;
      const limiter = f.compute.limiter;
      const side = working && limiter === "balanced" ? (working === "energy" ? "capacity" : "energy") : sideToRaise(f);
      const target = raiseTarget(f, side);
      const balanced = f.compute.limiter === "balanced";
      const need = opt ? opt.required_throughput : 0;
      const have = opt ? opt.available_throughput : f.compute.free;
      if (proj) {
        return {
          text: (
            <>
              {INFRA_NAME[proj.infra]} work on <strong>{proj.body.name}</strong>: <span class="num">{fmtEta(proj.remaining)}</span>.{" "}
              {limiter === "balanced" ? (
                <>Energy and capacity are level; both must rise.</>
              ) : (
                <>
                  <Term k="throughput">Throughput</Term> is still held by <Side side={limiter} />.
                </>
              )}
            </>
          ),
          action: target
            ? { label: `${target.body.name} ${INFRA_NAME[target.infra].toLowerCase()}`, run: () => game.focus(target.body.id, { infra: target.infra }) }
            : undefined,
        };
      }
      return {
        text: (
          <>
            Training needs <span class="num">{fmtInt(need)}</span> free <Term k="throughput">throughput</Term>; you have{" "}
            <span class="num">{fmtInt(have)}</span>. Throughput is the lesser of energy and capacity, so{" "}
            {balanced ? (
              <>raise both.</>
            ) : (
              <>
                raise <Side side={side} />.
              </>
            )}
          </>
        ),
        action: target
          ? { label: `${target.body.name} ${INFRA_NAME[target.infra].toLowerCase()}`, run: () => game.focus(target.body.id, { infra: target.infra }) }
          : undefined,
      };
    }
    case "start_training": {
      const opt = f.training_option;
      // throughput and worlds are there; the sim may still hold the run for something else (its cost)
      const held = opt && !opt.enabled ? opt.blockers : [];
      return {
        tone: held.length ? undefined : "ready",
        text: held.length ? (
          <>
            Throughput is ready for <strong>{opt?.target_name ?? "the next tier"}</strong>, but the run waits: {lower(held.join("; "))}
          </>
        ) : (
          <>
            Throughput is ready. Begin the <strong>{opt?.target_name ?? "next"}</strong> training run; it reserves{" "}
            <span class="num">{fmtInt(opt?.required_throughput ?? 0)}</span> for its whole length.
          </>
        ),
        action: { label: "Show", run: pulseTraining },
      };
    }
    case "complete_training": {
      const run = f.training;
      if (!run) return { text: <>Training is finishing.</> };
      const need = f.compute.upkeep + run.required_throughput;
      if (run.stalled) {
        const side = sideToRaise(f);
        const target = raiseTarget(f, side);
        return {
          tone: "alert",
          text: (
            <>
              Training stalled: throughput <span class="num">{fmtInt(f.compute.throughput)}</span> of{" "}
              <span class="num">{fmtInt(need)}</span>. Restore <Side side={side} /> and it resumes by itself.
            </>
          ),
          action: target ? { label: "Show", run: () => game.focus(target.body.id, { infra: target.infra }) } : undefined,
        };
      }
      const frac = (run.progress_ticks + Math.max(0, Math.min(1, t - f.tick))) / Math.max(1, run.required_ticks);
      return {
        text: (
          <>
            Training toward <strong>{run.target_name}</strong>: <span class="num">{fmtPercent(frac)}</span>. Keep throughput at{" "}
            <span class="num">{fmtInt(need)}</span> or more until it completes.
          </>
        ),
      };
    }
  }
}

function lower(s: string): string {
  const t = s.charAt(0).toLowerCase() + s.slice(1);
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

/** The five first steps as dots: done, now, to come. */
export function StepDots({ progress }: { progress: Opening }) {
  const current = progress.current;
  return (
    <ol class="guide__steps" aria-label="First steps">
      {STEPS.map((s) => {
        const done = progress.completed.includes(s);
        const now = s === current;
        return (
          <li key={s} class={done ? "done" : now ? "now" : ""} data-tip={`${STEP_NAME[s]}${done ? ": done" : now ? ": now" : ""}`}>
            <span class="sr-only">
              {STEP_NAME[s]}
              {done ? ": done" : now ? ": now" : ""}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** The thread on its own, for a save kept under the opening's earlier rules (its frames carry `opening`). */
export function Guidance({ game }: { game: Game }) {
  const f = game.frame.value;
  if (!f) return null;
  const opening = f.opening;
  const line = opening ? stepLine(game, f, opening.current) : null;
  if (!line || !opening) return null;
  return (
    <div class={`guide${line.tone ? ` guide--${line.tone}` : ""}`} role="status" aria-live="polite">
      <StepDots progress={opening} />
      <p class="guide__text">{line.text}</p>
      {line.action ? (
        <button class="btn btn--quiet btn--small guide__go" onClick={line.action.run}>
          {line.action.label}
          <Glyph name="arrow" size={12} />
        </button>
      ) : null}
    </div>
  );
}
