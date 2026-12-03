/** Dev-only tools for the mock sim: presets, stepping, materials. */
import { useEffect, useState } from "preact/hooks";
import { gameRules, type Game } from "../game/game";
import type { MatchMode } from "../sim/contract";
import { MockSim } from "../sim/mock/mock";
import { PRESETS, applyPreset, type PresetResult } from "../sim/mock/presets";
import { HOSTED_PRESETS } from "../sim/remote/presets";
import { MOCK_HOST_ORIGIN } from "../sim/remote/remote";

/** Put the game into a preset's state: play (with whatever it opens), or the start screen. */
export function adoptPreset(game: Game, res: PresetResult): void {
  game.adoptCurrent(res.select, { showEndCard: res.showEndCard, announce: res.announce, mind: res.mind });
  if (res.composer) game.openComposer(res.composer);
  if (res.strike) game.openStrike(res.strike);
  if (res.relocation) {
    const tick = game.frame.peek()?.tick ?? 0;
    game.rememberRelocation({ body: res.relocation.body, from: tick - res.relocation.done, ticks: res.relocation.ticks });
  }
  if (res.table) game.table.value = true;
  if (res.exchange) game.openExchange(res.exchange);
  if (res.start) {
    game.chooseMode(res.start);
    if (res.rivals && res.start !== "opening") game.setRivals(res.rivals);
    game.phase.value = "start";
  }
  // what the next ticks bring (a salvo landing) arrives as it would in play
  if (res.after) game.stepNow(res.after);
  if (res.pause) game.setSpeed(0);
}

const RULES: readonly MatchMode[] = ["full", "skirmish", "opening"];

/**
 * Dev escape: which rules the next new game starts with. The game is "full";
 * the opening and the skirmish are fixtures for testing and for making saves
 * under the earlier rules. The choice goes into the address (`?mode=`), so a
 * reload keeps it and a plain address is the game again.
 */
export function setDevRules(game: Game, mode: MatchMode): void {
  game.chooseMode(mode);
  const url = new URL(location.href);
  if (mode === gameRules(game.modes.peek())) url.searchParams.delete("mode");
  else url.searchParams.set("mode", mode);
  history.replaceState(null, "", url);
}

function DevRules({ game }: { game: Game }) {
  const on = game.mode.value;
  const can = game.modes.value;
  return (
    <div>
      <div class="dev__group label">rules for a new game · dev only</div>
      <div class="dev__grid">
        {RULES.map((m) => (
          <button
            key={m}
            class={`dev__btn${m === on ? " is-on" : ""}`}
            disabled={!can.includes(m)}
            aria-pressed={m === on}
            onClick={() => setDevRules(game, m)}
            title={m === "full" ? "The game" : `Fixture: ${m} rules (also ?mode=${m})`}
          >
            {m === "full" ? "the game" : m}
          </button>
        ))}
      </div>
    </div>
  );
}

export function DevPanel({ game, note }: { game: Game; note: string | null }) {
  const [open, setOpen] = useState(false);
  const mock = game.sim instanceof MockSim ? game.sim : null;
  // a real hosted match has no dev tools (nothing here would be honest there); the hosted mock keeps its presets
  const hostedMock = game.hosted?.origin === MOCK_HOST_ORIGIN;
  const local = game.sim.capabilities.ownsClock;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "`") setOpen((o) => !o);
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

  const run = (name: string) => {
    // a hosted preset needs the hosted client, and leaving one needs the mock: both start the page again
    if (name.startsWith("hs-") || !mock) {
      const url = new URL(location.href);
      url.searchParams.set("state", name);
      url.searchParams.delete("host");
      location.assign(url);
      return;
    }
    adoptPreset(game, applyPreset(mock, name));
    const url = new URL(location.href);
    url.searchParams.set("state", name);
    history.replaceState(null, "", url);
  };

  if (game.hosted && !hostedMock) return null;

  return (
    <>
      {mock || hostedMock ? (
        <button class="dev-marker" onClick={() => setOpen(!open)} data-tip={note ?? "Mock simulation. Press ` for dev tools."}>
          {hostedMock ? "hosted mock" : "mock sim"}
        </button>
      ) : null}
      {open ? (
        <div class="dev" role="dialog" aria-label="Developer tools">
          <div class="dev__head">
            <span class="label">Dev · {mock ? "mock" : hostedMock ? "hosted mock" : "wasm"}</span>
            <button class="icon-btn" onClick={() => setOpen(false)} aria-label="Close dev tools">
              ×
            </button>
          </div>
          {note ? <p class="dev__note">{note}</p> : null}
          {mock || hostedMock
            ? (["opening", "skirmish", "mind", "war", "full", "escalation", "friction", "table", "solo"] as const).map((group) => (
                <div key={group}>
                  <div class="dev__group label">{group}</div>
                  <div class="dev__grid">
                    {PRESETS.filter((p) => p.group === group).map((p) => (
                      <button key={p.name} class="dev__btn" onClick={() => run(p.name)} title={p.note}>
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
              ))
            : null}
          {mock || hostedMock ? (
            <div>
              <div class="dev__group label">hosted</div>
              <div class="dev__grid">
                {HOSTED_PRESETS.map((p) => (
                  <button key={p.name} class="dev__btn" onClick={() => run(p.name)} title={p.note}>
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {game.sim.capabilities.canStart ? <DevRules game={game} /> : null}
          {local ? (
          <div class="dev__row">
            <button
              class="dev__btn"
              onClick={() => game.stepNow(10)}
            >
              +10 ticks
            </button>
            <button
              class="dev__btn"
              onClick={() => game.stepNow(60)}
            >
              +60 ticks
            </button>
            {mock ? (
              <button
                class="dev__btn"
                onClick={() => {
                  mock.grant({ common: 500, volatiles: 200, rare: 50 });
                  game.refreshNow();
                }}
              >
                +materials
              </button>
            ) : null}
          </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
