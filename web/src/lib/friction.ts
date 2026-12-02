/**
 * Reading friction from the frame: incidents, overdrive and worlds cut off
 * from the network that run on their own stock. Pure; the numbers and the
 * sentences are the sim's.
 */
import type { Body, Frame, Incident, IncidentResponse, Resources } from "../sim/contract";

/** The incident to show: the oldest open one (the sim allows one at a time per empire). */
export function openIncident(f: Pick<Frame, "incidents">): Incident | null {
  return f.incidents[0] ?? null;
}

/** Ticks left to answer, counted down smoothly between frames; never below nothing. */
export function incidentLeft(i: Incident, tick: number, clock: number): number {
  return Math.max(0, i.remaining_ticks - Math.max(0, clock - tick));
}

/** The answer the sim applies if the player does nothing. */
export function defaultResponse(i: Incident): IncidentResponse | null {
  return i.responses.find((r) => r.id === i.default_response) ?? null;
}

/** The answers in the order the card offers them: the ones that cost something first, the default last. */
export function responsesInOrder(i: Incident): IncidentResponse[] {
  return [...i.responses].sort((a, b) => Number(a.id === i.default_response) - Number(b.id === i.default_response));
}

/** Your worlds running overdriven. */
export function overdriven(f: Pick<Frame, "bodies">): Body[] {
  return f.bodies.filter((b) => b.owner === "you" && !!b.overdrive?.on);
}

/** Your worlds cut off from the network and running on their own stock. */
export function cutOff(f: Pick<Frame, "bodies">): Body[] {
  return f.bodies.filter((b) => b.owner === "you" && b.disconnected);
}

/**
 * Where a world's orders are paid from: its own stock while it is cut off
 * (and the sim says what that stock is), the empire's pool otherwise. The
 * income is the world's own extraction while cut off.
 */
export function purseFor(f: Pick<Frame, "bodies" | "stockpiles" | "income">, bodyId: number | null): { have: Resources; income: Resources; local: boolean } {
  const b = bodyId === null ? null : f.bodies.find((x) => x.id === bodyId) ?? null;
  if (b && b.owner === "you" && b.disconnected && b.local_stock) {
    return { have: b.local_stock, income: b.output?.income ?? { common: 0, volatiles: 0, rare: 0 }, local: true };
  }
  return { have: f.stockpiles, income: f.income, local: false };
}

/** Whether a stock covers a cost. */
export function covers(have: Resources, cost: Resources): boolean {
  return have.common >= cost.common && have.volatiles >= cost.volatiles && have.rare >= cost.rare;
}

/** Whether a local stock holds anything at all. */
export function anyStock(r: Resources | null): boolean {
  return !!r && r.common + r.volatiles + r.rare > 0;
}

/**
 * An installation the sim says an incident took offline: its description
 * then reads "The incident took this installation offline. Service returns
 * in N ticks." The UI shows that sentence; it does not count the ticks.
 */
export function isOutage(description: string | null | undefined): boolean {
  return !!description && /incident took this installation offline/i.test(description);
}
