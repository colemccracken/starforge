import { describe, expect, it } from "vitest";
import type { MatchInfo, SeatInfo } from "../sim/remote/protocol";
import { firstOpenSeat, heldSeat, humansSeated, lobbySeats, lobbyView, openSeats } from "./lobby";

function seat(n: number, over: Partial<SeatInfo> = {}): SeatInfo {
  return { seat: n, kind: "human", personality: null, name: null, claimed: false, connected: false, host: false, ...over };
}

const LOBBY: MatchInfo = {
  protocol: 1,
  mode: "skirmish",
  seed: 42,
  state: "lobby",
  speed: 1,
  tick: 0,
  code_required: false,
  seats: [
    seat(1, { name: "Ada", claimed: true, connected: true, host: true }),
    seat(2, { name: "Grace", claimed: true, connected: false }),
    seat(3),
    seat(4, { kind: "bot", personality: "standard", claimed: true }),
  ],
};

describe("lobby: who sits where", () => {
  it("colours the table from where you sit: you 0, the others 1 to 3 in seat order", () => {
    const rows = lobbySeats(LOBBY, 2);
    expect(rows.map((r) => [r.seat, r.slot, r.you])).toEqual([
      [1, 1, false],
      [2, 0, true],
      [3, 2, false],
      [4, 3, false],
    ]);
  });

  it("before you join, the seat joining would give you is yours-to-be", () => {
    const rows = lobbySeats(LOBBY, null);
    expect(rows.find((r) => r.you)?.seat).toBe(3);
    expect(rows.find((r) => r.seat === 3)?.slot).toBe(0);
  });

  it("says who is here, who has gone quiet, which seats are open, and that start makes them bots", () => {
    const rows = lobbySeats(LOBBY, 1);
    expect(rows.map((r) => r.presence)).toEqual(["here", "away", "open", "bot"]);
    expect(rows.map((r) => r.name)).toEqual(["Ada", "Grace", null, "Sovereign 4"]);
    expect(rows.map((r) => r.becomesBot)).toEqual([false, false, true, false]);
    expect(rows[0]!.host).toBe(true);
    expect(openSeats(LOBBY)).toBe(1);
    expect(humansSeated(LOBBY)).toBe(2);
    expect(firstOpenSeat(LOBBY)?.seat).toBe(3);
  });

  it("with no seat of yours and none to take (full, finished), colours by seat order", () => {
    const full: MatchInfo = { ...LOBBY, state: "running", seats: LOBBY.seats.map((s) => (s.seat === 3 ? { ...s, kind: "bot" as const, personality: "standard" as const, claimed: true } : s)) };
    expect(lobbySeats(full, null).map((r) => r.slot)).toEqual([0, 1, 2, 3]);
    expect(lobbySeats(full, null).some((r) => r.you)).toBe(false);
    expect(openSeats(full)).toBe(0);
  });
});

describe("lobby: a seat this browser held before", () => {
  const grace = { seat: 2, name: "Grace", token: "t2", host: false };
  const ada = { seat: 1, name: "Ada", token: "t1", host: true };
  it("is offered only while the table still shows it under the same name (a restart is a fresh lobby)", () => {
    expect(heldSeat(LOBBY, [grace])).toBe(grace);
    expect(heldSeat(LOBBY, [{ ...grace, name: "Lin" }])).toBeNull();
    expect(heldSeat(LOBBY, [{ ...grace, seat: 3 }])).toBeNull();
    expect(heldSeat(LOBBY, [{ ...grace, seat: 4 }])).toBeNull();
    expect(heldSeat(null, [grace])).toBeNull();
    expect(heldSeat(LOBBY, [])).toBeNull();
  });

  it("prefers a seat that has gone quiet over one that is here (that one is playing in another tab)", () => {
    // Ada is here, Grace away: offer Grace even though Ada was taken last
    expect(heldSeat(LOBBY, [ada, grace])).toBe(grace);
    const bothHere = { ...LOBBY, seats: LOBBY.seats.map((s) => (s.seat === 2 ? { ...s, connected: true } : s)) };
    expect(heldSeat(bothHere, [ada, grace])).toBe(ada);
  });
});

describe("lobby: what to offer", () => {
  const ok = { reachable: true, attaching: false };
  it("a free seat: join (with the code when the host set one)", () => {
    expect(lobbyView(LOBBY, null, ok)).toEqual({ kind: "join", code: false });
    expect(lobbyView({ ...LOBBY, code_required: true }, null, ok)).toEqual({ kind: "join", code: true });
  });

  it("seated: the host starts, everyone else waits for the host by name", () => {
    expect(lobbyView(LOBBY, { seat: 1, host: true }, ok)).toEqual({ kind: "host", open: 1 });
    expect(lobbyView(LOBBY, { seat: 2, host: false }, ok)).toEqual({ kind: "waiting", host: "Ada" });
    expect(lobbyView({ ...LOBBY, state: "running" }, { seat: 2, host: false }, ok)).toEqual({ kind: "entering" });
  });

  it("the honest ends: full (waiting or under way), finished, nothing answering, re-attaching", () => {
    const taken = { ...LOBBY, seats: LOBBY.seats.map((s) => (s.seat === 3 ? { ...s, name: "Lin", claimed: true } : s)) };
    expect(lobbyView(taken, null, ok)).toEqual({ kind: "full", running: false });
    expect(lobbyView({ ...taken, state: "running" }, null, ok)).toEqual({ kind: "full", running: true });
    expect(lobbyView({ ...LOBBY, state: "finished" }, null, ok)).toEqual({ kind: "finished" });
    expect(lobbyView(null, null, { reachable: false, attaching: false })).toEqual({ kind: "unreachable" });
    expect(lobbyView(LOBBY, null, { reachable: false, attaching: false })).toEqual({ kind: "unreachable" });
    expect(lobbyView(LOBBY, null, { reachable: true, attaching: true })).toEqual({ kind: "attaching" });
  });
});
