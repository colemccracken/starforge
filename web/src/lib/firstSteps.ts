/**
 * The first minutes of a game, taught as the opening taught them: survey a
 * world, claim worlds until the first training run can start, raise
 * throughput, start the run, see it through to Analytical. The opening's
 * frames carry this thread (`frame.opening`); a game's do not, so it is read
 * from the frame here by the engine's own rule for the opening's steps
 * (starforge-core, `update_training_priority`), with the worlds and
 * throughput the run needs taken from the frame's training option rather
 * than the opening's numbers. Pure.
 *
 * Null where the frame carries the opening's own thread, once the game is
 * decided, and once the model has passed its first tier: from Analytical on,
 * the advisor's ordinary observations and the tier beat take over.
 */
import type { Frame, Opening, OpeningStep } from "../sim/contract";

export const FIRST_STEPS: readonly OpeningStep[] = ["survey_a_world", "claim_a_world", "raise_throughput", "start_training", "complete_training"];

/**
 * Whether the mind (agents and research) has anything in it yet. A game's
 * frames list every agent role and research track from the first tick, each
 * locked with the sim's reason ("Reach Analytical to deploy agents."). Until
 * one can be deployed or started, or something already runs, the gauge keeps
 * its plain split and the mind stays shut. Past the first tier it stays open,
 * so a run of short materials never folds it away again.
 */
export function mindAwake(f: Pick<Frame, "agents" | "research" | "model">): boolean {
  if (!f.agents.length && !f.research) return false;
  if (f.model.tier >= 2) return true;
  return f.agents.some((a) => a.active || a.deploy.enabled) || !!f.research?.projects.length || !!f.research?.tracks.some((t) => t.next?.enabled);
}

export function firstSteps(f: Frame): Opening | null {
  if (f.opening || f.match.outcome || f.model.tier >= 2) return null;
  const opt = f.training_option;
  const worlds = !!opt && opt.owned_worlds >= opt.required_worlds;
  const enough = !!opt && opt.available_throughput >= opt.required_throughput;
  // the home world is known from the start; any other the player has surveyed or holds counts
  const surveyed = f.bodies.filter((b) => b.intel !== "obscured").length > 1;
  const at = f.training ? 4 : worlds && enough ? 3 : worlds ? 2 : surveyed ? 1 : 0;
  return { current: FIRST_STEPS[at] ?? null, completed: FIRST_STEPS.slice(0, at), finished: false };
}
