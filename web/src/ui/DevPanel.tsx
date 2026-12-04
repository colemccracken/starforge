/**
 * Dev tools behind the backtick key: the rules for a new game and a few ticks
 * forward, and in a dev build the engine fixtures and the in-page host's
 * presets. Those lists are loaded only in a dev build, so a release has none
 * of their data.
 */
import type { FunctionComponent } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { Game } from "../game/game";
import type { PageHost } from "../dev/pageHost";
import { DEV_RULES, setDevRules } from "./devRules";

function DevRules({ game }: { game: Game }) {
  const on = game.mode.value;
  const can = game.modes.value;
  return (
    <div>
      <div class="dev__group label">rules for a new game · dev only</div>
      <div class="dev__grid">
        {DEV_RULES.map((m) => (
          <button
            key={m}
            class={`dev__btn${m === on ? " is-on" : ""}`}
            disabled={!can.includes(m)}
            aria-pressed={m === on}
            onClick={() => setDevRules(game, m)}
            title={m === "full" ? "The game" : `The ${m} rules for a test game (also ?mode=${m})`}
          >
            {m === "full" ? "the game" : m}
          </button>
        ))}
      </div>
    </div>
  );
}

type Lists = FunctionComponent<{ current: string | null }>;
type Knobs = FunctionComponent<{ host: PageHost }>;

export function DevPanel({ game, note, fixture: named = null, pageHost = null }: { game: Game; note: string | null; fixture?: string | null; pageHost?: PageHost | null }) {
  const [open, setOpen] = useState(false);
  const [Lists, setLists] = useState<Lists | null>(null);
  const [HostKnobs, setKnobs] = useState<Knobs | null>(null);
  // a real hosted match has no dev tools (nothing here would be honest there); a hosted fixture on the in-page host keeps them.
  // Both it and the fixtures are dev-build only: a release folds these to null and drops their words.
  const host = import.meta.env.DEV ? pageHost : null;
  const fixture = import.meta.env.DEV ? named : null;
  const local = game.sim.capabilities.ownsClock;
  const current = fixture ?? (host ? new URLSearchParams(location.search).get("state") : null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "`") setOpen((o) => !o);
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    if (!import.meta.env.DEV || !open || Lists) return;
    void import("../dev/DevFixtures").then((m) => setLists(() => m.DevFixtures));
    if (host) void import("../dev/HostKnobs").then((m) => setKnobs(() => m.HostKnobs));
  }, [open]);

  if (game.hosted && !host) return null;

  return (
    <>
      {fixture || host ? (
        <button class="dev-marker" onClick={() => setOpen(!open)} data-tip={note ?? "Press ` for dev tools."}>
          {host ? `hosted fixture · ${current ?? ""}` : `fixture · ${fixture}`}
        </button>
      ) : null}
      {open ? (
        <div class="dev" role="dialog" aria-label="Developer tools">
          <div class="dev__head">
            <span class="label">Dev · {host ? "in-page host" : fixture ? "fixture" : "engine"}</span>
            <button class="icon-btn" onClick={() => setOpen(false)} aria-label="Close dev tools">
              ×
            </button>
          </div>
          {note ? <p class="dev__note">{note}</p> : null}
          {host && HostKnobs ? <HostKnobs host={host} /> : null}
          {Lists ? <Lists current={current} /> : null}
          {game.sim.capabilities.canStart ? <DevRules game={game} /> : null}
          {local ? (
            <div class="dev__row">
              <button class="dev__btn" onClick={() => game.stepNow(10)}>
                +10 ticks
              </button>
              <button class="dev__btn" onClick={() => game.stepNow(60)}>
                +60 ticks
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
