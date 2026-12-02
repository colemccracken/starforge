/**
 * Hosted presets: the lobby and the remote states, played against MockHost
 * (a fake match server in the page) so they can be reviewed without one.
 * Open with `?state=hs-...`; the dev panel lists them under "hosted".
 *
 * Every preset is a skirmish of three or four seats. People: Ada (seat 1, the
 * host), Grace (seat 2), Lin (seat 3 where a third person plays).
 */
import { MockHost, type MockHostOptions } from "./mockHost";
import { MOCK_HOST_ORIGIN } from "./remote";
import type { SeatRecord } from "./seat";

export interface HostedPresetInfo {
  name: string;
  label: string;
  note: string;
}

export interface HostedPreset {
  host: MockHost;
  origin: typeof MOCK_HOST_ORIGIN;
  /** The seat this tab already holds (it re-attaches with the token), or null: not joined. */
  seat: SeatRecord | null;
}

export const HOSTED_CODE = "c0ffee42";
const SEED = 482913;

export const HOSTED_PRESETS: HostedPresetInfo[] = [
  { name: "hs-lobby-host", label: "lobby · host", note: "The lobby as Ada, the host (seat 1): Grace has joined at seat 2; seat 3 is open for a person; seat 4 is a standard bot." },
  { name: "hs-lobby-guest", label: "lobby · guest", note: "The lobby as Grace (seat 2): Ada is the host and connected; seat 3 is open; seat 4 is a standard bot." },
  { name: "hs-code", label: "join code", note: `Not joined; the match needs the join code (${HOSTED_CODE}). Ada is in already.` },
  { name: "hs-full", label: "full", note: "Not joined; the match is running and every human seat is taken (Ada and Grace)." },
  { name: "hs-paused", label: "paused", note: "As Grace, a guest, about three and a half minutes in; Ada has paused the clock." },
  { name: "hs-disconnected", label: "disconnected", note: "As Ada, the host, running: Grace's browser has stopped calling (she stays disconnected)." },
  { name: "hs-lost", label: "link lost", note: "As Ada, running: the server stops answering about 1.5 s after load, for 8 s, then answers again." },
  { name: "hs-defeated", label: "defeated", note: "As Grace, defeated (Ada holds the fallen capital); Ada and a bot play on, the match still running." },
  { name: "hs-result", label: "result", note: "As Grace, the match finished: Ada won, against Grace and a bot." },
];

const FOUR: MockHostOptions["seats"] = ["human", "human", "human", "standard"];
const THREE: MockHostOptions["seats"] = ["human", "human", "standard"];

/** A hosted preset by name (`now` is the host's wall clock, for tests). */
export function hostedPreset(name: string, now: () => number = Date.now): HostedPreset {
  const make = (seats: MockHostOptions["seats"], code: string | null = null) => new MockHost({ mode: "skirmish", seed: SEED, seats, code, now });
  const done = (host: MockHost, seat: SeatRecord | null): HostedPreset => ({ host, origin: MOCK_HOST_ORIGIN, seat });

  switch (name) {
    case "hs-lobby-host": {
      const host = make(FOUR);
      const seat = host.claim("Ada", { page: true });
      host.claim("Grace");
      return done(host, seat);
    }
    case "hs-lobby-guest": {
      const host = make(FOUR);
      host.claim("Ada");
      return done(host, host.claim("Grace", { page: true }));
    }
    case "hs-code": {
      const host = make(FOUR, HOSTED_CODE);
      host.claim("Ada");
      return done(host, null);
    }
    case "hs-full": {
      const host = make(THREE);
      host.claim("Ada");
      host.claim("Grace");
      host.start();
      host.advance(45);
      return done(host, null);
    }
    case "hs-paused": {
      const host = make(THREE);
      host.claim("Ada");
      const seat = host.claim("Grace", { page: true });
      host.start();
      host.advance(210);
      host.pause();
      return done(host, seat);
    }
    case "hs-disconnected": {
      const host = make(THREE);
      const seat = host.claim("Ada", { page: true });
      host.claim("Grace", { connected: false });
      host.start();
      host.advance(40);
      return done(host, seat);
    }
    case "hs-lost": {
      const host = make(THREE);
      const seat = host.claim("Ada", { page: true });
      host.claim("Grace");
      host.start();
      host.advance(40);
      host.offline(8000, 1500);
      return done(host, seat);
    }
    case "hs-defeated": {
      const host = make(THREE);
      host.claim("Ada");
      const seat = host.claim("Grace", { page: true });
      host.start();
      host.advance(60);
      host.defeatViewer(1);
      return done(host, seat);
    }
    case "hs-result": {
      const host = make(THREE);
      host.claim("Ada");
      const seat = host.claim("Grace", { page: true });
      host.start();
      host.advance(150);
      host.finishTable(1, "model");
      return done(host, seat);
    }
    default:
      throw new Error(`No hosted preset "${name}".`);
  }
}
