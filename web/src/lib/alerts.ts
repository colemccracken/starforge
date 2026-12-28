import type { Announcement } from "../game/game";
import type { Body, Frame, Transit } from "../sim/contract";
import { fmtEta } from "./format";
import { isMatch } from "./mode";
import { playerOf, pressingOrder } from "./players";
import { aboutTime, battleOutlook, hasForces, isRelief, manifest, roleIn } from "./war";

interface Alert {
  text: string;
  body?: number | null;
  urgent: boolean;
}

/**
 * One current event above the map. Incoming and training plates already show
 * their own events. Ascensions and salvos have dedicated countdowns.
 */
export function matchAlert(f: Frame, plate: Pick<Announcement, "kind" | "transit" | "body" | "battle" | "player"> | null = null): Alert | null {
  if (!isMatch(f.match.mode) || f.match.outcome) return null;
  const name = (id: number | null) => playerOf(f, id)?.name ?? f.rival?.name ?? "The rival";
  const incoming = plate?.kind === "incoming" ? plate : null;

  let soonest: { transit: Transit; target: Body } | null = null;
  for (const t of f.transits) {
    if (t.owner !== "rival" || t.id === incoming?.transit || (t.kind !== "raid" && t.kind !== "fleet" && t.kind !== "assault")) continue;
    if (soonest && t.arrive_tick >= soonest.transit.arrive_tick) continue;
    const target = f.bodies.find((b) => b.id === t.destination);
    if (target?.owner === "you") soonest = { transit: t, target };
  }
  if (soonest) {
    const { transit, target } = soonest;
    const eta = fmtEta(Math.max(0, transit.arrive_tick - f.tick));
    const withUnits = transit.forces && hasForces(transit.forces) ? ` with ${manifest(transit.forces)}` : "";
    return { text: `${name(transit.owner_id)}’s ${transit.kind} reaches ${target.name} in ${eta}${withUnits}.`, body: target.id, urgent: true };
  }

  let siege: Alert | null = null;
  for (const b of f.bodies) {
    const c = b.contest;
    if (!c) continue;
    if (c.stage === "orbit_battle" || c.stage === "surface_battle") {
      if (incoming?.battle && incoming.body === b.id) continue;
      const e = c.engagement;
      const role = roleIn(c, b, f.you);
      if (!e || role === "observer") continue;
      const outlook = battleOutlook(e, role, isRelief(c, b), { attacker: name(e.attacker.id), defender: name(e.defender.id) });
      const time = Number.isFinite(outlook.ticks) ? ` ${aboutTime(outlook.ticks)}` : "";
      return { text: `Battle at ${b.name}. ${outlook.text}${time}.`, body: b.id, urgent: role === "defender" || !outlook.win };
    }
    if (c.attacker !== "you" && b.owner !== "you") continue;
    const who = c.attacker === "you" ? "you" : name(c.attacker_id);
    const state = c.stage === "hold" ? "occupied" : "blockaded";
    const left = c.remaining_ticks === null ? "" : ` ${fmtEta(c.remaining_ticks)} until capture.`;
    const event = { text: `${b.name} is ${state} by ${who}.${left}`, body: b.id, urgent: b.owner === "you" };
    if (event.urgent) return event;
    siege ??= event;
  }

  const cut = f.bodies.find((b) => b.owner === "you" && b.relay?.status === "cut" && !b.contest);
  if (cut) {
    const left = cut.relay?.restore_ticks;
    const duration = left == null ? "" : ` for ${fmtEta(left)}`;
    const stalled = f.training?.stalled && f.training.kind === "training" ? " Training has stalled." : "";
    return { text: `${cut.name}’s relay is cut${duration}.${stalled}`, body: cut.id, urgent: true };
  }

  const rivals = pressingOrder(f).filter((p) => !p.defeated);
  for (const r of rivals.length ? rivals : f.rival ? [f.rival] : []) {
    const run = r.training;
    if (run?.kind !== "training" || run.target_tier < f.match.winning_tier) continue;
    if (plate?.kind === "training" && r.id === (plate.player ?? f.rival?.id)) continue;
    const left = run.required_ticks !== null && run.progress_ticks !== null ? fmtEta(Math.max(0, run.required_ticks - run.progress_ticks)) : null;
    const state = run.stalled ? " Training has stalled." : left ? ` ${left} left.` : "";
    return { text: `${r.name} wins on reaching ${run.target_name}.${state}`, body: r.home, urgent: true };
  }
  if (f.training?.stalled && f.training.kind === "training") {
    return { text: `Training has stalled. ${f.training.interruption ?? "Throughput fell short."}`, urgent: true };
  }
  return siege;
}
