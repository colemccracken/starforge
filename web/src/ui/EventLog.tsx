import type { Game } from "../game/game";
import { fmtClock } from "../lib/format";
import { eventLine } from "../lib/text";
import { Glyph } from "./Glyph";
import { Label } from "./bits";

export function EventLog({ game }: { game: Game }) {
  const f = game.frame.value;
  const events = game.log.value;
  if (!f) return null;
  const recent = events.slice(-40).reverse();
  return (
    <section class="panel log" aria-labelledby="log-title">
      <header class="panel__head panel__head--row">
        <Label>
          <span id="log-title">Log</span>
        </Label>
      </header>
      {recent.length === 0 ? (
        <p class="log__empty muted">Nothing yet. Events appear here, newest first.</p>
      ) : (
        <ol class="log__list" aria-live="polite">
          {recent.map((e) => {
            const body = e.body;
            const theirs = e.actor === "rival";
            const content = (
              <>
                <span class="log__time num">{fmtClock(e.tick)}</span>
                <i class={`log__dot log__dot--${e.tone}`} aria-hidden="true" />
                <span class="log__text">
                  {theirs ? (
                    <span class="log__who" data-tip={`${f.rival?.name ?? "The rival"} did this.`}>
                      <Glyph name="rival" size={11} />
                      <span class="sr-only">Rival: </span>
                    </span>
                  ) : null}
                  {eventLine(e, f.bodies, f)}
                </span>
                {body !== null ? <Glyph name="eye" size={12} class="log__go" /> : null}
              </>
            );
            return (
              <li key={e.index} class={`log__item log__item--${e.tone}${theirs ? " log__item--rival" : ""}`}>
                {body !== null ? (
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
