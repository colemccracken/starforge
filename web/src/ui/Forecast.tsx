import type { BattleForecast, Forces, StageForecast } from "../sim/contract";
import { fmtDuration, fmtInt } from "../lib/format";
import { lossLine, stagesOf, verdictOf, type Purpose, type StageRow } from "../lib/war";
import { Glyph } from "./Glyph";

/**
 * A battle forecast as a short timeline: orbit, landing, hold. Both sides'
 * numbers and losses from the sim, a plain verdict over them, and the sim's
 * own sentence under them. The player is always the attacker here: an
 * attack, a relief that breaks a siege, or a raid.
 */
export function ForecastView({
  forecast,
  purpose,
  fleet,
  compact,
}: {
  forecast: BattleForecast;
  purpose: Purpose | "raid";
  /** What is sent, so a landing with nobody aboard reads as such. */
  fleet: Forces;
  compact?: boolean;
}) {
  const v = verdictOf(forecast, purpose);
  const rows = stagesOf(forecast, fleet.troops);
  const hold = purpose === "attack" && forecast.result === "occupation" ? forecast.hold_ticks : null;
  return (
    <div class={`forecast forecast--${v.tone}${compact ? " forecast--compact" : ""}`}>
      <p class="forecast__verdict">
        <Glyph name={v.tone === "loss" ? "alert" : v.tone === "win" ? "check" : "blockade"} size={13} />
        {v.title}
      </p>
      <ol class="forecast__stages" aria-label="Forecast by stage">
        {rows.map((r) => (
          <Stage key={r.key} row={r} stale={forecast.stale} fleet={fleet} />
        ))}
        {purpose !== "raid" ? (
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
      {forecast.stale ? (
        <p class="forecast__stale">
          <Glyph name="sensor" size={12} />
          From an old survey: their numbers may have changed.
        </p>
      ) : null}
      {forecast.summary && !compact ? <p class="forecast__sim">{forecast.summary}</p> : null}
    </div>
  );
}

function Stage({ row, stale, fleet }: { row: StageRow; stale: boolean; fleet: Forces }) {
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
        <span class="stage__nums">{stale ? "No defence known" : "Unopposed"}</span>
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
      </span>
      <Track s={s} />
      <Losses s={s} />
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

function Losses({ s }: { s: StageForecast }) {
  const mine = lossLine(s.attacker_losses);
  const theirs = lossLine(s.defender_losses);
  if (!mine && !theirs) return <span class="stage__loss muted">No losses</span>;
  return (
    <span class="stage__loss">
      {mine ? <span class="stage__loss-you">You lose {mine}.</span> : <span class="muted">You lose nothing.</span>}{" "}
      {theirs ? <span class="stage__loss-them">They lose {theirs}.</span> : <span class="muted">They lose nothing.</span>}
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
