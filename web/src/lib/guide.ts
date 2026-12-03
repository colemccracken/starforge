/**
 * Pure helpers behind the guidance thread: which body or infrastructure row
 * the "Show me" action should point at. They only read the frame.
 */
import type { Body, Frame, InfraKind, Transit } from "../sim/contract";

/** The quickest obscured body to survey right now, preferring planets over moons and rocks, and never one known to be held. */
export function bestSurveyTarget(f: Frame, prefer: number | null = null): Body | null {
  if (prefer !== null) {
    const p = f.bodies.find((b) => b.id === prefer);
    if (p && p.intel === "obscured" && !p.owner && p.survey?.enabled) return p;
  }
  const rank = (b: Body) => (b.kind === "moon" || b.kind === "asteroid_cluster" ? 1 : 0);
  const cands = f.bodies.filter((b) => b.intel === "obscured" && !b.owner && b.survey);
  cands.sort((a, b) => {
    const ea = a.survey!.enabled ? 0 : 1;
    const eb = b.survey!.enabled ? 0 : 1;
    return ea - eb || rank(a) - rank(b) || a.survey!.ticks - b.survey!.ticks;
  });
  return cands[0] ?? null;
}

/** A surveyed world nobody holds that the player could claim, enabled first, then quickest. */
export function bestClaimTarget(f: Frame, prefer: number | null = null): Body | null {
  if (prefer !== null) {
    const p = f.bodies.find((b) => b.id === prefer);
    if (p && p.intel === "surveyed" && !p.owner && p.claim?.enabled) return p;
  }
  const cands = f.bodies.filter((b) => b.intel === "surveyed" && !b.owner && b.claim);
  cands.sort((a, b) => {
    const ea = a.claim!.enabled ? 0 : 1;
    const eb = b.claim!.enabled ? 0 : 1;
    return ea - eb || a.claim!.ticks - b.claim!.ticks;
  });
  return cands[0] ?? null;
}

/** The player's own craft of a kind in flight (a rival's probe is not yours to follow). */
export function transitOf(f: Frame, kind: Transit["kind"]): Transit | null {
  return f.transits.find((t) => t.kind === kind && t.owner !== "rival") ?? null;
}

const FAMILY_FOR: Record<"energy" | "capacity", InfraKind> = {
  energy: "energy_producer",
  capacity: "datacenter",
};

/**
 * Where to raise one side of the coupling: an owned, connected world with the
 * matching family, preferring one whose upgrade is enabled now, then one
 * already being worked on.
 */
export function raiseTarget(f: Frame, side: "energy" | "capacity"): { body: Body; infra: InfraKind } | null {
  const kind = FAMILY_FOR[side];
  let best: { body: Body; infra: InfraKind; score: number } | null = null;
  for (const b of f.bodies) {
    if (b.intel !== "owned" || !b.connected || !b.infrastructure) continue;
    const inf = b.infrastructure.find((i) => i.kind === kind);
    if (!inf) continue;
    let score = 0;
    if (inf.repair?.enabled) score = 5;
    else if (inf.upgrade?.enabled) score = 4;
    else if (inf.project) score = 3;
    else if (inf.repair || inf.upgrade) score = 2;
    else score = 1;
    if (b.traits && b.traits[side === "energy" ? "energy_potential" : "build_capacity"] === "high") score += 0.5;
    if (!best || score > best.score) best = { body: b, infra: kind, score };
  }
  return best ? { body: best.body, infra: best.infra } : null;
}

/** Any upgrade or repair under way on a compute family of yours. */
export function computeProject(f: Frame): { body: Body; infra: InfraKind; remaining: number } | null {
  for (const b of f.bodies) {
    if (b.intel !== "owned") continue;
    for (const i of b.infrastructure ?? []) {
      if (i.project && i.project.kind !== "recycle" && (i.kind === "energy_producer" || i.kind === "datacenter")) {
        return { body: b, infra: i.kind, remaining: i.project.remaining_ticks };
      }
    }
  }
  return null;
}

/** Which side to raise: the limiter, or whichever is further from the need when balanced. */
export function sideToRaise(f: Frame): "energy" | "capacity" {
  const c = f.compute;
  if (c.limiter === "energy" || c.limiter === "capacity") return c.limiter;
  return c.energy <= c.capacity ? "energy" : "capacity";
}
