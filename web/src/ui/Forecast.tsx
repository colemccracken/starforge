import type { ComponentChildren } from "preact";
import type { BattleForecast, Forces, Player, StageForecast } from "../sim/contract";
import { fmtClock, fmtDuration, fmtInt } from "../lib/format";
import { asSlot } from "../lib/players";
import { aboutTime, forecastSummary, known, lossLine, stagesOf, undefendedStage, unknownDefence, verdictOf, type Purpose, type StageRow } from "../lib/war";
import { Glyph } from "./Glyph";
import { Mark } from "./Mark";

/** Who holds each stage, named at a table (a three-party siege has two). */
export interface ForecastSides {
  orbit: Player | null;
  surface: Player | null;
}

/**
 * A battle forecast as a short timeline: orbit, landing, hold. Both sides'
 * numbers and losses from the sim, a plain verdict over them, and the sim's
 * own sentence under them. The player is always the attacker here: an
 * attack, a relief that breaks a siege, or a raid.
 *
 * A defence never observed reads "unknown", never 0, and the forecast says
 * how to learn it (`steer`, the caller's survey offer). At a table each stage
 * names whom it is fought against (`sides`).
 */
export function ForecastView({
  forecast,
  observedTick,
  purpose,
  fleet,
  compact,
  sides,
  steer,
  joining,
}: {
  forecast: BattleForecast;
  observedTick: number | null;
  purpose: Purpose | "raid";
  /** What is sent, so a landing with nobody aboard reads as such. */
  fleet: Forces;
  compact?: boolean;
  sides?: ForecastSides | null;
  /** Shown when a defence is unknown: how to learn it (a survey). */
  steer?: ComponentChildren;
  /** Joining a battle in progress (stage 12): the engine forecasts only the stage being fought, from the next round. */
  joining?: boolean;
}) {
  const unknown = unknownDefence(forecast);
  const v = joining && !unknown ? joinVerdict(forecast) : verdictOf(forecast, purpose);
  const rows = joining ? stagesOf(forecast, fleet.troops).filter((r) => !!r.stage) : stagesOf(forecast, fleet.troops);
  const summary = compact ? "" : forecastSummary(forecast);
  const hold = purpose === "attack" && forecast.result === "occupation" ? forecast.hold_ticks : null;
  return (
    <div class={`forecast forecast--${v.tone}${compact ? " forecast--compact" : ""}`}>
      <p class="forecast__verdict">
        <Glyph name={v.tone === "loss" ? "alert" : v.tone === "win" ? "check" : "blockade"} size={13} />
        {v.title}
      </p>
      <ol class="forecast__stages" aria-label="Forecast by stage">
        {rows.map((r) => (
          <Stage key={r.key} row={r} forecast={forecast} observedTick={observedTick} fleet={fleet} against={sides ? (r.key === "orbit" ? sides.orbit : sides.surface) : null} />
        ))}
        {unknown || joining || forecast.result === "capture" ? null : purpose !== "raid" ? (
          <li class={`stage stage--hold${hold === null ? " stage--off" : ""}`}>
            <span class="stage__name">Hold</span>
            <span class="stage__nums">
              {hold !== null ? (
                <>
                  <span class="num">{fmtDuration(hold)}</span> to capture
                </>
              ) : forecast.result === "relieved" || (purpose === "relief" && forecast.result === "occupation") ? (
                "The siege ends"
              ) : forecast.result === "blockade_broken" ? (
                "Their troops stay ashore"
              ) : (
                "None"
              )}
            </span>
          </li>
        ) : forecast.cut_ticks !== null ? (
          <li class={`stage stage--hold${forecast.result === "repelled_in_orbit" ? " stage--off" : ""}`}>
            <span class="stage__name">Cut</span>
            <span class="stage__nums">
              {forecast.result === "repelled_in_orbit" ? (
                "None"
              ) : (
                <>
                  Relay down for <span class="num">{fmtDuration(forecast.cut_ticks)}</span>
                </>
              )}
            </span>
          </li>
        ) : null}
      </ol>
      {forecast.stale && !unknown ? (
        <p class="forecast__stale">
          <Glyph name="sensor" size={12} />
          <span>
            {known(observedTick) ? (
              <>Defence data received at <span class="num">{fmtClock(observedTick)}</span>. </>
            ) : "From an earlier survey. "}
            Their numbers may have changed.
          </span>
        </p>
      ) : null}
      {summary && <p class="forecast__sim">{summary}</p>}
      {unknown && steer ? <div class="forecast__steer">{steer}</div> : null}
    </div>
  );
}

/** Joining a battle: does the viewer's side win the stage being fought once these units are in it. */
function joinVerdict(f: BattleForecast): { tone: "win" | "partial" | "loss"; title: string } {
  const s = f.orbit ?? f.surface;
  const where = f.orbit ? "orbit" : "the surface";
  if (!s) return { tone: "partial", title: "Joins the battle" };
  return s.attacker_wins ? { tone: "win", title: `Joins the battle: your side wins ${where}` } : { tone: "loss", title: `Joins the battle: your side still loses ${where}` };
}

function Stage({ row, forecast, observedTick, fleet, against }: {
  row: StageRow; forecast: BattleForecast; observedTick: number | null; fleet: Forces; against: Player | null;
}) {
  const name = row.key === "orbit" ? "Orbit" : "Landing";
  const s = row.stage;
  if (!row.reached) {
    const why = row.key === "landing" && fleet.troops === 0 ? "No ground forces aboard" : "Not reached";
    return (
      <li class="stage stage--off">
        <span class="stage__name">{name}</span>
        <span class="stage__nums">{why}</span>
      </li>
    );
  }
  if (!s) {
    return (
      <li class="stage stage--free">
        <span class="stage__name">{name}</span>
        <span class="stage__nums">{undefendedStage(forecast, observedTick)}</span>
      </li>
    );
  }
  const who = against ? (
    <span class={`stage__who pl-${asSlot(against.colour)}`}>
      {" · "}
      <Mark slot={asSlot(against.colour)} size={8} />
      {against.name}
    </span>
  ) : null;
  if (forecast.result === "unknown" || s.defence_known === false) {
    return (
      <li class="stage stage--unknown">
        <span class="stage__name">{name}</span>
        <span class="stage__nums">
          <span class="num versus__you">{fmtInt(s.attack)}</span>
          <span class="muted"> against </span>
          <span class="versus__unknown">unknown</span>
          {who}
        </span>
        <span class="versus__track stage__track stage__track--unknown" aria-hidden="true">
          <i class="versus__fill" style={{ width: "40%" }} />
        </span>
        <span class="stage__loss muted">Losses unknown</span>
      </li>
    );
  }
  return (
    <li class={`stage${s.attacker_wins ? " stage--won" : " stage--lost"}`}>
      <span class="stage__name">{name}</span>
      <span class="stage__nums">
        <span class="num versus__you">{fmtInt(s.attack)}</span>
        <span class="muted"> against </span>
        <span class="num versus__them">{fmtInt(s.defence)}</span>
        {who}
      </span>
      <Track s={s} />
      <Losses s={s} them={against?.name ?? null} />
    </li>
  );
}

function Track({ s }: { s: StageForecast }) {
  const top = Math.max(1, s.attack, s.defence) * 1.12;
  return (
    <span class={`versus__track stage__track${s.attacker_wins ? " versus--enough" : ""}`} aria-hidden="true">
      <i class="versus__fill" style={{ width: `${(s.attack / top) * 100}%` }} />
      <b class="versus__mark" style={{ left: `${(s.defence / top) * 100}%` }} />
    </span>
  );
}

/**
 * How the stage goes, in rounds and time from the engine's `ticks` (stage
 * 12): "Wins in about 15 s, losing 2 warships. They lose 5." An older module
 * states no time; then only the losses, as before.
 */
function Losses({ s, them }: { s: StageForecast; them: string | null }) {
  const mine = lossLine(s.attacker_losses);
  const theirs = lossLine(s.defender_losses);
  const time = known(s.ticks) ? `${s.attacker_wins ? "Wins" : "Lost"} ${aboutTime(s.ticks)}` : null;
  if (!mine && !theirs) return <span class="stage__loss muted">{time ? `${time}, with no losses` : "No losses"}</span>;
  return (
    <span class="stage__loss">
      {time ? <span class="stage__time">{time}, </span> : null}
      {mine ? (
        <span class="stage__loss-you">
          {time ? "losing" : "You lose"} {mine}.
        </span>
      ) : (
        <span class="muted">{time ? "losing nothing." : "You lose nothing."}</span>
      )}{" "}
      {theirs ? (
        <span class="stage__loss-them">
          {them ?? "They"} {them ? "loses" : "lose"} {theirs}.
        </span>
      ) : (
        <span class="muted">{them ?? "They"} {them ? "loses" : "lose"} nothing.</span>
      )}
    </span>
  );
}

/** Forces as two glyph counts: warships, ground forces. */
export function ForcesInline({ forces, class: cls }: { forces: Forces; class?: string }) {
  return (
    <span class={`forces${cls ? ` ${cls}` : ""}`} aria-label={`${forces.ships} warships, ${forces.troops} ground forces`}>
      <span class="forces__n" data-tip="Warships">
        <Glyph name="warship" size={12} />
        <span class="num">{fmtInt(forces.ships)}</span>
      </span>
      <span class="forces__n" data-tip="Ground forces">
        <Glyph name="ground_force" size={12} />
        <span class="num">{fmtInt(forces.troops)}</span>
      </span>
    </span>
  );
}
