/**
 * The guidance thread: one quiet line, driven by frame.opening, saying what
 * to do next and why. It replaces a tutorial and disappears once the opening
 * is done.
 */
import type { ComponentChildren } from "preact";
import type { Game } from "../game/game";
import type { Frame, OpeningStep } from "../sim/contract";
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

interface Line {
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

function lineFor(game: Game, f: Frame): Line | null {
  if (!f.opening) return null;
  const step = f.opening.current;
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
      if (!target) {
        const next = bestSurveyTarget(f);
        return {
          text: <>No surveyed world can be claimed yet. Survey another.</>,
          action: next ? { label: `Show ${next.name}`, run: () => game.focus(next.id) } : undefined,
        };
      }
      return {
        text: (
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
      const side = sideToRaise(f);
      const proj = computeProject(f);
      const target = raiseTarget(f, side);
      const balanced = f.compute.limiter === "balanced";
      const need = opt ? opt.required_throughput : 0;
      const have = opt ? opt.available_throughput : f.compute.free;
      if (proj) {
        return {
          text: (
            <>
              {INFRA_NAME[proj.infra]} work on <strong>{proj.body.name}</strong>: <span class="num">{fmtEta(proj.remaining)}</span>.{" "}
              {balanced ? (
                <>Energy and capacity are level; both must rise.</>
              ) : (
                <>
                  <Term k="throughput">Throughput</Term> is still held by <Side side={side} />.
                </>
              )}
            </>
          ),
          action: target ? { label: "Show", run: () => game.focus(target.body.id, { infra: target.infra }) } : undefined,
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
      return {
        tone: "ready",
        text: (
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

export function Guidance({ game }: { game: Game }) {
  const f = game.frame.value;
  if (!f) return null;
  const line = lineFor(game, f);
  const opening = f.opening;
  if (!line || !opening) return null;
  const current = opening.current;
  return (
    <div class={`guide${line.tone ? ` guide--${line.tone}` : ""}`} role="status" aria-live="polite">
      <ol class="guide__steps" aria-label="Opening progress">
        {STEPS.map((s) => {
          const done = opening.completed.includes(s);
          const now = s === current;
          return (
            <li key={s} class={done ? "done" : now ? "now" : ""} data-tip={`${STEP_NAME[s]}${done ? ": done" : now ? ": now" : ""}`}>
              <span class="sr-only">{STEP_NAME[s]}</span>
            </li>
          );
        })}
      </ol>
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
