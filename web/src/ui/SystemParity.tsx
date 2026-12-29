import type { MapParity, PlanetFocus, StarKind } from "../sim/contract";
import { Glyph } from "./Glyph";

const criteria: Record<string, string> = {
  moon: "Home moon",
  rich_barren: "Rich barren world",
  open_world: "Unguarded non-moon",
  volatiles: "Volatiles",
  rare: "Rare materials",
  deep_vein: "Deep Vein",
  dormant_array: "Dormant Array",
  tidal_furnace: "Tidal Furnace",
};

const focusNames: Record<PlanetFocus, string> = {
  habitable: "Habitable worlds",
  ice: "Ice worlds",
  asteroid_belt: "Asteroid belt",
  volcanic: "Volcanic worlds",
};

const starNames: Record<StarKind, string> = {
  red_dwarf: "Red dwarf",
  orange_dwarf: "Orange dwarf",
  yellow_dwarf: "Yellow dwarf",
  yellow_white: "Yellow-white star",
};

/** Show route timings without disclosing destinations or survey results. */
export function SystemParity({ report, solo }: { report: MapParity; solo?: boolean }) {
  const system = "spacing" in report
    ? focusNames[report.planet_focus]
    : report.archetype.replaceAll("_", " ");
  const moons = report.home_moons;
  const seats = report.checks[0]?.seat_ticks.map((_, i) => solo ? ["You", "Vacant"][i] : `P${i + 1}`);
  return (
    <details class="parity">
      <summary>
        <Glyph name="orbit" size={16} />
        <span class="parity__name">
          {report.star && <>{starNames[report.star.kind]} · </>}
          {system} · {moons === 1 ? "1 moon" : `${moons} moons`} per home
          {"spacing" in report && (
            <span class="parity__orbits">
              Spacing {report.spacing} · Orbital speed {(report.orbit_speed_percent ?? 100) / 100}×
            </span>
          )}
        </span>
        <span class={report.passed ? "parity__pass" : "parity__fail"}>
          <Glyph name={report.passed ? "check" : "alert"} size={14} />
          {report.passed ? "Parity passed" : "Parity failed"}
        </span>
        <Glyph name="arrow" size={14} />
      </summary>
      {"spacing" in report && (
        <div class="parity__spacing" role="meter" aria-label="Orbital spacing, compact to frontier"
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={report.spacing}>
          Compact
          <span><i style={{ left: `${report.spacing}%` }} /></span>
          Frontier
        </div>
      )}
      <p>
        {report.star && <>All homes orbit in the habitable zone, {report.star.habitable_inner}–{report.star.habitable_outer} units from the star. </>}
        {"spacing" in report && "Orbital speed changes how fast planets and belts circle the star. Moons keep their usual pace around each planet. "}
        {moons === 2 && "One moon favors energy. The other holds more supplies. "}
        {solo ? "Both potential starts" : "All players"} {report.matched_starts ? "have matched starting resources." : "have different starts."}
        {" "}Routes include survey, any required pacification, and claim from home.
      </p>
      <p>
        Times show the slowest trip from each home. Gaps compare simultaneous launches,
        checked every {report.sample_step === 1 ? "tick" : `${report.sample_step} ticks`} from 0 through {report.window_ticks}.
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">Route</th>
            {seats?.map((seat) => <th scope="col" key={seat}>{seat}</th>)}
            <th scope="col">Max gap</th>
          </tr>
        </thead>
        <tbody>
          {report.checks.map((c) => (
            <tr key={c.metric}>
              <th scope="row">
                {c.metric === "moon" && moons > 1 ? "Slower moon" : criteria[c.metric] ?? c.metric}
                {c.time_limit !== null && <span> ≤ {c.time_limit}</span>}
              </th>
              {c.seat_ticks.map((ticks, i) => <td class="num" key={i}>{ticks}</td>)}
              <td class="num">{c.max_gap}<span> / {c.gap_limit}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>All times are in ticks. The number after each slash is the allowed gap.</p>
      {report.fallback && <p>The generator used a symmetric layout that passed the same checks.</p>}
    </details>
  );
}
