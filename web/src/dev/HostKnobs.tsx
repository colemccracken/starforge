/**
 * The dev panel's knobs on the in-page host (dev builds only): the two dev
 * operations the engine's match table offers. A seat can be held connected or
 * disconnected, or left to its own polling; the link can go down for a while.
 * The clock, pause and speed are the host seat's ordinary controls in the page.
 */
import { useState } from "preact/hooks";
import type { PageHost } from "./pageHost";

const OUTAGE_MS = 8000;

export function HostKnobs({ host }: { host: PageHost }) {
  const [said, say] = useState<string | null>(null);
  const seats = (host.info()?.seats ?? []).filter((s) => s.kind === "human");
  const act = (fn: () => void, words: string) => {
    try {
      fn();
      say(words);
    } catch (err) {
      say(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <div>
      <div class="dev__group label">in-page host · the engine's table</div>
      {seats.map((s) => (
        <div key={s.seat} class="dev__row">
          <span class="dev__note">
            Seat {s.seat}
            {s.name ? ` · ${s.name}` : ""}
          </span>
          <button class="dev__btn" onClick={() => act(() => host.setConnected(s.seat, false), `Seat ${s.seat} held disconnected.`)}>
            disconnect
          </button>
          <button class="dev__btn" onClick={() => act(() => host.setConnected(s.seat, true), `Seat ${s.seat} held connected.`)}>
            connect
          </button>
          <button class="dev__btn" onClick={() => act(() => host.setConnected(s.seat, null), `Seat ${s.seat} back to its own polling.`)}>
            own polling
          </button>
        </div>
      ))}
      <div class="dev__row">
        <button class="dev__btn" onClick={() => act(() => host.outage(OUTAGE_MS), `The link is down for ${OUTAGE_MS / 1000} s.`)}>
          lose the link for {OUTAGE_MS / 1000} s
        </button>
      </div>
      {said ? <p class="dev__note">{said}</p> : null}
    </div>
  );
}
