import type { Game } from "../game/game";
import type { GameEvent } from "../sim/contract";
import { fmtClock } from "../lib/format";
import { eventLine, eventTone, roundsLine } from "../lib/text";
import { agentOf, foldedLine, logEntries } from "../lib/log";
import { actorOf, asSlot, isTable } from "../lib/players";
import { Glyph } from "./Glyph";
import { Mark } from "./Mark";
import { Label } from "./bits";

const SHOWN = 40;

/** Events about a salvo: they carry its craft id, so a line can lead to the salvo while it flies. */
const SALVO_KINDS: ReadonlySet<string> = new Set(["strike_launched", "rival_strike_launched", "strike_intercepted", "strike_landed", "strike_disarmed", "world_crippled", "world_destroyed"]);

/** Kinds whose actor is the side it happened to, not the side that did it: a defeat names the player who is out. */
const ABOUT_RIVAL: ReadonlySet<string> = new Set(["player_defeated"]);

function aboutThem(e: GameEvent): boolean {
  return ABOUT_RIVAL.has(e.kind);
}

/** Agents' short names in the log: the role, without the title. */
function shortName(name: string): string {
  return name.split(" ").slice(-1)[0] ?? name;
}

export function EventLog({ game }: { game: Game }) {
  const f = game.frame.value;
  const events = game.log.value;
  if (!f) return null;
  const entries = logEntries(events, f.bodies, SHOWN, game.firstSighting.value);
  const table = isTable(f);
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
            // at a table, which opponent: their mark and colour instead of the duel's rival glyph
            const who = theirs ? actorOf(f, e) : null;
            const whoName = who?.name ?? f.rival?.name ?? "the rival";
            const line = eventLine(e, f.bodies, f);
            // a battle's rounds read as one running line once there are several
            const folded = entry.rounds && entry.rounds.count > 1 ? roundsLine(e, entry.rounds, f.bodies, f) : foldedLine(entry, line);
            const tone = eventTone(e, f.bodies);
            const by = theirs ? null : agentOf(e, f.agents);
            // a strike line leads to its salvo while it is still in the air (a rival's at your world opens its plate), else to the world
            const salvo = e.transit !== null && SALVO_KINDS.has(e.kind) ? f.transits.find((t) => t.id === e.transit && t.kind === "strike") ?? null : null;
            const atYou = !!salvo && salvo.owner !== "you" && f.bodies.find((b) => b.id === salvo.destination)?.owner === "you";
            const go = atYou ? () => game.showSalvo(salvo!.id) : salvo ? () => game.focus(salvo.destination) : body !== null ? () => game.focus(body, { infra: e.infra }) : null;
            const content = (
              <>
                <span class="log__time num">{fmtClock(e.tick)}</span>
                <i class={`log__dot log__dot--${tone}`} aria-hidden="true" />
                <span class="log__text">
                  {theirs ? (
                    <span
                      class={`log__who${who && table ? ` pl-${asSlot(who.colour)}` : ""}`}
                      data-tip={aboutThem(e) ? `About ${whoName}.` : `${whoName.charAt(0).toUpperCase()}${whoName.slice(1)} did this.`}
                    >
                      {who && table ? <Mark slot={asSlot(who.colour)} size={9} /> : <Glyph name="rival" size={11} />}
                      {/* read aloud as "Ada: …" unless the sentence already starts with the name */}
                      {who && table && (folded ?? line).startsWith(who.name) ? null : <span class="sr-only">{who && table ? who.name : "Rival"}: </span>}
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
                  {folded && !entry.rounds ? <span class="log__span num"> since {fmtClock(entry.since)}</span> : null}
                </span>
                {go && (!folded || entry.key !== "sighted") ? <Glyph name={salvo ? "salvo" : "eye"} size={12} class="log__go" /> : null}
              </>
            );
            return (
              <li
                key={e.index}
                class={`log__item log__item--${tone}${theirs ? " log__item--rival" : ""}${by ? " log__item--agent" : ""}${folded ? " log__item--folded" : ""}${entry.rounds || e.kind === "stance_changed" ? " log__item--quiet" : ""}`}
              >
                {go && (!folded || entry.key !== "sighted") ? (
                  <button class="log__row" onClick={go} data-tip={salvo ? (atYou ? "Show this salvo" : "Show where this salvo is going") : undefined}>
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
