/**
 * The hosted lobby, read from MatchInfo. Pure. Who sits where (human or bot,
 * named or open, here or away, host), the colour and mark each seat will wear
 * in the match, and what the page should offer now: a seat, a wait, the
 * start, or the honest reason there is nothing to offer.
 */
import type { MatchInfo, SeatInfo } from "../sim/remote/protocol";
import type { Personality } from "../sim/contract";
import type { Slot } from "./players";

export interface LobbySeat {
  seat: number;
  /** The colour slot this seat wears from where you sit: you 0, the others 1 to 3 in seat order. */
  slot: Slot;
  /** As the match will name it: a human's joined name, or "Sovereign N". Null for an open human seat. */
  name: string | null;
  kind: "human" | "bot";
  personality: Personality | null;
  host: boolean;
  /** Yours, or (before you join) the one joining would give you: the first open human seat. */
  you: boolean;
  /** here: a human whose browser calls; away: a human who has gone quiet; open: nobody yet; bot: the sim plays it. */
  presence: "here" | "away" | "open" | "bot";
  /** An open human seat while the table waits: starting gives it to a Standard bot. */
  becomesBot: boolean;
}

/** The first human seat nobody has claimed (what joining takes). */
export function firstOpenSeat(info: MatchInfo): SeatInfo | null {
  return info.seats.find((s) => s.kind === "human" && !s.claimed) ?? null;
}

export function lobbySeats(info: MatchInfo, mine: number | null): LobbySeat[] {
  const you = mine ?? (info.state === "lobby" ? firstOpenSeat(info)?.seat ?? null : null);
  const order = [...info.seats].sort((a, b) => a.seat - b.seat);
  const others = order.filter((s) => s.seat !== you);
  // as the match colours them: you 0, the others 1 to 3 in seat order; with no seat of yours, seat order from 0
  const slotOf = (s: SeatInfo): Slot =>
    (you === null ? Math.min(3, order.indexOf(s)) : s.seat === you ? 0 : Math.min(3, others.indexOf(s) + 1)) as Slot;
  return order.map((s) => {
    const open = s.kind === "human" && !s.claimed;
    return {
      seat: s.seat,
      slot: slotOf(s),
      name: s.kind === "bot" ? `Sovereign ${s.seat}` : s.name,
      kind: s.kind,
      personality: s.personality,
      host: s.host,
      you: s.seat === you,
      presence: s.kind === "bot" ? "bot" : open ? "open" : s.connected ? "here" : "away",
      becomesBot: open && info.state === "lobby",
    };
  });
}

/**
 * The seat this browser held at this address to offer back, from its records
 * (newest first): one the table still shows, a claimed human seat under the
 * same name, and of those one that has gone quiet before one that is here
 * (that player is likely playing from another tab). A restart is a fresh
 * lobby, so a record the table does not show is from an earlier match.
 */
export function heldSeat<R extends { seat: number; name: string }>(info: MatchInfo | null, recs: readonly R[]): R | null {
  if (!info) return null;
  const shown = recs.flatMap((rec) => {
    const s = info.seats.find((x) => x.seat === rec.seat);
    return s && s.kind === "human" && s.claimed && s.name === rec.name ? [{ rec, here: s.connected }] : [];
  });
  return (shown.find((x) => !x.here) ?? shown[0])?.rec ?? null;
}

/** Open human seats while the table waits: what Start hands to Standard bots. */
export function openSeats(info: MatchInfo): number {
  return info.state === "lobby" ? info.seats.filter((s) => s.kind === "human" && !s.claimed).length : 0;
}

/** Humans who have taken a seat. */
export function humansSeated(info: MatchInfo): number {
  return info.seats.filter((s) => s.kind === "human" && s.claimed).length;
}

export type LobbyView =
  /** No answer from the address yet (or any more). */
  | { kind: "unreachable" }
  /** Re-attaching with this tab's token. */
  | { kind: "attaching" }
  /** A seat is free: name (and code) and join; or rejoin a seat this browser held. */
  | { kind: "join"; code: boolean }
  /** Under way, or waiting, and every human seat is taken. */
  | { kind: "full"; running: boolean }
  /** Over: nothing to join until the host restarts the server. */
  | { kind: "finished" }
  /** Seated, waiting for the host to start. */
  | { kind: "waiting"; host: string | null }
  /** Seated as the host: start when ready. */
  | { kind: "host"; open: number }
  /** Seated, the match has begun; the page is about to show it. */
  | { kind: "entering" };

/** What the lobby offers now, from the info, this tab's seat and the link. */
export function lobbyView(info: MatchInfo | null, seat: { seat: number; host: boolean } | null, opts: { reachable: boolean; attaching: boolean }): LobbyView {
  if (opts.attaching) return { kind: "attaching" };
  if (!info) return opts.reachable ? { kind: "attaching" } : { kind: "unreachable" };
  if (seat) {
    if (info.state !== "lobby") return { kind: "entering" };
    const mine = info.seats.find((s) => s.seat === seat.seat);
    if (mine?.host ?? seat.host) return { kind: "host", open: openSeats(info) };
    return { kind: "waiting", host: info.seats.find((s) => s.host)?.name ?? null };
  }
  if (!opts.reachable) return { kind: "unreachable" };
  if (info.state === "finished") return { kind: "finished" };
  if (!firstOpenSeat(info)) return { kind: "full", running: info.state !== "lobby" };
  return { kind: "join", code: info.code_required };
}
