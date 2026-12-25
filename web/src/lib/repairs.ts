import type { Body, Frame, Infra } from "../sim/contract";

// An incident may take a healthy building offline temporarily. Only the
// engine's repair quote means there's lasting damage for a player to fix.
export function needsRepair(i: Infra): boolean {
  return !!i.repair && !i.project;
}

export function repairs(f: Pick<Frame, "bodies">): { body: Body; infra: Infra }[] {
  return f.bodies
    .filter((b) => b.intel === "owned" && !b.destroyed)
    .flatMap((body) => (body.infrastructure ?? []).filter(needsRepair).map((infra) => ({ body, infra })))
    .sort((a, b) => Number(b.infra.condition === "offline") - Number(a.infra.condition === "offline"));
}
