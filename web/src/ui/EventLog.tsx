import type { Game } from "../game/game";
import type { GameEvent } from "../sim/contract";
import { fmtClock } from "../lib/format";
import { eventLine, eventTone } from "../lib/text";
import { agentOf, foldedLine, logEntries } from "../lib/log";
import { Glyph } from "./Glyph";
import { Label } from "./bits";

const SHOWN = 40;

/** Kinds whose actor is the side it happened to, not the side that did it. */
const ABOUT_RIVAL: ReadonlySet<string> = new Set(["capital_lost", "rival_collapse_started", "rival_collapse_averted"]);

/** Agents' short names in the log: the role, without the title. */
function shortName(name: string): string {
  return name.split(" ").slice(-1)[0] ?? name;
}

export function EventLog({ game }: { game: Game }) {
  const f = game.frame.value;
  const events = game.log.value;
  if (!f) return null;
  const entries = logEntries(events, f.bodies, SHOWN, game.firstSighting.value);
  return (
    <section class="panel log" aria-labelledby="log-title">
      <header class="panel__head panel__head--row">
        <Label>
          <span id="log-title">Log</span>
        </Label>
      </header>
      {entries.length === 0 ? (
        <p class="log__empty muted">Nothing yet. Events appear here, newest first.</p>
      ) : (
        <ol class="log__list" aria-live="polite">
          {entries.map((entry) => {
            const e: GameEvent = entry.event;
            const body = e.body;
            const theirs = e.actor === "rival";
            const line = eventLine(e, f.bodies, f);
            const folded = foldedLine(entry, line);
            const tone = eventTone(e, f.bodies);
            const by = theirs ? null : agentOf(e, f.agents);
            const content = (
              <>
                <span class="log__time num">{fmtClock(e.tick)}</span>
                <i class={`log__dot log__dot--${tone}`} aria-hidden="true" />
                <span class="log__text">
                  {theirs ? (
                    <span class="log__who" data-tip={ABOUT_RIVAL.has(e.kind) ? `About ${f.rival?.name ?? "the rival"}.` : `${f.rival?.name ?? "The rival"} did this.`}>
                      <Glyph name="rival" size={11} />
                      <span class="sr-only">Rival: </span>
                    </span>
                  ) : null}
                  {by && e.kind === "agent_acted" ? (
                    <>
                      <span class="log__agent" data-tip={`${by.agent.name} did this on its own.`}>
                        <Glyph name="agent" size={11} />
                        {shortName(by.agent.name)}
                      </span>
                      {by.act}
                    </>
                  ) : (
                    folded ?? line
                  )}
                  {folded ? <span class="log__span num"> since {fmtClock(entry.since)}</span> : null}
                </span>
                {body !== null && (!folded || entry.key !== "sighted") ? <Glyph name="eye" size={12} class="log__go" /> : null}
              </>
            );
            return (
              <li
                key={e.index}
                class={`log__item log__item--${tone}${theirs ? " log__item--rival" : ""}${by ? " log__item--agent" : ""}${folded ? " log__item--folded" : ""}`}
              >
                {body !== null && (!folded || entry.key !== "sighted") ? (
                  <button class="log__row" onClick={() => game.focus(body, { infra: e.infra })}>
                    {content}
                  </button>
                ) : (
                  <div class="log__row">{content}</div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
